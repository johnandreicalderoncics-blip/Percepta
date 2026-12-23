from datetime import UTC, date, datetime
from pathlib import Path

import httpx
import pytest

from percepta.config import Settings
from percepta.engine import ActiveTrend, CategoryFitScore, PlatformFitScore
from percepta.models import ElementCategory, Platform, TrendFrequency, VideoPost
from percepta.supabase import SupabaseError, SupabaseRepository


NOW = datetime(2026, 10, 19, 12, tzinfo=UTC)


def repo_settings():
    return Settings.from_env(
        {
            "SUPABASE_URL": "https://project.supabase.co/",
            "SUPABASE_SERVICE_ROLE_KEY": "server-secret",
        }
    )


@pytest.mark.asyncio
async def test_repository_uses_existing_schema_rpc_and_additive_staging():
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path.endswith("/rpc/start_collection_run"):
            return httpx.Response(200, json="run-uuid")
        if request.url.path.endswith("/rpc/get_previous_trend_frequencies"):
            return httpx.Response(
                200,
                json=[
                    {
                        "category": "hashtag",
                        "value": "food",
                        "relative_frequency": 10,
                    }
                ],
            )
        if request.url.path.endswith("/rpc/get_active_trend_pool"):
            return httpx.Response(
                200,
                json=[
                    {
                        "platform": "tiktok",
                        "category": "hashtag",
                        "value": "food",
                        "frequency": 10,
                        "relative_frequency": 10,
                        "growth_rate_percent": 25,
                        "is_new": False,
                        "collected_on": "2026-10-19",
                        "last_seen_on": "2026-10-19",
                        "is_carried_over": False,
                        "rank": 1,
                    },
                    {
                        "platform": "tiktok",
                        "category": "hashtag",
                        "value": "brunch",
                        "frequency": 8,
                        "relative_frequency": 8,
                        "growth_rate_percent": -4,
                        "is_new": False,
                        "collected_on": "2026-10-17",
                        "last_seen_on": "2026-10-17",
                        "is_carried_over": True,
                        "rank": 2,
                    },
                ],
            )
        if request.url.path.endswith("/rpc/publish_daily_snapshot"):
            return httpx.Response(204)
        return httpx.Response(201)

    client = httpx.AsyncClient(
        base_url="https://project.supabase.co/rest/v1",
        transport=httpx.MockTransport(handler),
    )
    repository = SupabaseRepository(repo_settings(), http_client=client)
    run_id = await repository.begin_run(Platform.TIKTOK, date(2026, 10, 19))
    await repository.stage_posts(
        run_id,
        Platform.TIKTOK,
        [
            VideoPost(
                platform=Platform.TIKTOK,
                post_id="video-1",
                published_at=NOW,
                caption="Caption #Food",
                content_category="food",
                audio_title="Sound",
                hashtags=("Food",),
                keywords=("recipe",),
            )
        ],
    )
    previous = await repository.previous_frequencies(
        Platform.TIKTOK, date(2026, 10, 18)
    )

    assert run_id == "run-uuid"
    assert previous == {
        (Platform.TIKTOK, ElementCategory.HASHTAG, "food"): 10.0
    }
    assert requests[0].url.path.endswith("/rpc/start_collection_run")
    assert requests[0].headers["apikey"] == "server-secret"
    assert requests[1].url.path.endswith("/trend_engine_raw_posts")
    assert b"Caption #Food" in requests[1].read()
    assert requests[1].headers["Prefer"].startswith("resolution=merge-duplicates")
    assert requests[2].url.path.endswith("/rpc/get_previous_trend_frequencies")

    active = await repository.active_trends(Platform.TIKTOK)
    assert active == (
        ActiveTrend(
            platform=Platform.TIKTOK,
            category=ElementCategory.HASHTAG,
            value="food",
            frequency=10,
            relative_frequency=10,
            growth_rate_percent=25,
            is_new=False,
            collected_on=date(2026, 10, 19),
            last_seen_on=date(2026, 10, 19),
            is_carried_over=False,
        ),
        # Carried over from an earlier run in the pool window.
        ActiveTrend(
            platform=Platform.TIKTOK,
            category=ElementCategory.HASHTAG,
            value="brunch",
            frequency=8,
            relative_frequency=8,
            growth_rate_percent=-4,
            is_new=False,
            collected_on=date(2026, 10, 17),
            last_seen_on=date(2026, 10, 17),
            is_carried_over=True,
        ),
    )

    await repository.publish_snapshot(
        run_id,
        100,
        [
            TrendFrequency(
                platform=Platform.TIKTOK,
                category=ElementCategory.HASHTAG,
                value="#Food",
                frequency=10,
                sample_size=100,
                collected_on=date(2026, 10, 19),
            )
        ],
        [
            ActiveTrend(
                platform=Platform.TIKTOK,
                category=ElementCategory.HASHTAG,
                value="#Food",
                frequency=10,
                relative_frequency=10,
                growth_rate_percent=0,
                is_new=False,
                collected_on=date(2026, 10, 19),
            )
        ],
    )
    publish_request = requests[-1]
    assert publish_request.url.path.endswith("/rpc/publish_daily_snapshot")
    assert b'"value":"food"' in publish_request.read()

    await repository.save_fit_score(
        "550e8400-e29b-41d4-a716-446655440000",
        PlatformFitScore(
            platform=Platform.TIKTOK,
            matched_elements=2,
            total_elements=3,
            score=200 / 3,
            category_scores=(
                CategoryFitScore(
                    category=ElementCategory.HASHTAG,
                    matched_elements=1,
                    total_elements=1,
                    score=100,
                ),
                CategoryFitScore(
                    category=ElementCategory.KEYWORD,
                    matched_elements=1,
                    total_elements=2,
                    score=50,
                ),
            ),
        ),
        scored_at=NOW,
    )
    assert requests[-1].url.path.endswith("/rpc/save_trend_engine_fit_score")
    score_payload = requests[-1].read()
    assert b'"category":"hashtag"' in score_payload
    assert b'"p_video_id":"550e8400-e29b-41d4-a716-446655440000"' in score_payload
    assert b'"p_score"' not in score_payload

    await repository.fail_run(
        run_id, status="incomplete", sample_size=98, error="sample too small"
    )
    assert requests[-1].url.path.endswith("/rpc/fail_collection_run")
    assert b'"p_status":"incomplete"' in requests[-1].read()
    await client.aclose()


