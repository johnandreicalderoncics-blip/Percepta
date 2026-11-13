from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any, Mapping, Sequence
from urllib.parse import quote

import httpx

from percepta.config import Settings
from percepta.engine import ActiveTrend, PlatformFitScore, TrendKey
from percepta.models import (
    ElementCategory,
    Platform,
    TrendFrequency,
    VideoPost,
    normalize_value,
)


class SupabaseError(RuntimeError):
    """Raised when a Supabase REST or RPC operation fails."""


class SupabaseRepository:
    def __init__(
        self,
        settings: Settings,
        *,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        base_url, service_key = settings.require_supabase()
        self._service_key = service_key
        self._client = http_client or httpx.AsyncClient(
            base_url=f"{base_url}/rest/v1",
            timeout=httpx.Timeout(30.0, connect=15.0),
        )
        self._owns_client = http_client is None

    async def aclose(self) -> None:
        if self._owns_client:
            await self._client.aclose()

    async def begin_run(self, platform: Platform, collected_on: date) -> str:
        result = await self._rpc(
            "start_collection_run",
            {
                "p_platform": platform.value,
                "p_collection_date": collected_on.isoformat(),
                "p_started_at": datetime.now(UTC).isoformat(),
            },
        )
        if not isinstance(result, str) or not result:
            raise SupabaseError("start_collection_run did not return a run ID")
        return result

    async def stage_posts(
        self, run_id: str, platform: Platform, posts: Sequence[VideoPost]
    ) -> None:
        rows = [
            {
                "run_id": run_id,
                "post_no": index,
                "post_id": post.post_id,
                "published_at": post.published_at.isoformat(),
                "metadata": {
                    "platform": platform.value,
                    "caption": post.caption,
                    "content_category": post.content_category,
                    "audio_title": post.audio_title,
                    "audio_artist": post.audio_artist,
                    "hashtags": list(post.hashtags),
                    "keywords": list(post.keywords),
                },
            }
            for index, post in enumerate(posts, start=1)
        ]
        if not rows:
            return
        await self._request(
            "POST",
            "/trend_engine_raw_posts",
            params={"on_conflict": "run_id,post_id"},
            json=rows,
            headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
        )

    async def previous_frequencies(
        self, platform: Platform, previous_day: date
    ) -> dict[TrendKey, float] | None:
        payload = await self._rpc(
            "get_previous_trend_frequencies",
            {
                "p_platform": platform.value,
                "p_collection_date": previous_day.isoformat(),
            },
        )
        if not isinstance(payload, list):
            raise SupabaseError(
                "get_previous_trend_frequencies must return a JSON array"
            )
        if not payload:
            return None
        previous: dict[TrendKey, float] = {}
        for row in payload:
            if not isinstance(row, Mapping):
                raise SupabaseError("Previous frequency response has a malformed row")
            try:
                category = ElementCategory(row["category"])
                value = normalize_value(str(row["value"]), category)
                relative_frequency = float(row["relative_frequency"])
            except (KeyError, TypeError, ValueError) as exc:
                raise SupabaseError(
                    "Previous frequency response has invalid data"
                ) from exc
            previous[(platform, category, value)] = relative_frequency
        return previous

    async def active_trends(self, platform: Platform) -> tuple[ActiveTrend, ...]:
        payload = await self._rpc(
            "get_active_trend_snapshot",
            {"p_platform": platform.value},
        )
        if not isinstance(payload, list):
            raise SupabaseError("get_active_trend_snapshot must return a JSON array")
        trends: list[ActiveTrend] = []
        for row in payload:
            if not isinstance(row, Mapping):
                raise SupabaseError("Active trend response has a malformed row")
            try:
                growth = row["growth_rate_percent"]
                trends.append(
                    ActiveTrend(
                        platform=Platform(row["platform"]),
                        category=ElementCategory(row["category"]),
                        value=str(row["value"]),
                        frequency=int(row["frequency"]),
                        relative_frequency=float(row["relative_frequency"]),
                        growth_rate_percent=(
                            None if growth is None else float(growth)
                        ),
                        is_new=bool(row["is_new"]),
                        collected_on=date.fromisoformat(row["collected_on"]),
                    )
                )
            except (KeyError, TypeError, ValueError) as exc:
                raise SupabaseError(
                    "Active trend response has invalid trend data"
                ) from exc
        return tuple(trends)

    async def publish_snapshot(
        self,
        run_id: str,
        sample_size: int,
        frequencies: Sequence[TrendFrequency],
        trends: Sequence[ActiveTrend],
    ) -> None:
        await self._rpc(
            "publish_daily_snapshot",
            {
                "p_run_id": run_id,
                "p_sample_size": sample_size,
                "p_frequencies": [
                    {
                        "platform": item.platform.value,
                        "category": item.category.value,
                        "value": normalize_value(item.value, item.category),
                        "frequency": item.frequency,
                    }
                    for item in frequencies
                ],
                "p_active_trends": [
                    {
                        "platform": item.platform.value,
                        "category": item.category.value,
                        "value": normalize_value(item.value, item.category),
                        "frequency": item.frequency,
                        "relative_frequency": item.relative_frequency,
                        "growth_rate_percent": item.growth_rate_percent,
                        "is_new": item.is_new,
                        "collected_on": item.collected_on.isoformat(),
                    }
                    for item in trends
                ],
            },
        )

    async def refresh_daily_snapshot(
        self,
        run_id: str,
        sample_size: int,
        frequencies: Sequence[TrendFrequency],
        trends: Sequence[ActiveTrend],
    ) -> str:
        result = await self._rpc(
            "refresh_daily_trend_snapshot",
            {
                "p_run_id": run_id,
                "p_sample_size": sample_size,
                "p_frequencies": [
                    {
                        "platform": item.platform.value,
                        "category": item.category.value,
                        "value": normalize_value(item.value, item.category),
                        "frequency": item.frequency,
                    }
                    for item in frequencies
                ],
                "p_active_trends": [
                    {
                        "platform": item.platform.value,
                        "category": item.category.value,
                        "value": normalize_value(item.value, item.category),
                        "frequency": item.frequency,
                        "relative_frequency": item.relative_frequency,
                        "growth_rate_percent": item.growth_rate_percent,
                        "is_new": item.is_new,
                        "collected_on": item.collected_on.isoformat(),
                    }
                    for item in trends
                ],
            },
        )
        if not isinstance(result, str) or not result:
            raise SupabaseError(
                "refresh_daily_trend_snapshot did not return a refresh ID"
            )
        return result

    async def fail_run(
        self,
        run_id: str,
        *,
        status: str,
        sample_size: int,
        error: str,
    ) -> None:
        if status not in {"incomplete", "failed"}:
            raise ValueError("failure status must be 'incomplete' or 'failed'")
        await self._rpc(
            "fail_collection_run",
            {
                "p_run_id": run_id,
                "p_status": status,
                "p_sample_size": sample_size,
                "p_error_message": error[:4000],
            },
        )

    async def save_fit_score(
        self,
        video_id: str,
        score: PlatformFitScore,
        *,
        scored_at: datetime | None = None,
    ) -> None:
        await self._rpc(
            "save_trend_engine_fit_score",
            {
                "p_platform": score.platform.value,
                "p_video_id": video_id,
                "p_scored_at": (scored_at or datetime.now(UTC)).isoformat(),
                "p_matched_elements": score.matched_elements,
                "p_total_elements": score.total_elements,
                "p_category_breakdown": [
                    {
                        "category": item.category.value,
                        "matched_elements": item.matched_elements,
                        "total_elements": item.total_elements,
                        "score": item.score,
                    }
                    for item in score.category_scores
                ],
            },
        )

    async def _rpc(self, function_name: str, payload: Mapping[str, Any]) -> Any:
        response = await self._request(
            "POST",
            f"/rpc/{quote(function_name, safe='')}",
            json=payload,
        )
        if not response.content:
            return None
        try:
            return response.json()
        except ValueError as exc:
            raise SupabaseError(
                f"{function_name} returned a non-JSON response"
            ) from exc

    async def _request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        headers = {
            "apikey": self._service_key,
            "Authorization": f"Bearer {self._service_key}",
        }
        headers.update(kwargs.pop("headers", {}))
        try:
            response = await self._client.request(
                method,
                path,
                headers=headers,
                **kwargs,
            )
        except httpx.HTTPError as exc:
            raise SupabaseError(f"Supabase request failed: {exc}") from exc
        try:
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            raise SupabaseError(
                f"Supabase request failed with HTTP {response.status_code}"
            ) from exc
        return response
