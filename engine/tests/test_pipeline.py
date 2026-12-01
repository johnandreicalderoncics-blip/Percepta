from dataclasses import replace
from datetime import UTC, datetime

import pytest

from percepta.apify import IncompleteSampleError
from percepta.config import Settings
from percepta.models import ElementCategory, Platform, VideoPost
from percepta.pipeline import run_platform_daily
from percepta.supabase import SupabaseError


NOW = datetime(2026, 10, 19, 12, tzinfo=UTC)


def settings():
    return replace(Settings.from_env({}), daily_sample_size=100)


def posts(count=100):
    return tuple(
        VideoPost(
            platform=Platform.TIKTOK,
            post_id=f"video-{index}",
            published_at=NOW,
            caption="caption",
            content_category="food",
            audio_title="Original sound",
            hashtags=("#food",),
            keywords=("meal prep",),
        )
        for index in range(count)
    )


class FakeCollector:
    def __init__(self, result):
        self.result = result
        self.calls = []

    async def collect(self, platform, *, now=None):
        self.calls.append((platform, now))
        if isinstance(self.result, Exception):
            raise self.result
        return self.result

    async def aclose(self):
        pass


class FakeRepository:
    def __init__(self):
        self.calls = []
        self.previous = None
        self.published = ()
        self.successful_runs = set()
        self.begin_error = None

    async def has_successful_run(self, platform, collected_on):
        return (platform, collected_on) in self.successful_runs

    async def begin_run(self, platform, collected_on):
        self.calls.append(("begin", platform, collected_on))
        if self.begin_error:
            self.successful_runs.add((platform, collected_on))
            raise self.begin_error
        return "run-1"

    async def stage_posts(self, run_id, platform, records):
        self.calls.append(("stage", run_id, len(records)))

    async def previous_frequencies(self, platform, previous_day):
        self.calls.append(("previous", previous_day))
        return self.previous

    async def publish_snapshot(self, run_id, sample_size, frequencies, trends):
        self.published = trends
        self.calls.append(("publish", run_id, sample_size, len(frequencies), len(trends)))

    async def fail_run(self, run_id, *, status, sample_size, error):
        self.calls.append(("fail", run_id, status, sample_size, error))

    async def aclose(self):
        pass


@pytest.mark.asyncio
async def test_pipeline_publishes_only_a_full_snapshot_and_uses_previous_day():
    repository = FakeRepository()
    result = await run_platform_daily(
        settings(),
        Platform.TIKTOK,
        now=NOW,
        collector=FakeCollector(posts()),
        repository=repository,
    )

    assert result.sample_size == 100
    assert result.platform == Platform.TIKTOK
    assert result.frequency_count == 3
    assert repository.calls[0][0] == "begin"
    assert repository.calls[1] == ("stage", "run-1", 100)
    assert repository.calls[2][1].isoformat() == "2026-10-18"
    assert repository.calls[-1][0] == "publish"


@pytest.mark.asyncio
async def test_pipeline_skips_collection_when_platform_already_succeeded_today():
    repository = FakeRepository()
    repository.successful_runs.add((Platform.TIKTOK, NOW.date()))
    collector = FakeCollector(posts())

    result = await run_platform_daily(
        settings(),
        Platform.TIKTOK,
        now=NOW,
        collector=collector,
        repository=repository,
    )

    assert result is None
    assert repository.calls == []
    assert collector.calls == []


@pytest.mark.asyncio
async def test_pipeline_skips_when_another_run_succeeds_after_preflight():
    repository = FakeRepository()
    repository.begin_error = SupabaseError("collection run already exists")
    collector = FakeCollector(posts())

    result = await run_platform_daily(
        settings(),
        Platform.TIKTOK,
        now=NOW,
        collector=collector,
        repository=repository,
    )

    assert result is None
    assert [call[0] for call in repository.calls] == ["begin"]
    assert collector.calls == []


@pytest.mark.asyncio
async def test_pipeline_marks_incomplete_without_staging_or_publishing():
    repository = FakeRepository()
    with pytest.raises(IncompleteSampleError):
        await run_platform_daily(
            settings(),
            Platform.TIKTOK,
            now=NOW,
            collector=FakeCollector(
                IncompleteSampleError(Platform.TIKTOK, 100, 72)
            ),
            repository=repository,
        )

    assert [call[0] for call in repository.calls] == ["begin", "fail"]
    assert repository.calls[-1][2:4] == ("incomplete", 72)


@pytest.mark.asyncio
async def test_pipeline_marks_processing_failure_and_preserves_failure():
    repository = FakeRepository()
    repository.previous = {
        (Platform.TIKTOK, ElementCategory.AUDIO, "original sound"): 0
    }
    with pytest.raises(RuntimeError, match="publish unavailable"):
        await run_platform_daily(
            settings(),
            Platform.TIKTOK,
            now=NOW,
            collector=FakeCollector(posts()),
            repository=FailingPublisher(repository),
        )
    assert repository.calls[-1][0] == "fail"
    assert repository.calls[-1][2] == "failed"


class FailingPublisher(FakeRepository):
    def __init__(self, delegate):
        self.delegate = delegate
        self.calls = delegate.calls

    async def has_successful_run(self, platform, collected_on):
        return await self.delegate.has_successful_run(platform, collected_on)

    async def begin_run(self, platform, collected_on):
        return await self.delegate.begin_run(platform, collected_on)

    async def stage_posts(self, run_id, platform, records):
        await self.delegate.stage_posts(run_id, platform, records)

    async def previous_frequencies(self, platform, previous_day):
        return await self.delegate.previous_frequencies(platform, previous_day)

    async def publish_snapshot(self, run_id, sample_size, frequencies, trends):
        raise RuntimeError("publish unavailable")

    async def fail_run(self, run_id, *, status, sample_size, error):
        await self.delegate.fail_run(
            run_id, status=status, sample_size=sample_size, error=error
        )


# Every sampled post carries "#food", so today's relative frequency is 100.0.
# A previous day at the same rate gives a TGR of exactly zero: eligible on
# occurrences, but not growing.
_STEADY_HASHTAG = {(Platform.TIKTOK, ElementCategory.HASHTAG, "food"): 100.0}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("include_non_growing", "expected"),
    [(False, {"meal prep"}), (True, {"meal prep", "food"})],
)
async def test_pipeline_passes_the_non_growing_setting_to_the_ranker(
    include_non_growing, expected
):
    repository = FakeRepository()
    repository.previous = _STEADY_HASHTAG

    await run_platform_daily(
        replace(settings(), include_non_growing_trends=include_non_growing),
        Platform.TIKTOK,
        now=NOW,
        collector=FakeCollector(posts()),
        repository=repository,
    )

    assert {trend.value for trend in repository.published} == expected
