from datetime import UTC, datetime

import pytest

from percepta.collector import FailoverCollector
from percepta.config import Settings
from percepta.models import Platform


NOW = datetime(2026, 11, 8, 12, tzinfo=UTC)


class FakeSource:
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
async def test_failover_uses_firecrawl_when_apify_fails(monkeypatch):
    apify = FakeSource(error=RuntimeError("usage limit reached"))
    firecrawl = FakeSource(result=("complete-sample",))
    monkeypatch.setattr("percepta.collector.ApifyClient", lambda _: apify)
    monkeypatch.setattr("percepta.collector.FirecrawlClient", lambda _: firecrawl)
    collector = FailoverCollector(Settings.from_env({}))

    result = await collector.collect(Platform.TIKTOK, now=NOW)
    await collector.aclose()

    assert result == ("complete-sample",)
    assert apify.calls == [(Platform.TIKTOK, NOW)]
    assert firecrawl.calls == [(Platform.TIKTOK, NOW)]
    assert apify.closed and firecrawl.closed


@pytest.mark.asyncio
async def test_failover_does_not_call_firecrawl_when_apify_succeeds(monkeypatch):
    apify = FakeSource(result=("apify-sample",))
    firecrawl = FakeSource(error=AssertionError("should not be called"))
    monkeypatch.setattr("percepta.collector.ApifyClient", lambda _: apify)
    monkeypatch.setattr("percepta.collector.FirecrawlClient", lambda _: firecrawl)
    collector = FailoverCollector(Settings.from_env({}))

    result = await collector.collect(Platform.TIKTOK, now=NOW)

    assert result == ("apify-sample",)
    assert firecrawl.calls == []


@pytest.mark.asyncio
async def test_failover_reports_both_source_failures(monkeypatch):
    apify = FakeSource(error=RuntimeError("Apify unavailable"))
    firecrawl = FakeSource(error=RuntimeError("Firecrawl unavailable"))
    monkeypatch.setattr("percepta.collector.ApifyClient", lambda _: apify)
    monkeypatch.setattr("percepta.collector.FirecrawlClient", lambda _: firecrawl)
    collector = FailoverCollector(Settings.from_env({}))

    with pytest.raises(RuntimeError, match="Apify failed.*Firecrawl fallback failed"):
        await collector.collect(Platform.TIKTOK, now=NOW)
