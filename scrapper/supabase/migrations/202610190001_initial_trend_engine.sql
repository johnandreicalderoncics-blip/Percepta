create extension if not exists pgcrypto;

create table if not exists public.trend_engine_run_details (
    run_id uuid primary key
        references public.collection_run(run_id) on delete cascade,
    run_status text not null
        check (run_status in ('running', 'complete', 'incomplete', 'failed')),
    started_at timestamptz not null default now(),
    completed_at timestamptz,
    error_message text
);

create table if not exists public.trend_engine_raw_posts (
    run_id uuid not null
        references public.collection_run(run_id) on delete cascade,
    post_no integer not null check (post_no between 1 and 100),
    post_id text not null,
    published_at timestamptz not null,
    metadata jsonb not null,
    staged_at timestamptz not null default now(),
    primary key (run_id, post_id),
    unique (run_id, post_no)
);

create table if not exists public.trend_engine_fit_scores (
    platform_id uuid not null references public.platform(platform_id),
    video_id text not null,
    scored_at timestamptz not null,
    matched_elements integer not null check (matched_elements >= 0),
    total_elements integer not null check (total_elements between 3 and 11),
    score numeric(6, 3) not null
        check (
            score between 0 and 100
            and matched_elements <= total_elements
            and score = round(matched_elements::numeric / total_elements * 100, 3)
        ),
    category_breakdown jsonb not null,
    primary key (platform_id, video_id)
);

create index if not exists trend_engine_raw_posts_cleanup_idx
    on public.trend_engine_raw_posts (staged_at);
create index if not exists trend_engine_run_status_idx
    on public.trend_engine_run_details (run_status, started_at);

alter table public.trend_engine_run_details enable row level security;
alter table public.trend_engine_raw_posts enable row level security;
alter table public.trend_engine_fit_scores enable row level security;

revoke all on public.trend_engine_run_details,
    public.trend_engine_raw_posts,
    public.trend_engine_fit_scores
    from anon, authenticated;
grant all on public.trend_engine_run_details,
    public.trend_engine_raw_posts,
    public.trend_engine_fit_scores
    to service_role;