@pytest.mark.asyncio
async def test_has_successful_run_checks_the_platform_and_utc_date():
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path.endswith("/platform"):
            return httpx.Response(
                200,
                json=[
                    {"platform_id": "tiktok-id", "name": "TikTok"},
                    {"platform_id": "instagram-id", "name": "Instagram Reels"},
                ],
            )
        if request.url.path.endswith("/collection_run"):
            return httpx.Response(200, json=[{"run_id": "run-uuid"}])
        return httpx.Response(404)

    client = httpx.AsyncClient(
        base_url="https://project.supabase.co/rest/v1",
        transport=httpx.MockTransport(handler),
    )
    repository = SupabaseRepository(repo_settings(), http_client=client)

    assert await repository.has_successful_run(
        Platform.TIKTOK, date(2026, 10, 19)
    )
    assert requests[1].url.params["platform_id"] == "eq.tiktok-id"
    assert requests[1].url.params["run_date"] == "eq.2026-10-19"
    assert requests[1].url.params["status"] == "eq.successful"
    await client.aclose()


@pytest.mark.asyncio
async def test_repository_refreshes_a_completed_snapshot_with_an_append_only_rpc():
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json="refresh-uuid")

    client = httpx.AsyncClient(
        base_url="https://project.supabase.co/rest/v1",
        transport=httpx.MockTransport(handler),
    )
    repository = SupabaseRepository(repo_settings(), http_client=client)

    refresh_id = await repository.refresh_daily_snapshot(
        "run-uuid",
        100,
        [
            TrendFrequency(
                platform=Platform.TIKTOK,
                category=ElementCategory.HASHTAG,
                value="#Food",
                frequency=10,
                sample_size=100,
                collected_on=date(2026, 10, 19),
            )
        ],
        [
            ActiveTrend(
                platform=Platform.TIKTOK,
                category=ElementCategory.HASHTAG,
                value="#Food",
                frequency=10,
                relative_frequency=10,
                growth_rate_percent=None,
                is_new=True,
                collected_on=date(2026, 10, 19),
            )
        ],
    )

    assert refresh_id == "refresh-uuid"
    assert requests[0].url.path.endswith("/rpc/refresh_daily_trend_snapshot")
    payload = requests[0].read()
    assert b'"p_run_id":"run-uuid"' in payload
    assert b'"value":"food"' in payload
    assert b'"is_new":true' in payload
    await client.aclose()


