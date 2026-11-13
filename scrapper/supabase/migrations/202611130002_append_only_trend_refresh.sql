create table public.trend_engine_snapshot_refreshes (
    refresh_id uuid primary key default gen_random_uuid(),
    run_id uuid not null references public.collection_run(run_id),
    sample_size integer not null check (sample_size between 1 and 100),
    refreshed_at timestamptz not null default now()
);

create index trend_engine_snapshot_refreshes_latest_idx
    on public.trend_engine_snapshot_refreshes (run_id, refreshed_at desc);

create table public.trend_engine_snapshot_refresh_rows (
    refresh_row_id uuid primary key default gen_random_uuid(),
    refresh_id uuid not null
        references public.trend_engine_snapshot_refreshes(refresh_id)
        on delete cascade,
    category_id uuid not null
        references public.metadata_category(category_id),
    value text not null check (btrim(value) <> ''),
    frequency integer not null check (frequency >= 0),
    tgr double precision,
    rank integer check (rank between 1 and 10),
    unique (refresh_id, category_id, value),
    unique (refresh_id, category_id, rank)
);

alter table public.trend_engine_snapshot_refreshes enable row level security;
alter table public.trend_engine_snapshot_refresh_rows enable row level security;

revoke all on public.trend_engine_snapshot_refreshes
    from public, anon, authenticated;
revoke all on public.trend_engine_snapshot_refresh_rows
    from public, anon, authenticated;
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
        select distinct on (category.name, source.value)
            category.name as category,
            source.value,
            source.frequency::double precision
                / nullif(source.sample_size, 0) * 100 as relative_frequency
        from (
            select refresh.run_id, refresh.sample_size, refresh.refreshed_at,
                   refresh_row.category_id, refresh_row.value,
                   refresh_row.frequency
            from public.trend_engine_snapshot_refreshes as refresh
            join public.collection_run as run
              on run.run_id = refresh.run_id
            join public.trend_engine_run_details as details
              on details.run_id = run.run_id
            join public.trend_engine_snapshot_refresh_rows as refresh_row
              on refresh_row.refresh_id = refresh.refresh_id
            where run.platform_id = v_platform_id
              and run.run_date = p_collection_date
              and run.sample_size > 0
              and details.run_status = 'complete'
            union all
            select run.run_id, run.sample_size, details.started_at,
                   history.category_id, history.value, history.count
            from public.trend_history as history
            join public.collection_run as run
              on run.run_id = history.run_id
            join public.trend_engine_run_details as details
              on details.run_id = run.run_id
            where run.platform_id = v_platform_id
              and run.run_date = p_collection_date
              and run.sample_size > 0
              and details.run_status = 'complete'
              and not exists (
                  select 1
                  from public.trend_engine_snapshot_refreshes as refresh
                  where refresh.run_id = run.run_id
              )
        ) as source
        join public.metadata_category as category
          on category.category_id = source.category_id
        order by category.name, source.value, source.refreshed_at desc
    ) as previous;

    return v_result;
end;
$$;

create or replace view public.active_trend as
with latest_successful_run as (
    select distinct on (run.platform_id)
        run.run_id,
        run.platform_id,
        run.run_date
    from public.collection_run as run
    where run.status = 'successful'
    order by run.platform_id, run.run_date desc, run.run_id desc
),
latest_refresh as (
    select distinct on (refresh.run_id)
        refresh.refresh_id,
        refresh.run_id
    from public.trend_engine_snapshot_refreshes as refresh
    order by refresh.run_id, refresh.refreshed_at desc, refresh.refresh_id desc
)
select history.history_id,
       latest.run_id,
       latest.platform_id,
       platform.name as platform_name,
       latest.run_date,
       history.category_id,
       category.name as category_name,
       history.value,
       history.count,
       history.tgr,
       history.rank
from latest_successful_run as latest
join public.trend_history as history
  on history.run_id = latest.run_id
join public.platform as platform
  on platform.platform_id = latest.platform_id
join public.metadata_category as category
  on category.category_id = history.category_id
where history.rank is not null
  and not exists (
      select 1
      from latest_refresh as refresh
      where refresh.run_id = latest.run_id
  )
