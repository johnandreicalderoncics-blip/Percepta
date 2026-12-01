from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Mapping, Protocol, Sequence

from percepta.apify import IncompleteSampleError
from percepta.collector import FailoverCollector
from percepta.config import Settings
from percepta.engine import (
    ActiveTrend,
    TrendKey,
    compute_daily_frequencies,
    rank_active_trends,
)
from percepta.models import Platform, TrendFrequency, VideoPost
from percepta.supabase import SupabaseError, SupabaseRepository


logger = logging.getLogger(__name__)


class Collector(Protocol):
    async def collect(
        self, platform: Platform, *, now: datetime | None = None
    ) -> tuple[VideoPost, ...]: ...

    async def aclose(self) -> None: ...


class TrendRepository(Protocol):
    async def has_successful_run(
        self, platform: Platform, collected_on: date
    ) -> bool: ...

    async def begin_run(self, platform: Platform, collected_on: date) -> str: ...

    async def stage_posts(
        self, run_id: str, platform: Platform, posts: Sequence[VideoPost]
    ) -> None: ...

    async def previous_frequencies(
        self, platform: Platform, previous_day: date
    ) -> Mapping[TrendKey, float] | None: ...

    async def publish_snapshot(
        self,
        run_id: str,
        sample_size: int,
        frequencies: Sequence[TrendFrequency],
        trends: Sequence[ActiveTrend],
    ) -> None: ...

    async def fail_run(
        self, run_id: str, *, status: str, sample_size: int, error: str
    ) -> None: ...

    async def aclose(self) -> None: ...


@dataclass(frozen=True)
class DailyCollectionResult:
    run_id: str
    platform: Platform
    collected_on: date
    sample_size: int
    frequency_count: int
    active_trend_count: int


class DailyCollectionError(RuntimeError):
    pass


async def run_platform_daily(
    settings: Settings,
    platform: Platform,
    *,
    now: datetime | None = None,
    collector: Collector | None = None,
    repository: TrendRepository | None = None,
) -> DailyCollectionResult | None:
    current_time = now or datetime.now(UTC)
    current_time = (
        current_time.replace(tzinfo=UTC)
        if current_time.tzinfo is None
        else current_time.astimezone(UTC)
    )
    collected_on = current_time.date()
    owns_collector = collector is None
    owns_repository = repository is None
    repository = repository or SupabaseRepository(settings)

    run_id: str | None = None
    observed_sample_size = 0
    try:
        if await repository.has_successful_run(platform, collected_on):
            logger.info(
                "Skipping collection with existing successful run platform=%s date=%s",
                platform.value,
                collected_on.isoformat(),
            )
            return None
        try:
            run_id = await repository.begin_run(platform, collected_on)
        except SupabaseError:
            if not await repository.has_successful_run(platform, collected_on):
                raise
            logger.info(
                "Skipping collection after another run succeeded platform=%s date=%s",
                platform.value,
                collected_on.isoformat(),
            )
            return None
        if collector is None:
            collector = FailoverCollector(settings)
        posts = await collector.collect(platform, now=current_time)
        observed_sample_size = len(posts)
        if observed_sample_size != settings.daily_sample_size:
            raise IncompleteSampleError(
                platform, settings.daily_sample_size, observed_sample_size
            )
        await repository.stage_posts(run_id, platform, posts)
        frequencies = compute_daily_frequencies(
            posts,
            collected_on=collected_on,
            sample_size=settings.daily_sample_size,
        )
        history = [
            await repository.previous_frequencies(
                platform, collected_on - timedelta(days=offset)
            )
            for offset in range(1, max(settings.stability_window_days, 2))
        ]
        previous_frequencies = history[0]
        active_trends = rank_active_trends(
            frequencies,
            previous_frequencies=previous_frequencies,
            minimum_occurrences=settings.min_trend_occurrences,
            limit_per_category=settings.trends_per_category,
            history=history,
            daily_minimum=settings.daily_min_occurrences,
            stability_min_days=settings.stability_min_days,
            include_non_growing=settings.include_non_growing_trends,
        )
        await repository.publish_snapshot(
            run_id,
            settings.daily_sample_size,
            frequencies,
            active_trends,
        )
        return DailyCollectionResult(
            run_id=run_id,
            platform=platform,
            collected_on=collected_on,
            sample_size=observed_sample_size,
            frequency_count=len(frequencies),
            active_trend_count=len(active_trends),
        )
    except IncompleteSampleError as exc:
        if run_id is not None:
            await repository.fail_run(
                run_id,
                status="incomplete",
                sample_size=exc.actual,
                error=str(exc),
            )
        raise
    except Exception as exc:
        if run_id is not None:
            await repository.fail_run(
                run_id,
                status="failed",
                sample_size=observed_sample_size,
                error=str(exc),
            )
        raise
    finally:
        if owns_collector and collector is not None:
            await collector.aclose()
        if owns_repository:
            await repository.aclose()


async def run_daily_collection(
    settings: Settings,
    *,
    now: datetime | None = None,
) -> tuple[DailyCollectionResult, ...]:
    results: list[DailyCollectionResult] = []
    failures: list[str] = []
    for platform in Platform:
        try:
            result = await run_platform_daily(settings, platform, now=now)
            if result is not None:
                results.append(result)
        except Exception as exc:
            failures.append(f"{platform.value}: {exc}")
    if failures:
        raise DailyCollectionError("; ".join(failures))
    return tuple(results)