@pytest.mark.asyncio
async def test_supabase_rest_errors_are_explicit():
    client = httpx.AsyncClient(
        base_url="https://project.supabase.co/rest/v1",
        transport=httpx.MockTransport(
            lambda request: httpx.Response(500, text="database unavailable")
        ),
    )
    repository = SupabaseRepository(repo_settings(), http_client=client)

    with pytest.raises(SupabaseError, match="HTTP 500"):
        await repository.begin_run(Platform.TIKTOK, date(2026, 10, 19))
    await client.aclose()


def test_supabase_url_and_server_key_are_required():
    with pytest.raises(ValueError, match="SUPABASE_URL"):
        SupabaseRepository(Settings.from_env({}))


def test_migration_reuses_schema_without_dropping_existing_history():
    migration = (
        Path(__file__)
        .parents[1]
        .joinpath("supabase", "migrations", "202610190001_initial_trend_engine.sql")
        .read_text()
    )

    assert migration.count("enable row level security") == 3
    assert "grant all on public.trend_engine_run_details" in migration
    assert "to service_role" in migration
    assert "create or replace function public.publish_daily_snapshot" in migration
    assert "delete from public.trend_engine_raw_posts where run_id = p_run_id" in migration
    assert "create table if not exists public.raw_posts" not in migration
    assert "drop table" not in migration.lower()
    assert "delete from public.trend_history" not in migration.lower()
    assert "active_trend is the existing read view over trend_history" in migration
    assert "nullif(run.sample_size, 0) * 100" in migration
    assert "previous_run.sample_size > 0" in migration
    assert "active.count::double precision / nullif(run.sample_size, 0) * 100" in migration
    assert "v_platform_id, p_collection_date, 'Apify', 'running', 0" in migration
    assert "on conflict (platform_id, run_date) do update" in migration
    assert "where existing_run.status in ('incomplete', 'failed')" in migration
    assert "collection run already exists and is not retryable" in migration
    assert "update public.collection_run as run" in migration
    assert "set status = 'successful', sample_size = p_sample_size" in migration
    assert "set status = 'complete', sample_size = p_sample_size" not in migration
    assert "details.started_at < now() - interval '1 day'" in migration
    assert "active trend metrics must match the calculated frequency snapshot" in migration
    assert "candidate.frequency is distinct from history.count" in migration
    assert "candidate.growth_rate_percent is null" in migration
    assert "/ (v_previous_relative_frequency + 1)" in migration
    assert "candidate.is_new is distinct from (history.tgr is null)" in migration
    assert "active trend snapshot contains duplicate candidates" in migration
    assert "frequency snapshot contains duplicate category/value keys" in migration
    assert "frequency.frequency > p_sample_size" in migration
    assert "frequency.frequency < 0" in migration
    assert "active trend snapshot cannot exceed 10 candidates per category" in migration
    assert "candidate.collected_on is distinct from v_run.run_date" in migration
    assert "partition by lower(btrim(x.category))" in migration
    assert "where lower(btrim(ranked.category)) = lower(btrim(v_frequency.category))" in migration
    assert migration.count("lower(btrim(category.name)) = lower(btrim(candidate.category))") == 1
    assert "delete from public.active_trend" not in migration.lower()
    assert "insert into public.active_trend" not in migration.lower()
    assert "jsonb_array_length(p_active_trends) = 0" not in migration
    assert "save_trend_engine_fit_score" in migration
    assert "p_status not in ('incomplete', 'failed')" in migration


def test_smaller_sample_migration_updates_publish_validation():
    migration = (
        Path(__file__)
        .parents[1]
        .joinpath(
            "supabase",
            "migrations",
            "202611100001_allow_smaller_daily_samples.sql",
        )
        .read_text()
    )

    assert "public.publish_daily_snapshot(uuid,integer,jsonb,jsonb)" in migration
    assert "p_sample_size is null or p_sample_size < 1 or p_sample_size > 100" in migration
    assert "daily sample size must be between 1 and 100" in migration


