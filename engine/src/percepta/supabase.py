from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import UTC, date, datetime
from typing import Any, Mapping, Sequence
from urllib.parse import quote

import httpx

from percepta.config import Settings
from percepta.engine import ActiveTrend, PlatformFitScore, TrendKey
from percepta.models import (
    audio_matches,
    ElementCategory,
    Platform,
    TrendFrequency,
    VideoPost,
    normalize_value,
)


class SupabaseError(RuntimeError):
    pass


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

    async def has_successful_run(
        self, platform: Platform, collected_on: date
    ) -> bool:
        platform_names = {
            Platform.TIKTOK: "TikTok",
            Platform.INSTAGRAM_REELS: "Instagram Reels",
        }
        name = platform_names.get(platform)
        if not name:
            return False

        platform_response = await self._request(
            "GET",
            "/platform",
            params={"select": "platform_id,name"},
        )
        platform_rows = platform_response.json()
        if not isinstance(platform_rows, list):
            raise SupabaseError("platform query returned an invalid response")
        platform_ids = [
            row.get("platform_id")
            for row in platform_rows
            if str(row.get("name", "")).strip().casefold() == name.casefold()
        ]
        if not platform_ids:
            return False

        run_response = await self._request(
            "GET",
            "/collection_run",
            params={
                "platform_id": f"eq.{platform_ids[0]}",
                "run_date": f"eq.{collected_on.isoformat()}",
                "status": "eq.successful",
                "select": "run_id",
                "limit": "1",
            },
        )
        run_rows = run_response.json()
        if not isinstance(run_rows, list):
            raise SupabaseError("collection run query returned an invalid response")
        return bool(run_rows)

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
        """The active trend pool: the last few successful runs merged and cut to
        the same ten per category. See 202612110001_active_trend_pool.sql."""
        payload = await self._rpc(
            "get_active_trend_pool",
            {"p_platform": platform.value},
        )
        if not isinstance(payload, list):
            raise SupabaseError("get_active_trend_pool must return a JSON array")
        trends: list[ActiveTrend] = []
        for row in payload:
            if not isinstance(row, Mapping):
                raise SupabaseError("Active trend response has a malformed row")
            try:
                growth = row["growth_rate_percent"]
                last_seen = row.get("last_seen_on") or row["collected_on"]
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
                        last_seen_on=date.fromisoformat(str(last_seen)),
                        is_carried_over=bool(row.get("is_carried_over", False)),
                    )
                )
            except (KeyError, TypeError, ValueError) as exc:
                raise SupabaseError(
                    "Active trend response has invalid trend data"
                ) from exc
        return tuple(trends)

    async def active_trend_candidates(self, platform: Platform) -> list["TrendCandidate"]:
        from percepta.recommendations import TrendCandidate

        platform_id = await self.platform_id(platform)
        if not platform_id:
            return []
        # Pool rows span several runs, so they cannot be filtered by run_id.
        response = await self._request(
            "GET",
            "/active_trend_pool",
            params={
                "platform_id": f"eq.{platform_id}",
                "select": "history_id,category_name,value,tgr,rank,last_seen_on,is_carried_over",
                "order": "rank.asc",
            },
        )
        rows = response.json()
        if not isinstance(rows, list):
            raise SupabaseError("active_trend_pool must return a JSON array")
        return [
            TrendCandidate(
                history_id=str(row["history_id"]),
                category=str(row["category_name"]).lower(),
                value=str(row["value"]),
                tgr=None if row.get("tgr") is None else float(row["tgr"]),
                rank=row.get("rank"),
                last_seen_on=(
                    date.fromisoformat(str(row["last_seen_on"]))
                    if row.get("last_seen_on")
                    else None
                ),
                is_carried_over=bool(row.get("is_carried_over", False)),
            )
            for row in rows
            if row.get("history_id") and row.get("category_name") and row.get("value") is not None
        ]

    async def latest_run_failed(self, platform: Platform) -> bool:
        try:
            platforms = (await self._request("GET", "/platform", params={"select": "platform_id,name"})).json()
            names = {"tiktok": "tiktok", "instagram_reels": "instagram reels"}
            ids = [p["platform_id"] for p in platforms if str(p.get("name", "")).strip().casefold() == names[platform.value]]
            if not ids:
                return False
            runs = (await self._request(
                "GET", "/collection_run",
                params={"platform_id": f"eq.{ids[0]}", "select": "status", "order": "run_date.desc", "limit": "1"},
            )).json()
        except (SupabaseError, KeyError, ValueError):
            return False
        return bool(runs) and runs[0].get("status") in {"failed", "incomplete"}

    async def platform_id(self, platform: Platform) -> str | None:
        platform_names = {
            Platform.TIKTOK: "TikTok",
            Platform.INSTAGRAM_REELS: "Instagram Reels",
        }
        name = platform_names.get(platform)
        if not name:
            return None
        plat_response = await self._request(
            "GET",
            "/platform",
            params={"select": "platform_id,name"},
        )
        plat_rows = plat_response.json()
        if not isinstance(plat_rows, list):
            return None
        matches = [
            row["platform_id"]
            for row in plat_rows
            if str(row.get("name", "")).strip().casefold() == name.casefold()
        ]
        if not matches:
            return None
        return str(matches[0])

    async def latest_successful_run_id(self, platform: Platform) -> str | None:
        platform_id = await self.platform_id(platform)
        if not platform_id:
            return None
        run_response = await self._request(
            "GET",
            "/collection_run",
            params={
                "platform_id": f"eq.{platform_id}",
                "status": "eq.successful",
                "select": "run_id",
                "order": "run_date.desc,run_id.desc",
                "limit": "1",
            },
        )
        run_rows = run_response.json()
        if not isinstance(run_rows, list) or not run_rows:
            return None
        return str(run_rows[0]["run_id"])

    async def save_match_results(
        self,
        evaluation_id: str,
        video_id: str,
        platform: Platform,
        element_results: Sequence[Any] | None = None,
    ) -> int:
        run_id = await self.latest_successful_run_id(platform)
        if not run_id:
            return 0

        ve_response = await self._request(
            "GET",
            "/video_element",
            params={
                "video_id": f"eq.{video_id}",
                "select": "element_id,category_id,value",
            },
        )
        video_elements = ve_response.json()
        if not isinstance(video_elements, list) or not video_elements:
            return 0

        platform_id = await self.platform_id(platform)
        # Pool rows span several runs, so they cannot be filtered by run_id.
        at_response = await self._request(
            "GET",
            "/active_trend_pool",
            params={
                "platform_id": f"eq.{platform_id}",
                "select": "history_id,category_id,value",
            },
        )
        active_trends = at_response.json()
        if not isinstance(active_trends, list):
            active_trends = []

        cat_response = await self._request(
            "GET",
            "/metadata_category",
            params={"select": "category_id,name"},
        )
        category_names: dict[str, str] = {}
        for row in cat_response.json():
            category_names[row["category_id"]] = row["name"].lower()

        trends_by_category: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for trend in active_trends:
            trends_by_category[trend["category_id"]].append(trend)

        scored_by_key = {
            (r.category, normalize_value(r.value, r.category)): r for r in (element_results or [])
        }
        match_rows: list[dict[str, Any]] = []
        for ve in video_elements:
            cat_id = ve["category_id"]
            cat_name = category_names.get(cat_id, "")
            try:
                category = ElementCategory(cat_name)
            except ValueError:
                category = None
            ve_value = (
                normalize_value(ve["value"], category)
                if category
                else ve["value"].strip().casefold()
            )
            matched_history_id: str | None = None
            target = ve_value
            if element_results is not None and category is not None:
                scored = scored_by_key.get((category, ve_value))
                target = (
                    normalize_value(scored.matched_trend, category)
                    if scored is not None and scored.matched and scored.matched_trend
                    else None
                )
            if target is not None:
                for trend in trends_by_category.get(cat_id, []):
                    trend_value = (
                        normalize_value(trend["value"], category)
                        if category
                        else trend["value"].strip().casefold()
                    )
                    if target == trend_value or (
                        category == ElementCategory.AUDIO and audio_matches(target, trend["value"])
                    ):
                        matched_history_id = str(trend["history_id"])
                        break
            match_rows.append(
                {
                    "match_id": str(uuid.uuid4()),
                    "evaluation_id": evaluation_id,
                    "element_id": ve["element_id"],
                    "matched_history_id": matched_history_id,
                }
            )

        if match_rows:
            await self._request(
                "POST",
                "/match_result",
                json=match_rows,
                headers={"Prefer": "return=minimal"},
            )
        return len(match_rows)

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
            try:
                body = response.json()
                detail = body.get("message") or body.get("details") or ""
            except ValueError:
                detail = response.text[:300]
            raise SupabaseError(
                f"Supabase request failed with HTTP {response.status_code}: {detail}".rstrip(": ")
            ) from exc
        return response
