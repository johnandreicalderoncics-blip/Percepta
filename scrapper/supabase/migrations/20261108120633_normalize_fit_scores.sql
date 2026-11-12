do $$
begin
    if exists (
        select 1
        from public.trend_engine_fit_scores
        where video_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) then
        raise exception 'cannot normalize fit scores: a video_id is not a UUID';
    end if;

    if exists (
        select 1
        from public.trend_engine_fit_scores as fit
        where not exists (
            select 1
            from public.video
            where video_id::text = fit.video_id
        )
    ) then
        raise exception 'cannot normalize fit scores: a score references a missing video';
    end if;

    if exists (
        select 1
        from public.trend_engine_fit_scores
        where jsonb_typeof(category_breakdown) is distinct from 'array'
    ) then
        raise exception 'cannot normalize fit scores: category breakdown is not an array';
    end if;

    if exists (
        select 1
        from public.trend_engine_fit_scores as fit
        cross join lateral jsonb_to_recordset(fit.category_breakdown) as item(
            category text, matched_elements integer, total_elements integer
        )
        left join public.metadata_category as category
          on lower(btrim(category.name)) = lower(btrim(item.category))
        where category.category_id is null
           or item.matched_elements is null
           or item.total_elements is null
           or item.total_elements <= 0
           or item.matched_elements < 0
           or item.matched_elements > item.total_elements
    ) then
        raise exception 'cannot normalize fit scores: category breakdown has invalid entries';
    end if;

    if exists (
        select 1
        from public.trend_engine_fit_scores as fit
        cross join lateral jsonb_to_recordset(fit.category_breakdown) as item(
            category text, matched_elements integer, total_elements integer
        )
        group by fit.platform_id, fit.video_id, lower(btrim(item.category))
        having count(*) > 1
    ) then
        raise exception 'cannot normalize fit scores: category breakdown has duplicate categories';
    end if;
end;
$$;

drop function public.save_trend_engine_fit_score(
    text, text, timestamptz, integer, integer, numeric, jsonb
);

alter table public.trend_engine_fit_scores
    drop constraint if exists trend_engine_fit_scores_check;
alter table public.trend_engine_fit_scores
    drop column score,
    alter column video_id type uuid using video_id::uuid,
    add constraint trend_engine_fit_scores_video_id_fkey
        foreign key (video_id) references public.video(video_id) on delete cascade,
    add column score numeric(6, 3)
        generated always as (
            round(matched_elements::numeric / total_elements * 100, 3)
        ) stored;

create table public.trend_engine_fit_score_categories (
    platform_id uuid not null,
    video_id uuid not null,
    category_id uuid not null references public.metadata_category(category_id),
    matched_elements integer not null check (matched_elements >= 0),
    total_elements integer not null check (total_elements > 0),
    score numeric(6, 3)
        generated always as (
            round(matched_elements::numeric / total_elements * 100, 3)
        ) stored,
    primary key (platform_id, video_id, category_id),
    foreign key (platform_id, video_id)
        references public.trend_engine_fit_scores(platform_id, video_id)
        on delete cascade,
    check (matched_elements <= total_elements)
);

insert into public.trend_engine_fit_score_categories (
    platform_id, video_id, category_id, matched_elements, total_elements
)
select
    fit.platform_id,
    fit.video_id,
    category.category_id,
    item.matched_elements,
    item.total_elements
from public.trend_engine_fit_scores as fit
cross join lateral jsonb_to_recordset(fit.category_breakdown) as item(
    category text, matched_elements integer, total_elements integer
)
join public.metadata_category as category
  on lower(btrim(category.name)) = lower(btrim(item.category));

alter table public.trend_engine_fit_scores
    drop column category_breakdown,
    add constraint trend_engine_fit_scores_matched_total_check
        check (matched_elements <= total_elements);

alter table public.trend_engine_fit_score_categories enable row level security;
revoke all on public.trend_engine_fit_score_categories from anon, authenticated;
grant all on public.trend_engine_fit_score_categories to service_role;

create function public.save_trend_engine_fit_score(
    p_platform text,
    p_video_id uuid,
    p_scored_at timestamptz,
    p_matched_elements integer,
    p_total_elements integer,
    p_category_breakdown jsonb
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_platform_id uuid;
    v_breakdown_matched integer;
    v_breakdown_total integer;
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

    if exists (
        select 1
        from jsonb_to_recordset(p_category_breakdown) as item(
            category text, matched_elements integer, total_elements integer
        )
        left join public.metadata_category as category
          on lower(btrim(category.name)) = lower(btrim(item.category))
        where category.category_id is null
           or item.matched_elements is null
           or item.total_elements is null
           or item.total_elements <= 0
           or item.matched_elements < 0
           or item.matched_elements > item.total_elements
    ) then
        raise exception 'category breakdown contains invalid entries';
    end if;

    if exists (
        select 1
        from jsonb_to_recordset(p_category_breakdown) as item(
            category text, matched_elements integer, total_elements integer
        )
        group by lower(btrim(item.category))
        having count(*) > 1
    ) then
        raise exception 'category breakdown contains duplicate categories';
    end if;

    select coalesce(sum(item.matched_elements), 0),
           coalesce(sum(item.total_elements), 0)
    into v_breakdown_matched, v_breakdown_total
    from jsonb_to_recordset(p_category_breakdown) as item(
        category text, matched_elements integer, total_elements integer
    );

    if v_breakdown_matched is distinct from p_matched_elements
       or v_breakdown_total is distinct from p_total_elements then
        raise exception 'category breakdown totals must match the fit score';
    end if;

    insert into public.trend_engine_fit_scores (
        platform_id, video_id, scored_at, matched_elements, total_elements
    ) values (
        v_platform_id, p_video_id, p_scored_at, p_matched_elements, p_total_elements
    )
    on conflict (platform_id, video_id) do update set
        scored_at = excluded.scored_at,
        matched_elements = excluded.matched_elements,
        total_elements = excluded.total_elements;

    delete from public.trend_engine_fit_score_categories
    where platform_id = v_platform_id and video_id = p_video_id;

    insert into public.trend_engine_fit_score_categories (
        platform_id, video_id, category_id, matched_elements, total_elements
    )
    select
        v_platform_id,
        p_video_id,
        category.category_id,
        item.matched_elements,
        item.total_elements
    from jsonb_to_recordset(p_category_breakdown) as item(
        category text, matched_elements integer, total_elements integer
    )
    join public.metadata_category as category
      on lower(btrim(category.name)) = lower(btrim(item.category));
end;
$$;

revoke all on function public.save_trend_engine_fit_score(
    text, uuid, timestamptz, integer, integer, jsonb
) from public, anon, authenticated;
grant execute on function public.save_trend_engine_fit_score(
    text, uuid, timestamptz, integer, integer, jsonb
) to service_role;
