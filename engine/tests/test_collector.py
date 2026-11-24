from datetime import UTC, datetime

import pytest

from percepta.collector import FailoverCollector
from percepta.config import Settings
from percepta.models import Platform


NOW = datetime(2026, 11, 8, 12, tzinfo=UTC)


class FakeApify:
    def __init__(self, result=None, error=None):
        self.result = result
        self.error = error
        self.calls = []
        self.closed = False

    async def collect(self, platform, *, now=None):
        self.calls.append((platform, now))
        if self.error:
            raise self.error
        return self.result

    async def aclose(self):
        self.closed = True


@pytest.mark.asyncio
async def test_collector_returns_apify_result(monkeypatch):
    apify = FakeApify(result=("post-a", "post-b"))
    monkeypatch.setattr("percepta.collector.ApifyClient", lambda _: apify)
    collector = FailoverCollector(Settings.from_env({}))

    result = await collector.collect(Platform.TIKTOK, now=NOW)
    await collector.aclose()

    assert result == ("post-a", "post-b")
    assert apify.calls == [(Platform.TIKTOK, NOW)]
    assert apify.closed


@pytest.mark.asyncio
async def test_collector_propagates_apify_error(monkeypatch):
    apify = FakeApify(error=RuntimeError("Apify unavailable"))
    monkeypatch.setattr("percepta.collector.ApifyClient", lambda _: apify)
    collector = FailoverCollector(Settings.from_env({}))

    with pytest.raises(RuntimeError, match="Apify unavailable"):
        await collector.collect(Platform.TIKTOK, now=NOW)


@pytest.mark.asyncio
async def test_collector_closes_apify_on_success(monkeypatch):
    apify = FakeApify(result=())
    monkeypatch.setattr("percepta.collector.ApifyClient", lambda _: apify)
    collector = FailoverCollector(Settings.from_env({}))

    await collector.collect(Platform.TIKTOK, now=NOW)
    await collector.aclose()

    assert apify.closed
