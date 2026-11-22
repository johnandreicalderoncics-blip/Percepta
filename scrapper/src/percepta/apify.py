from __future__ import annotations

import asyncio
import time
from datetime import UTC, datetime, timedelta
from typing import Any, Mapping, Sequence
from urllib.parse import quote

import httpx

from percepta.config import Settings
from percepta.models import Platform, VideoPost, normalize_post


class ApifyError(RuntimeError):
    """Raised when an Apify actor run or dataset request fails."""


class IncompleteSampleError(ApifyError):
    def __init__(self, platform: Platform, expected: int, actual: int) -> None:
        self.platform = platform
        self.expected = expected
        self.actual = actual
        super().__init__(
            f"{platform.value} sample incomplete: expected {expected} eligible "
            f"posts, received {actual}"
        )


class ApifyClient:
    def __init__(
        self,
        settings: Settings,
        *,
        http_client: httpx.AsyncClient | None = None,
        poll_interval: float = 1.0,
        wait_timeout: float = 600.0,
        max_dataset_items: int = 1000,
    ) -> None:
        self.settings = settings
        self.poll_interval = poll_interval
        self.wait_timeout = wait_timeout
        self.max_dataset_items = max_dataset_items
        self._client = http_client or httpx.AsyncClient(
            base_url="https://api.apify.com/v2",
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
        token, actor_id, actor_input = self.settings.require_apify(platform.value)
        headers = {"Authorization": f"Bearer {token}"}
        encoded_actor_id = quote(actor_id, safe="")

        # memo23/instagram-reels-search-scraper takes queries + date range.
        # apify/instagram-scraper takes directUrls.
        # Detected by whether the list contains URLs or bare hashtag names.
        if isinstance(actor_input, (list, tuple)):
            results_limit = getattr(self.settings, "apify_instagram_results_limit", 20)
            now_dt = now or datetime.now(UTC)
            cutoff_date = (now_dt - timedelta(days=self.settings.lookback_days)).date()
            first = actor_input[0] if actor_input else ""
            if first.startswith("http"):
                run_input = {
                    "directUrls": list(actor_input),
                    "resultsType": "reels",
                    "resultsLimit": results_limit,
                    "addParentData": False,
                }
            else:
                run_input = {
                    "hashtags": list(actor_input),
                    "resultsType": "recent",
                    "recentPeriod": "week",
                    "contentType": "reels",
                    "maxResultsPerHashtag": results_limit,
                    "postedAfter": cutoff_date.isoformat(),
                    "includeDetails": True,
                }
        else:
            run_input = actor_input

        response = await self._client.post(
            f"/acts/{encoded_actor_id}/runs",
            params={"waitForFinish": "0"},
            headers=headers,
            json=run_input,
        )
        response.raise_for_status()
        run = response.json().get("data")
        if not isinstance(run, Mapping) or not run.get("id"):
            raise ApifyError("Apify did not return a run ID")

        run = await self._wait_for_run(str(run["id"]), headers=headers)
        status = run.get("status")
        if status != "SUCCEEDED":
            detail = run.get("statusMessage") or run.get("statusDetails")
            raise ApifyError(
                f"Apify actor run ended with status {status!r}: {detail or 'no details'}"
            )
        dataset_id = run.get("defaultDatasetId")
        if not dataset_id:
            raise ApifyError("Successful Apify run did not include a dataset ID")

        dataset_response = await self._client.get(
            f"/datasets/{quote(str(dataset_id), safe='')}/items",
            params={
                "format": "json",
                "clean": "true",
                "limit": str(self.max_dataset_items),
            },
            headers=headers,
        )
        dataset_response.raise_for_status()
        raw_items = dataset_response.json()
        if not isinstance(raw_items, list):
            raise ApifyError("Apify dataset response must be a JSON array")
        items: Sequence[Any] = raw_items
        collection_time = now or datetime.now(UTC)
        by_id: dict[str, VideoPost] = {}
        for raw_item in items:
            if not isinstance(raw_item, Mapping):
                continue
            post = normalize_post(
                raw_item,
                platform,
                now=collection_time,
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

    async def _wait_for_run(
        self, run_id: str, *, headers: Mapping[str, str]
    ) -> Mapping[str, Any]:
        deadline = time.monotonic() + self.wait_timeout
        while True:
            if time.monotonic() >= deadline:
                raise ApifyError(
                    f"Timed out waiting for Apify actor run {run_id}"
                )
            response = await self._client.get(
                f"/actor-runs/{quote(run_id, safe='')}",
                headers=headers,
            )
            response.raise_for_status()
            run = response.json().get("data")
            if not isinstance(run, Mapping):
                raise ApifyError("Apify run status response is malformed")
            if run.get("status") in {
                "SUCCEEDED",
                "FAILED",
                "TIMED-OUT",
                "ABORTED",
            }:
                return run
            await asyncio.sleep(self.poll_interval)