union all
select refresh_row.refresh_row_id,
       latest.run_id,
       latest.platform_id,
       platform.name as platform_name,
       latest.run_date,
       refresh_row.category_id,
       category.name as category_name,
       refresh_row.value,
       refresh_row.frequency as count,
       refresh_row.tgr,
       refresh_row.rank
from latest_successful_run as latest
join latest_refresh as refresh
  on refresh.run_id = latest.run_id
join public.trend_engine_snapshot_refresh_rows as refresh_row
  on refresh_row.refresh_id = refresh.refresh_id
join public.platform as platform
  on platform.platform_id = latest.platform_id
join public.metadata_category as category
  on category.category_id = refresh_row.category_id
where refresh_row.rank is not null;

create or replace function public.refresh_daily_trend_snapshot(
    p_run_id uuid,
    p_sample_size integer,
    p_frequencies jsonb,
    p_active_trends jsonb
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_run public.collection_run%rowtype;
    v_run_status text;
    v_platform_name text;
    v_platform_code text;
    v_refresh_id uuid;
    v_previous jsonb;
    v_frequency record;
    v_candidate record;
    v_category_id uuid;
    v_previous_relative_frequency double precision;
    v_current_relative_frequency double precision;
    v_expected_growth double precision;
    v_rank integer;
begin
    select * into strict v_run
    from public.collection_run
    where run_id = p_run_id
    for update;

    select run_status into strict v_run_status
    from public.trend_engine_run_details
    where run_id = p_run_id
    for update;

    select name into strict v_platform_name
    from public.platform
    where platform_id = v_run.platform_id;

    if v_run.status <> 'successful' or v_run_status <> 'complete' then
        raise exception 'only a completed collection can be refreshed';
    end if;
    if exists (
        select 1
        from public.collection_run as newer
        where newer.platform_id = v_run.platform_id
          and newer.status = 'successful'
          and (newer.run_date, newer.run_id) > (v_run.run_date, v_run.run_id)
    ) then
        raise exception 'only the latest successful platform collection can be refreshed';
    end if;
    if p_sample_size is distinct from v_run.sample_size
       or p_sample_size is null or p_sample_size < 1 or p_sample_size > 100 then
        raise exception 'refresh sample size must match the completed collection';
    end if;
    if jsonb_typeof(p_frequencies) is distinct from 'array'
       or jsonb_typeof(p_active_trends) is distinct from 'array'
       or jsonb_array_length(p_frequencies) = 0 then
        raise exception 'frequency and active trend snapshots must be JSON arrays';
    end if;

    v_platform_code := case lower(v_platform_name)
        when 'tiktok' then 'tiktok'
        when 'instagram reels' then 'instagram_reels'
        else null
    end;
    if v_platform_code is null then
        raise exception 'unsupported platform %', v_platform_name;
    end if;

    if exists (
        select 1
        from jsonb_to_recordset(p_frequencies) as frequency(
            platform text, category text, value text, frequency integer
        )
        where frequency.platform is distinct from v_platform_code
           or frequency.category is null or btrim(frequency.category) = ''
           or frequency.value is null or btrim(frequency.value) = ''
           or frequency.frequency is null or frequency.frequency < 0
           or frequency.frequency > p_sample_size
    ) then
        raise exception 'frequency entries contain invalid values';
    end if;
    if exists (
        select 1
        from jsonb_to_recordset(p_frequencies) as frequency(
            platform text, category text, value text, frequency integer
        )
        group by lower(btrim(frequency.category)), frequency.value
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
    if exists (
        select 1
        from jsonb_to_recordset(p_active_trends) as candidate(
            platform text, category text, value text, frequency integer,
            relative_frequency numeric, growth_rate_percent numeric,
            is_new boolean, collected_on date
        )
        where candidate.platform is distinct from v_platform_code
           or candidate.category is null or btrim(candidate.category) = ''
           or candidate.value is null or btrim(candidate.value) = ''
           or candidate.frequency is null
           or candidate.relative_frequency is null
           or candidate.is_new is null
           or candidate.collected_on is distinct from v_run.run_date
    ) then
        raise exception 'active trend entries contain invalid values';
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

    v_previous := public.get_previous_trend_frequencies(
        v_platform_code, v_run.run_date - 1
    );

    insert into public.trend_engine_snapshot_refreshes (run_id, sample_size)
    values (p_run_id, p_sample_size)
    returning refresh_id into v_refresh_id;

    for v_frequency in
        select frequency.category, frequency.value, frequency.frequency
        from jsonb_to_recordset(p_frequencies) as frequency(
            platform text, category text, value text, frequency integer
        )
    loop
        select category_id into strict v_category_id
        from public.metadata_category
        where lower(btrim(name)) = lower(btrim(v_frequency.category));

        select (item ->> 'relative_frequency')::double precision
        into v_previous_relative_frequency
        from jsonb_array_elements(v_previous) as item
        where lower(btrim(item ->> 'category')) =
              lower(btrim(v_frequency.category))
          and item ->> 'value' = v_frequency.value;

        v_current_relative_frequency :=
            v_frequency.frequency::double precision / p_sample_size * 100;
        v_expected_growth := case
            when not found or v_previous_relative_frequency = 0 then null
            else (
                (v_current_relative_frequency - v_previous_relative_frequency)
                / (v_previous_relative_frequency + 1)
            ) * 100
        end;

        select ranked.rank into v_rank
        from (
            select row_number() over (
                partition by lower(btrim(candidate.category))
                order by active.ordinality
            )::integer as rank,
            candidate.category,
            candidate.value
            from jsonb_array_elements(p_active_trends)
                with ordinality as active(value, ordinality)
            cross join lateral jsonb_to_record(active.value) as candidate(
                category text, value text
            )
        ) as ranked
        where lower(btrim(ranked.category)) =
              lower(btrim(v_frequency.category))
          and ranked.value = v_frequency.value;

        for v_candidate in
            select candidate.*
            from jsonb_to_recordset(p_active_trends) as candidate(
                platform text, category text, value text, frequency integer,
                relative_frequency numeric, growth_rate_percent numeric,
                is_new boolean, collected_on date
            )
            where lower(btrim(candidate.category)) =
                  lower(btrim(v_frequency.category))
              and candidate.value = v_frequency.value
        loop
            if v_candidate.frequency is distinct from v_frequency.frequency
               or abs(
                    v_candidate.relative_frequency
                    - v_current_relative_frequency
               ) > 0.000001
               or (v_candidate.growth_rate_percent is null) is distinct from
                    (v_expected_growth is null)
               or (
                    v_candidate.growth_rate_percent is not null
                    and abs(
                        v_candidate.growth_rate_percent - v_expected_growth
                    ) > 0.000001
               )
               or v_candidate.is_new is distinct from
                    (v_expected_growth is null) then
                raise exception 'active trend metrics do not match refreshed frequencies';
            end if;
        end loop;

        insert into public.trend_engine_snapshot_refresh_rows (
            refresh_id, category_id, value, frequency, tgr, rank
        )
        values (
            v_refresh_id, v_category_id, v_frequency.value,
            v_frequency.frequency, v_expected_growth, v_rank
        );
    end loop;

    if exists (
        select 1
        from jsonb_to_recordset(p_active_trends) as candidate(
            platform text, category text, value text, frequency integer,
            relative_frequency numeric, growth_rate_percent numeric,
            is_new boolean, collected_on date
        )
        where not exists (
            select 1
            from jsonb_to_recordset(p_frequencies) as frequency(
                platform text, category text, value text, frequency integer
            )
            where lower(btrim(frequency.category)) =
                  lower(btrim(candidate.category))
              and frequency.value = candidate.value
        )
    ) then
        raise exception 'active trend does not exist in frequency snapshot';
    end if;

    return v_refresh_id;
end;
$$;

revoke all on function public.refresh_daily_trend_snapshot(uuid, integer, jsonb, jsonb)
    from public, anon, authenticated;
grant execute on function public.refresh_daily_trend_snapshot(uuid, integer, jsonb, jsonb)
    to service_role;

revoke all on function public.get_previous_trend_frequencies(text, date)
    from public, anon, authenticated;
grant execute on function public.get_previous_trend_frequencies(text, date)
    to service_role;
