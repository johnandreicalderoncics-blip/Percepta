from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Mapping

from dotenv import load_dotenv


class SettingsError(ValueError):
    pass


def _positive_int(name: str, value: str | None, default: int) -> int:
    if value is None:
        return default
    try:
        parsed = int(value)
    except ValueError as exc:
        raise SettingsError(f"{name} must be an integer") from exc
    if parsed <= 0:
        raise SettingsError(f"{name} must be greater than zero")
    return parsed


def _flag(name: str, value: str | None, default: bool) -> bool:
    if value is None:
        return default
    normalized = value.strip().casefold()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    raise SettingsError(f"{name} must be a boolean")


@dataclass(frozen=True)
class Settings:
    apify_api_token: str | None
    apify_tiktok_actor_id: str | None
    apify_instagram_actor_id: str | None
    apify_tiktok_input: dict[str, object]


    apify_instagram_urls: tuple[str, ...]
    apify_instagram_results_limit: int
    supabase_url: str | None
    supabase_service_role_key: str | None
    percepta_api_key: str | None
    xai_api_key: str | None
    xai_base_url: str
    xai_model: str
    recommendation_model: str
    daily_sample_size: int
    lookback_days: int
    min_trend_occurrences: int
    trends_per_category: int
    daily_min_occurrences: int = 2
    stability_window_days: int = 3
    stability_min_days: int = 2
    apify_wait_timeout_seconds: int = 1500
    include_non_growing_trends: bool = True

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None) -> Settings:
        if environ is None:
            load_dotenv()
            env = os.environ
        else:
            env = environ

        def actor_input(name: str) -> dict[str, object]:
            raw = env.get(name)
            if not raw:
                return {}
            try:
                value = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise SettingsError(f"{name} must contain a JSON object") from exc
            if not isinstance(value, dict):
                raise SettingsError(f"{name} must contain a JSON object")
            return value

        def instagram_urls(name: str) -> tuple[str, ...]:
            raw = env.get(name)
            if not raw:
                return ()
            try:
                value = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise SettingsError(f"{name} must contain a JSON array of URLs") from exc
            if not isinstance(value, list) or not all(isinstance(u, str) for u in value):
                raise SettingsError(f"{name} must contain a JSON array of URL strings")
            return tuple(value)

        daily_sample_size = _positive_int(
            "DAILY_SAMPLE_SIZE", env.get("DAILY_SAMPLE_SIZE"), 100
        )
        lookback_days = _positive_int(
            "LOOKBACK_DAYS", env.get("LOOKBACK_DAYS"), 7
        )
        trends_per_category = _positive_int(
            "TRENDS_PER_CATEGORY", env.get("TRENDS_PER_CATEGORY"), 10
        )
        percepta_api_key = env.get("PERCEPTA_API_KEY") or None
        if percepta_api_key is not None and len(percepta_api_key) < 32:
            raise SettingsError("PERCEPTA_API_KEY must contain at least 32 characters")
        if daily_sample_size > 100:
            raise SettingsError("DAILY_SAMPLE_SIZE cannot exceed 100")
        if lookback_days != 7:
            raise SettingsError("LOOKBACK_DAYS must be 7")
        if trends_per_category > 10:
            raise SettingsError("TRENDS_PER_CATEGORY cannot exceed 10")

        return cls(
            apify_api_token=env.get("APIFY_API_TOKEN") or None,
            apify_tiktok_actor_id=env.get(
                "APIFY_TIKTOK_ACTOR_ID", "kaitoeasyapi/tiktok-search-scraper"
            ) or None,
            apify_instagram_actor_id=env.get(
                "APIFY_INSTAGRAM_ACTOR_ID", "apify/instagram-scraper"
            ) or None,
            apify_tiktok_input=actor_input("APIFY_TIKTOK_INPUT_JSON"),
            apify_instagram_urls=instagram_urls("APIFY_INSTAGRAM_URLS_JSON"),
            apify_instagram_results_limit=_positive_int(
                "APIFY_INSTAGRAM_RESULTS_LIMIT",
                env.get("APIFY_INSTAGRAM_RESULTS_LIMIT"),
                40,
            ),
            supabase_url=(env.get("SUPABASE_URL") or "").rstrip("/") or None,
            supabase_service_role_key=env.get("SUPABASE_SERVICE_ROLE_KEY") or None,
            percepta_api_key=percepta_api_key,
            xai_api_key=env.get("XAI_API_KEY") or None,
            xai_base_url=env.get("XAI_BASE_URL", "https://api.x.ai/v1").rstrip("/"),
            xai_model=env.get("XAI_MODEL", "grok-3-mini"),
            recommendation_model=env.get("RECOMMENDATION_MODEL", "grok-3-mini"),
            daily_sample_size=daily_sample_size,
            lookback_days=lookback_days,
            min_trend_occurrences=_positive_int(
                "MIN_TREND_OCCURRENCES",
                env.get("MIN_TREND_OCCURRENCES"),
                5,
            ),
            trends_per_category=trends_per_category,
            daily_min_occurrences=_positive_int(
                "DAILY_MIN_OCCURRENCES", env.get("DAILY_MIN_OCCURRENCES"), 2
            ),
            stability_window_days=_positive_int(
                "STABILITY_WINDOW_DAYS", env.get("STABILITY_WINDOW_DAYS"), 3
            ),
            stability_min_days=_positive_int(
                "STABILITY_MIN_DAYS", env.get("STABILITY_MIN_DAYS"), 2
            ),
            apify_wait_timeout_seconds=_positive_int(
                "APIFY_WAIT_TIMEOUT_SECONDS", env.get("APIFY_WAIT_TIMEOUT_SECONDS") or None, 1500
            ),
            include_non_growing_trends=_flag(
                "INCLUDE_NON_GROWING_TRENDS",
                env.get("INCLUDE_NON_GROWING_TRENDS") or None,
                True,
            ),
        )

    def require_apify(self, platform: str) -> tuple[str, str, dict[str, object] | tuple[str, ...]]:
        actor_id = {
            "tiktok": self.apify_tiktok_actor_id,
            "instagram_reels": self.apify_instagram_actor_id,
        }.get(platform)
        if not self.apify_api_token:
            raise SettingsError("APIFY_API_TOKEN is required for collection")
        if not actor_id:
            raise SettingsError(f"An Apify actor ID is required for {platform}")
        if platform == "tiktok":
            actor_input = self.apify_tiktok_input
            if not actor_input:
                raise SettingsError(
                    "Configure actor discovery seeds and limits in APIFY_TIKTOK_INPUT_JSON"
                )
            return self.apify_api_token, actor_id, actor_input
        else:

            if not self.apify_instagram_urls:
                raise SettingsError(
                    "Configure Instagram explore URLs in APIFY_INSTAGRAM_URLS_JSON"
                )
            return self.apify_api_token, actor_id, self.apify_instagram_urls

    def require_supabase(self) -> tuple[str, str]:
        if not self.supabase_url or not self.supabase_service_role_key:
            raise SettingsError(
                "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required"
            )
        return self.supabase_url, self.supabase_service_role_key

    def require_xai(self) -> str:
        if not self.xai_api_key:
            raise SettingsError("XAI_API_KEY is required for Grok analysis")
        return self.xai_api_key

    def require_recommendation_llm(self) -> tuple[str, str]:
        if not self.xai_api_key:
            raise SettingsError("XAI_API_KEY is required for recommendations")
        return self.xai_base_url, self.recommendation_model
