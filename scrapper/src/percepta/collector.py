from __future__ import annotations

import logging
from datetime import datetime

from percepta.apify import ApifyClient
from percepta.config import Settings
from percepta.firecrawl import FirecrawlClient
from percepta.models import Platform, VideoPost


logger = logging.getLogger(__name__)


class FailoverCollector:
    def __init__(self, settings: Settings) -> None:
        self._apify = ApifyClient(settings)
        self._firecrawl = FirecrawlClient(settings)

    async def collect(
        self,
        platform: Platform,
        *,
        now: datetime | None = None,
    ) -> tuple[VideoPost, ...]:
        try:
            return await self._apify.collect(platform, now=now)
        except Exception as apify_error:
            logger.warning(
                "Primary Apify collection failed for %s; trying Firecrawl: %s: %s",
                platform.value,
                type(apify_error).__name__,
                apify_error,
            )
            try:
                posts = await self._firecrawl.collect(platform, now=now)
            except Exception as firecrawl_error:
                raise RuntimeError(
                    f"Apify failed ({type(apify_error).__name__}: {apify_error}); "
                    f"Firecrawl fallback failed "
                    f"({type(firecrawl_error).__name__}: {firecrawl_error})"
                ) from firecrawl_error
            logger.info(
                "Firecrawl fallback produced a complete sample platform=%s posts=%d",
                platform.value,
                len(posts),
            )
            return posts

    async def aclose(self) -> None:
        try:
            await self._apify.aclose()
        finally:
            await self._firecrawl.aclose()
