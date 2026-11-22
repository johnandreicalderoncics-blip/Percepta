from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Any, Mapping
from urllib.parse import urlparse

import httpx

from percepta.apify import IncompleteSampleError
from percepta.config import Settings
from percepta.models import Platform, VideoPost, normalize_post


class FirecrawlError(RuntimeError):
    """Raised when Firecrawl cannot produce a complete eligible sample."""


_TIKTOK_VIDEO_ID = re.compile(r"/video/(\d+)")
_INSTAGRAM_POST_ID = re.compile(r"/(?:p|reel|reels)/([A-Za-z0-9_-]+)")

# Instagram shortcode alphabet (base64url variant used by Instagram)
_IG_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
# Instagram's custom epoch offset in milliseconds (2011-01-01T00:00:00Z approx)
_IG_EPOCH_MS = 1_314_220_021_721


def _timestamp_from_instagram_shortcode(shortcode: str) -> datetime | None:
    """Decode the creation timestamp embedded in an Instagram shortcode.

    Instagram media IDs encode a millisecond timestamp in the upper bits.
    The shortcode is a base64url representation of that numeric media ID,
    so the timestamp can be recovered without any API call.
    """
    try:
        n = 0
        for ch in shortcode:
            n = n * 64 + _IG_ALPHABET.index(ch)
        ts_ms = (n >> 23) + _IG_EPOCH_MS
        return datetime.fromtimestamp(ts_ms / 1000, UTC)
    except (ValueError, OSError, OverflowError):
        return None


def _timestamp_from_tiktok_id(video_id: str) -> datetime | None:
    """Decode the creation timestamp from a TikTok Snowflake video ID.

    TikTok video IDs follow the Snowflake format: the top 32 bits are
    Unix seconds, so right-shifting by 32 gives the creation time.
    """
    try:
        ts = int(video_id) >> 32
        return datetime.fromtimestamp(ts, UTC)
    except (ValueError, OSError, OverflowError):
        return None


class FirecrawlClient:
    def __init__(
        self,
        settings: Settings,
        *,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.settings = settings
        self._client = http_client or httpx.AsyncClient(
            base_url="https://api.firecrawl.dev/v2",
            timeout=httpx.Timeout(60.0, connect=15.0),
        )
        self._owns_client = http_client is None

    async def aclose(self) -> None:
        if self._owns_client:
            await self._client.aclose()

    async def collect(
        self,
        platform: Platform,
        *,
        now: datetime | None = None,
    ) -> tuple[VideoPost, ...]:
        api_key, query = self.settings.require_firecrawl(platform.value)
        domain = "tiktok.com" if platform == Platform.TIKTOK else "instagram.com"
        if len(query) > 500:
            raise FirecrawlError("Firecrawl search query cannot exceed 500 characters")
        response = await self._client.post(
            "/search",
            headers={"Authorization": f"Bearer {api_key}"},
            json={
                "query": query,
                "limit": self.settings.daily_sample_size,
                "sources": [{"type": "web", "tbs": "sbd:1,qdr:w"}],
                "includeDomains": [domain],
                "scrapeOptions": {"formats": [{"type": "markdown"}]},
            },
        )
        response.raise_for_status()
        payload = response.json()
        if isinstance(payload, Mapping) and payload.get("success") is False:
            raise FirecrawlError("Firecrawl search request was unsuccessful")
        data = payload.get("data") if isinstance(payload, Mapping) else None
        results = data.get("web") if isinstance(data, Mapping) else None
        if not isinstance(results, list):
            raise FirecrawlError("Firecrawl search response has no web results")

        collected_at = now or datetime.now(UTC)
        by_id: dict[str, VideoPost] = {}
        for result in results:
            if not isinstance(result, Mapping):
                continue
            post = normalize_post(
                self._to_post_record(result, platform),
                platform,
                now=collected_at,
                lookback_days=self.settings.lookback_days,
            )
            if post is not None:
                existing = by_id.get(post.post_id)
                if existing is None or post.published_at > existing.published_at:
                    by_id[post.post_id] = post

        posts = sorted(
            by_id.values(),
            key=lambda post: (-post.published_at.timestamp(), post.post_id),
        )[: self.settings.daily_sample_size]
        if len(posts) != self.settings.daily_sample_size:
            raise IncompleteSampleError(
                platform, self.settings.daily_sample_size, len(posts)
            )
        return tuple(posts)

    @staticmethod
    def _to_post_record(
        result: Mapping[str, Any], platform: Platform
    ) -> dict[str, Any]:
        url = result.get("url")
        if not isinstance(url, str):
            return {}
        hostname = (urlparse(url).hostname or "").lower()
        expected_domain = (
            "tiktok.com" if platform == Platform.TIKTOK else "instagram.com"
        )
        if not (
            hostname == expected_domain
            or hostname.endswith(f".{expected_domain}")
        ):
            return {}
        if platform == Platform.TIKTOK:
            match = _TIKTOK_VIDEO_ID.search(url)
        else:
            match = _INSTAGRAM_POST_ID.search(url)
        if match is None:
            return {}

        post_id = match.group(1)

        metadata = result.get("metadata")
        metadata = metadata if isinstance(metadata, Mapping) else {}

        # Prefer an explicit publish date from the response metadata.
        # TikTok and Instagram rarely include one in Firecrawl results, so fall
        # back to decoding the timestamp that is embedded in every post ID.
        published = next(
            (
                result.get(key) or metadata.get(key)
                for key in (
                    "publishedAt",
                    "publishedDate",
                    "publishedTime",
                    "date",
                    "og:published_time",
                    "article:published_time",
                )
                if result.get(key) or metadata.get(key)
            ),
            None,
        )
        if published is None:
            if platform == Platform.TIKTOK:
                decoded = _timestamp_from_tiktok_id(post_id)
            else:
                decoded = _timestamp_from_instagram_shortcode(post_id)
            if decoded is not None:
                published = decoded.isoformat()

        description = result.get("description")
        title = result.get("title")
        caption = " ".join(
            value.strip()
            for value in (description, title)
            if isinstance(value, str) and value.strip()
        )
        return {
            "id": post_id,
            "publishedAt": published,
            "caption": caption,
            "description": result.get("markdown") or caption,
        }
