-- Multi-day pool for active trends.
--
-- `active_trend` stays exactly as it was: the record of what one collection run
-- published. This migration adds a read model on top of the rows that already
-- exist in `trend_history` / `trend_engine_snapshot_refresh_rows`, pooling the
-- last ACTIVE_TREND_POOL_RUNS successful runs per platform so that a category
-- which came up short today fills its remaining slots with recent trends.
--
-- Nothing on the write path changes: `publish_daily_snapshot`,
-- `refresh_daily_trend_snapshot` and the per-run `rank` are untouched.
--
-- Window size is the literal 3 below (the last three successful runs per
-- platform, not the last three calendar days, so a missed cron degrades the
-- pool instead of emptying it). It is deliberately a constant and not an env
-- var: `server/src/routes/trends.js` reads this view directly without going
-- through the engine. Changing it means a new migration.
--
-- Ordering invariant, which the cap depends on: every row from a platform's
-- most recent run sorts ahead of every carried-over row, so on a day where a
-- category fills all ten slots the pool is identical to that run's snapshot and
-- carry-overs can only occupy slots that were left empty. Ranks above a
-- carry-over never move. This mirrors the invariant documented above the sort in
-- `rank_active_trends` (engine/src/percepta/engine.py).

create or replace view public.active_trend_pool
with (security_invoker = on) as
with pool_window as (
    select run.run_id,
           run.platform_id,
           run.run_date,
           run.sample_size,
           row_number() over (
               partition by run.platform_id
               order by run.run_date desc, run.run_id desc
           ) as run_recency
    from public.collection_run as run
    join public.trend_engine_run_details as details
      on details.run_id = run.run_id
    where run.status = 'successful'
      and details.run_status = 'complete'
      and run.sample_size > 0
),
windowed_runs as (
    select * from pool_window where run_recency <= 3
),
latest_refresh as (
    select distinct on (refresh.run_id)
        refresh.refresh_id,
        refresh.run_id,
        refresh.sample_size
    from public.trend_engine_snapshot_refreshes as refresh
    order by refresh.run_id, refresh.refreshed_at desc, refresh.refresh_id desc
),
ranked_rows as (
    -- Runs that were never refreshed: the published trend_history rows.
    select run.platform_id,
           run.run_id,
           run.run_date,
           run.run_recency,
           run.sample_size,
           history.history_id,
           history.category_id,
           history.value,
           history.count,
           history.tgr,
           history.rank
    from windowed_runs as run
    join public.trend_history as history
      on history.run_id = run.run_id
    left join latest_refresh as refresh
      on refresh.run_id = run.run_id
    where history.rank is not null
      and refresh.refresh_id is null
    union all
    -- Refreshed runs: the latest refresh replaces that run's rows.
    select run.platform_id,
           run.run_id,
           run.run_date,
           run.run_recency,
           refresh.sample_size,
           -- The trend_history row, not refresh_row_id: match_result and
           -- recommendation_item both have a foreign key onto
           -- trend_history.history_id, so a refresh_row_id here would make
           -- every match against a refreshed run fail to insert. A refreshed
           -- value with no trend_history row of its own cannot be referenced
           -- by either table, so this join leaves it out of the pool.
           history.history_id,
           refresh_row.category_id,
           refresh_row.value,
           refresh_row.frequency as count,
           refresh_row.tgr,
           refresh_row.rank
    from windowed_runs as run
    join latest_refresh as refresh
      on refresh.run_id = run.run_id
    join public.trend_engine_snapshot_refresh_rows as refresh_row
      on refresh_row.refresh_id = refresh.refresh_id
    join public.trend_history as history
      on history.run_id = run.run_id
     and history.category_id = refresh_row.category_id
     and history.value = refresh_row.value
    where refresh_row.rank is not null
),
deduped as (
    select distinct on (platform_id, category_id, value)
        platform_id, run_id, run_date, run_recency, sample_size,
        history_id, category_id, value, count, tgr, rank
    from ranked_rows
    order by platform_id, category_id, value, run_recency asc, rank asc
),
pooled as (
    select deduped.*,
           row_number() over (
               partition by platform_id, category_id
               order by run_recency asc, rank asc, value asc
           ) as pool_rank
    from deduped
)
select pooled.history_id,
       pooled.run_id,
       pooled.platform_id,
       platform.name as platform_name,
       pooled.category_id,
       category.name as category_name,
       pooled.value,
       pooled.count,
       pooled.tgr,
       pooled.pool_rank::integer as rank,
       pooled.rank as run_rank,
       pooled.sample_size,
       pooled.run_date as last_seen_on,
       pooled.run_recency > 1 as is_carried_over,
       (pooled.run_recency - 1)::integer as runs_since_seen
from pooled
join public.platform as platform
  on platform.platform_id = pooled.platform_id
join public.metadata_category as category
  on category.category_id = pooled.category_id
where pooled.pool_rank <= 10;

-- Mirrors get_active_trend_snapshot field for field, over the pool instead of
-- the latest run, and adds last_seen_on / is_carried_over so the engine can say
-- "as of <date>" about a carried-over measurement. relative_frequency divides by
-- the row's OWN run sample size, not the current run's.
create or replace function public.get_active_trend_pool(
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
            'category', pool.category_name,
            'value', pool.value,
            'frequency', pool.count,
            'relative_frequency',
                pool.count::double precision / nullif(pool.sample_size, 0) * 100,
            'growth_rate_percent', pool.tgr,
            'is_new', pool.tgr is null,
            'collected_on', pool.last_seen_on,
            'last_seen_on', pool.last_seen_on,
            'is_carried_over', pool.is_carried_over,
            'rank', pool.rank
        ) order by pool.category_name, pool.rank),
        '[]'::jsonb
    )
    into v_result
    from public.active_trend_pool as pool
    where pool.platform_id = v_platform_id
      and pool.sample_size > 0;

    return v_result;
end;
$$;

-- service_role only. Deliberately tighter than the live grants on
-- public.active_trend, which still carry every privilege for anon and
-- authenticated; those are harmless there only because security_invoker leaves
-- RLS to block them. Nothing but Express and the engine reads this view.
revoke all on public.active_trend_pool from public, anon, authenticated;
grant select on public.active_trend_pool to service_role;

revoke all on function public.get_active_trend_pool(text)
    from public, anon, authenticated;
grant execute on function public.get_active_trend_pool(text)
    to service_role;

-- trend_history holds every frequency row of every run, not just the ranked
-- ten, so the pool scan is worth an index. Harmless if the planner ignores it.
create index if not exists trend_history_ranked_idx
    on public.trend_history (run_id)
    where rank is not null;
