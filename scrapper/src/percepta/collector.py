from __future__ import annotations

from datetime import datetime

from percepta.apify import ApifyClient
from percepta.config import Settings
from percepta.models import Platform, VideoPost


class FailoverCollector:
    """Thin wrapper around ApifyClient kept for pipeline compatibility."""

    def __init__(self, settings: Settings) -> None:
        self._apify = ApifyClient(settings)

    async def collect(
        self,
        platform: Platform,
        *,
        now: datetime | None = None,
    ) -> tuple[VideoPost, ...]:
        return await self._apify.collect(platform, now=now)

    async def aclose(self) -> None:
        await self._apify.aclose()