def test_active_snapshot_refresh_migration_preserves_history():
    migration = (
        Path(__file__)
        .parents[1]
        .joinpath(
            "supabase",
            "migrations",
            "202611130002_append_only_trend_refresh.sql",
        )
        .read_text()
    )

    assert "create table public.trend_engine_snapshot_refreshes" in migration
    assert "create table public.trend_engine_snapshot_refresh_rows" in migration
    assert "create or replace view public.active_trend" in migration
    assert "create or replace function public.refresh_daily_trend_snapshot" in migration
    assert "create or replace function public.get_previous_trend_frequencies" in migration
    assert "delete from public.trend_history" not in migration.lower()
    assert "update public.trend_history" not in migration.lower()
    assert "latest_refresh" in migration


def test_fit_score_migration_normalizes_persisted_breakdown():
    migration = (
        Path(__file__)
        .parents[1]
        .joinpath(
            "supabase",
            "migrations",
            "20261108120633_normalize_fit_scores.sql",
        )
        .read_text()
    )

    assert "foreign key (video_id) references public.video(video_id) on delete cascade" in migration
    assert "create table public.trend_engine_fit_score_categories" in migration
    assert "references public.metadata_category(category_id)" in migration
    assert "generated always as" in migration
    assert "insert into public.trend_engine_fit_score_categories" in migration
    assert "drop column category_breakdown" in migration
    assert "drop table" not in migration.lower()


@pytest.mark.asyncio
async def test_active_trend_candidates_read_the_pool_across_runs():
    # Pool rows legitimately come from several runs, so filtering them by the
    # latest run_id would silently drop every carried-over candidate.
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path.endswith("/platform"):
            return httpx.Response(
                200, json=[{"platform_id": "tt-id", "name": "TikTok"}]
            )
        if request.url.path.endswith("/active_trend_pool"):
            return httpx.Response(
                200,
                json=[
                    {
                        "history_id": "h1",
                        "category_name": "hashtag",
                        "value": "food",
                        "tgr": 25.0,
                        "rank": 1,
                        "last_seen_on": "2026-10-19",
                        "is_carried_over": False,
                    },
                    {
                        "history_id": "h2",
                        "category_name": "hashtag",
                        "value": "brunch",
                        "tgr": None,
                        "rank": 2,
                        "last_seen_on": "2026-10-17",
                        "is_carried_over": True,
                    },
                ],
            )
        return httpx.Response(200, json=[])

    client = httpx.AsyncClient(
        base_url="https://project.supabase.co/rest/v1",
        transport=httpx.MockTransport(handler),
    )
    repository = SupabaseRepository(repo_settings(), http_client=client)
    candidates = await repository.active_trend_candidates(Platform.TIKTOK)

    pool_request = next(
        request
        for request in requests
        if request.url.path.endswith("/active_trend_pool")
    )
    assert pool_request.url.params["platform_id"] == "eq.tt-id"
    assert "run_id" not in pool_request.url.params
    assert pool_request.url.params["order"] == "rank.asc"
    assert [candidate.value for candidate in candidates] == ["food", "brunch"]
    assert candidates[0].is_carried_over is False
    assert candidates[1].is_carried_over is True
    assert candidates[1].last_seen_on == date(2026, 10, 17)


def test_active_trend_pool_migration_adds_a_read_model_only():
    migration = (
        Path(__file__)
        .parents[1]
        .joinpath(
            "supabase",
            "migrations",
            "202612110001_active_trend_pool.sql",
        )
        .read_text()
    )

    assert "create or replace view public.active_trend_pool" in migration
    assert "create or replace function public.get_active_trend_pool" in migration
    # The window: the last three successful runs per platform.
    assert "where run_recency <= 3" in migration
    # Today's rows sort ahead of every carry-over, so the cap can only be filled
    # with carry-overs in slots the current run left empty.
    assert "order by run_recency asc, rank asc" in migration
    assert "where pooled.pool_rank <= 10" in migration
    # Each row keeps its own run's sample size, so a share is never computed
    # against a different run's denominator.
    assert "nullif(pool.sample_size, 0)" in migration
    # Read model only: the publish path and the existing view are untouched.
    statements = "\n".join(
        line
        for line in migration.lower().splitlines()
        if not line.lstrip().startswith("--")
    )
    assert "publish_daily_snapshot" not in statements
    assert "refresh_daily_trend_snapshot" not in statements
    assert "create or replace view public.active_trend as" not in statements
    for write in ("insert into", "update public.", "delete from", "drop "):
        assert write not in statements
    assert "grant select on public.active_trend_pool to service_role" in migration