create or replace function public.start_collection_run(
    p_platform text,
    p_collection_date date,
    p_started_at timestamptz
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_platform_id uuid;
    v_run_id uuid;
begin
    select platform_id into strict v_platform_id
    from public.platform
    where lower(name) = lower(
        case p_platform
            when 'tiktok' then 'TikTok'
            when 'instagram_reels' then 'Instagram Reels'
            else null
        end
    );

    update public.collection_run as run
    set status = 'failed'
    from public.trend_engine_run_details as details
    where details.run_id = run.run_id
      and details.run_status = 'running'
      and details.started_at < now() - interval '1 day';

    update public.trend_engine_run_details
    set run_status = 'failed',
        error_message = 'collection run expired before publication',
        completed_at = now()
    where run_status = 'running'
      and started_at < now() - interval '1 day';

    delete from public.trend_engine_raw_posts
    where staged_at < now() - interval '1 day';

    insert into public.collection_run as existing_run (
        platform_id, run_date, source, status, sample_size
    ) values (
        v_platform_id, p_collection_date, 'Apify', 'running', 0
    )
    on conflict (platform_id, run_date) do update
    set source = excluded.source,
        status = 'running',
        sample_size = 0
    where existing_run.status in ('incomplete', 'failed')
    returning run_id into v_run_id;

    if v_run_id is null then
        raise exception 'collection run already exists and is not retryable for platform % on %',
            p_platform, p_collection_date;
    end if;

    insert into public.trend_engine_run_details (
        run_id, run_status, started_at
    ) values (
        v_run_id, 'running', p_started_at
    )
    on conflict (run_id) do update
    set run_status = 'running',
        started_at = excluded.started_at,
        completed_at = null,
        error_message = null;

    delete from public.trend_engine_raw_posts where run_id = v_run_id;

    return v_run_id;
end;
$$;

create or replace function public.get_previous_trend_frequencies(
    p_platform text,
    p_collection_date date
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_platform_id uuid;
    v_result jsonb;
begin
    select platform_id into strict v_platform_id
    from public.platform
    where lower(name) = lower(
        case p_platform
            when 'tiktok' then 'TikTok'
            when 'instagram_reels' then 'Instagram Reels'
            else null
        end
    );

    select coalesce(
        jsonb_agg(jsonb_build_object(
            'category', previous.category,
            'value', previous.value,
            'relative_frequency', previous.relative_frequency
        )),
        '[]'::jsonb
    )
    into v_result
    from (
        select distinct on (category.name, history.value)
            category.name as category,
            history.value,
            history.count::double precision / nullif(run.sample_size, 0) * 100
                as relative_frequency
        from public.trend_history as history
        join public.collection_run as run
          on run.run_id = history.run_id
        join public.trend_engine_run_details as details
          on details.run_id = run.run_id
        join public.metadata_category as category
          on category.category_id = history.category_id
        where run.platform_id = v_platform_id
          and run.run_date = p_collection_date
          and run.sample_size > 0
          and details.run_status = 'complete'
        order by category.name, history.value, details.started_at desc
    ) as previous;

    return v_result;
end;
$$;

create or replace function public.get_active_trend_snapshot(
    p_platform text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_platform_id uuid;
    v_result jsonb;
begin
    select platform_id into strict v_platform_id
    from public.platform
    where lower(name) = lower(
        case p_platform
            when 'tiktok' then 'TikTok'
            when 'instagram_reels' then 'Instagram Reels'
            else null
        end
    );

    select coalesce(
        jsonb_agg(jsonb_build_object(
            'platform', p_platform,
            'category', category.name,
            'value', active.value,
            'frequency', active.count,
            'relative_frequency',
                active.count::double precision / nullif(run.sample_size, 0) * 100,
            'growth_rate_percent', active.tgr,
            'is_new', active.tgr is null,
            'collected_on', active.run_date
        ) order by category.name, active.rank),
        '[]'::jsonb
    )
    into v_result
    from public.active_trend as active
    join public.collection_run as run
      on run.run_id = active.run_id
    join public.metadata_category as category
      on category.category_id = active.category_id
    where active.platform_id = v_platform_id
      and run.sample_size > 0;

    return v_result;
end;
$$;

create or replace function public.publish_daily_snapshot(
    p_run_id uuid,
    p_sample_size integer,
    p_frequencies jsonb,
    p_active_trends jsonb
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_run public.collection_run%rowtype;
    v_details public.trend_engine_run_details%rowtype;
    v_staged_count integer;
    v_frequency record;
    v_category_id uuid;
    v_previous_relative_frequency double precision;
    v_tgr double precision;
    v_rank integer;
    v_platform_name text;
    v_platform_code text;
begin
    select * into v_run
    from public.collection_run
    where run_id = p_run_id
    for update;

    select * into v_details
    from public.trend_engine_run_details
    where run_id = p_run_id
    for update;

    if not found or v_details.run_status is distinct from 'running' then
        raise exception 'collection run % is not running', p_run_id;
    end if;
    if p_sample_size is null or p_sample_size < 1 or p_sample_size > 100 then
        raise exception 'daily sample size must be between 1 and 100';
    end if;
    if jsonb_typeof(p_frequencies) is distinct from 'array'
       or jsonb_typeof(p_active_trends) is distinct from 'array' then
        raise exception 'frequency and active trend snapshots must be JSON arrays';
    end if;

    select count(*) into v_staged_count
    from public.trend_engine_raw_posts
    where run_id = p_run_id;
    if v_staged_count <> p_sample_size then
        raise exception 'expected % staged posts, found %', p_sample_size, v_staged_count;
    end if;
    select name into strict v_platform_name
    from public.platform where platform_id = v_run.platform_id;
    v_platform_code := case lower(v_platform_name)
        when 'tiktok' then 'tiktok'
        when 'instagram reels' then 'instagram_reels'
        else null
    end;
    if v_platform_code is null then
        raise exception 'unsupported platform %', v_platform_name;
    end if;
    if exists (
        select 1 from jsonb_to_recordset(p_frequencies) as x(platform text)
        where x.platform is distinct from v_platform_code
    ) or exists (
        select 1 from jsonb_to_recordset(p_active_trends) as x(platform text)
        where x.platform is distinct from v_platform_code
    ) then
        raise exception 'trend snapshot platform does not match collection run';
    end if;

    if exists (
        select 1
        from jsonb_to_recordset(p_frequencies) as frequency(
            platform text, category text, value text, frequency integer
        )
        where frequency.category is null
           or btrim(frequency.category) = ''
           or frequency.value is null
           or btrim(frequency.value) = ''
           or frequency.frequency is null
           or frequency.frequency < 0
           or frequency.frequency > p_sample_size
    ) then
        raise exception 'frequency entries must have values between zero and sample size';
    end if;

    if exists (
        select 1
        from jsonb_to_recordset(p_frequencies) as frequency(
            platform text, category text, value text, frequency integer
        )
        group by lower(btrim(frequency.category)),
                 lower(btrim(frequency.value))
        having count(*) > 1
    ) then
        raise exception 'frequency snapshot contains duplicate category/value keys';
    end if;

    if exists (
        select 1
        from jsonb_to_recordset(p_active_trends) as candidate(
            platform text, category text, value text, frequency integer,
            relative_frequency numeric, growth_rate_percent numeric,
            is_new boolean, collected_on date
        )
        group by lower(btrim(candidate.category))
        having count(*) > 10
    ) then
        raise exception 'active trend snapshot cannot exceed 10 candidates per category';
    end if;

    for v_frequency in
        select x.category, x.value, x.frequency
        from jsonb_to_recordset(p_frequencies) as x(
            category text, value text, frequency integer
        )
    loop
        select category_id into strict v_category_id
        from public.metadata_category
        where lower(btrim(name)) = lower(btrim(v_frequency.category));

        select history.count::double precision
            / nullif(previous_run.sample_size, 0) * 100
            into v_previous_relative_frequency
        from public.trend_history as history
        join public.collection_run as previous_run
          on previous_run.run_id = history.run_id
        join public.trend_engine_run_details as previous_details
          on previous_details.run_id = previous_run.run_id
        where previous_run.platform_id = v_run.platform_id
          and previous_run.run_date = v_run.run_date - 1
          and previous_run.sample_size > 0
          and history.category_id = v_category_id
          and history.value = v_frequency.value
          and previous_details.run_status = 'complete'
        order by previous_details.started_at desc
        limit 1;

        v_tgr := case
            when not found or v_previous_relative_frequency = 0 then null
            else (
                (v_frequency.frequency::double precision / p_sample_size * 100
                    - v_previous_relative_frequency)
                / (v_previous_relative_frequency + 1)
            ) * 100
        end;

        select min(ranked.rank)::integer into v_rank
        from (
            select row_number() over (
                partition by lower(btrim(x.category))
                order by x.is_new desc,
                    x.growth_rate_percent desc nulls last,
                    x.frequency desc,
                    x.value asc
            ) as rank, x.category, x.value
            from jsonb_to_recordset(p_active_trends) as x(
                platform text, category text, value text, frequency integer,
                relative_frequency numeric, growth_rate_percent numeric,
                is_new boolean, collected_on date
            )
        ) as ranked
        where lower(btrim(ranked.category)) = lower(btrim(v_frequency.category))
          and ranked.value = v_frequency.value;

        insert into public.trend_history (
            run_id, category_id, value, count, tgr, rank
        ) values (
            p_run_id, v_category_id, v_frequency.value,
            v_frequency.frequency, v_tgr, v_rank
        );
    end loop;

    if exists (
        select 1
        from jsonb_to_recordset(p_active_trends) as candidate(
            platform text, category text, value text, frequency integer,
            relative_frequency numeric, growth_rate_percent numeric,
            is_new boolean, collected_on date
        )
        left join public.metadata_category as category
          on lower(btrim(category.name)) = lower(btrim(candidate.category))
        left join public.trend_history as history
          on history.run_id = p_run_id
         and history.category_id = category.category_id
         and history.value = candidate.value
        where history.history_id is null
           or candidate.frequency is distinct from history.count
           or candidate.relative_frequency is null
           or abs(
                candidate.relative_frequency
                - history.count::numeric / p_sample_size * 100
           ) > 0.000001
           or (candidate.growth_rate_percent is null) is distinct from
                (history.tgr is null)
           or (
                candidate.growth_rate_percent is not null
                and history.tgr is not null
                and abs(candidate.growth_rate_percent - history.tgr::numeric)
                    > 0.000001
           )
           or candidate.is_new is distinct from (history.tgr is null)
           or candidate.collected_on is distinct from v_run.run_date
    ) then
        raise exception
            'active trend metrics must match the calculated frequency snapshot';
    end if;

    if exists (
        select 1
        from jsonb_to_recordset(p_active_trends) as candidate(
            platform text, category text, value text, frequency integer,
            relative_frequency numeric, growth_rate_percent numeric,
            is_new boolean, collected_on date
        )
        group by lower(btrim(candidate.category)), candidate.value
        having count(*) > 1
    ) then
        raise exception 'active trend snapshot contains duplicate candidates';
    end if;

    -- active_trend is the existing read view over trend_history. Its rows
    -- become visible when this transaction marks the collection run successful.
    update public.collection_run
    set status = 'successful', sample_size = p_sample_size
    where run_id = p_run_id;
    update public.trend_engine_run_details
    set run_status = 'complete', completed_at = now(), error_message = null
    where run_id = p_run_id;

    delete from public.trend_engine_raw_posts where run_id = p_run_id;
end;
$$;

create or replace function public.save_trend_engine_fit_score(
    p_platform text,
    p_video_id text,
    p_scored_at timestamptz,
    p_matched_elements integer,
    p_total_elements integer,
    p_score numeric,
    p_category_breakdown jsonb
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_platform_id uuid;
begin
    select platform_id into strict v_platform_id
    from public.platform
    where lower(name) = lower(
        case p_platform
            when 'tiktok' then 'TikTok'
            when 'instagram_reels' then 'Instagram Reels'
            else null
        end
    );
    if jsonb_typeof(p_category_breakdown) is distinct from 'array' then
        raise exception 'category breakdown must be a JSON array';
    end if;

    insert into public.trend_engine_fit_scores (
        platform_id, video_id, scored_at, matched_elements, total_elements,
        score, category_breakdown
    ) values (
        v_platform_id, p_video_id, p_scored_at, p_matched_elements,
        p_total_elements, p_score, p_category_breakdown
    )
    on conflict (platform_id, video_id) do update set
        scored_at = excluded.scored_at,
        matched_elements = excluded.matched_elements,
        total_elements = excluded.total_elements,
        score = excluded.score,
        category_breakdown = excluded.category_breakdown;
end;
$$;

create or replace function public.fail_collection_run(
    p_run_id uuid,
    p_status text,
    p_sample_size integer,
    p_error_message text
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if p_status is null or p_status not in ('incomplete', 'failed') then
        raise exception 'invalid failure status %', p_status;
    end if;
    update public.collection_run
    set status = p_status,
        sample_size = greatest(p_sample_size, 0)
    where run_id = p_run_id;
    if not found then
        raise exception 'collection run % not found', p_run_id;
    end if;
    update public.trend_engine_run_details
    set run_status = p_status,
        error_message = left(p_error_message, 4000),
        completed_at = now()
    where run_id = p_run_id and run_status = 'running';
    if not found then
        raise exception 'running collection run % not found', p_run_id;
    end if;
    delete from public.trend_engine_raw_posts where run_id = p_run_id;
end;
$$;

revoke all on function public.start_collection_run(text, date, timestamptz)
    from public, anon, authenticated;
revoke all on function public.get_previous_trend_frequencies(text, date)
    from public, anon, authenticated;
revoke all on function public.get_active_trend_snapshot(text)
    from public, anon, authenticated;
revoke all on function public.save_trend_engine_fit_score(text, text, timestamptz, integer, integer, numeric, jsonb)
    from public, anon, authenticated;
revoke all on function public.publish_daily_snapshot(uuid, integer, jsonb, jsonb)
    from public, anon, authenticated;
revoke all on function public.fail_collection_run(uuid, text, integer, text)
    from public, anon, authenticated;

grant execute on function public.start_collection_run(text, date, timestamptz)
    to service_role;
grant execute on function public.get_previous_trend_frequencies(text, date)
    to service_role;
grant execute on function public.get_active_trend_snapshot(text)
    to service_role;
grant execute on function public.save_trend_engine_fit_score(text, text, timestamptz, integer, integer, numeric, jsonb)
    to service_role;
grant execute on function public.publish_daily_snapshot(uuid, integer, jsonb, jsonb)
    to service_role;
grant execute on function public.fail_collection_run(uuid, text, integer, text)
    to service_role;
