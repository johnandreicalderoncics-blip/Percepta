from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Mapping

from dotenv import load_dotenv


class SettingsError(ValueError):
    """Raised when environment configuration is invalid or incomplete."""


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


@dataclass(frozen=True)
class Settings:
    apify_api_token: str | None
    apify_tiktok_actor_id: str | None
    apify_instagram_actor_id: str | None
    apify_tiktok_input: dict[str, object]
    apify_instagram_input: dict[str, object]
    firecrawl_api_key: str | None
    firecrawl_tiktok_query: str | None
    firecrawl_instagram_query: str | None
    supabase_url: str | None
    supabase_service_role_key: str | None
    percepta_api_key: str | None
    xai_api_key: str | None
    xai_base_url: str
    xai_model: str
    daily_sample_size: int
    lookback_days: int
    min_trend_occurrences: int
    trends_per_category: int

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
                "APIFY_TIKTOK_ACTOR_ID", "clockworks/tiktok-scraper"
            )
            or None,
            apify_instagram_actor_id=env.get(
                "APIFY_INSTAGRAM_ACTOR_ID", "apify/instagram-scraper"
            )
            or None,
            apify_tiktok_input=actor_input("APIFY_TIKTOK_INPUT_JSON"),
            apify_instagram_input=actor_input("APIFY_INSTAGRAM_INPUT_JSON"),
            firecrawl_api_key=env.get("FIRECRAWL_API_KEY") or None,
            firecrawl_tiktok_query=env.get("FIRECRAWL_TIKTOK_QUERY") or None,
            firecrawl_instagram_query=env.get("FIRECRAWL_INSTAGRAM_QUERY") or None,
            supabase_url=(env.get("SUPABASE_URL") or "").rstrip("/") or None,
            supabase_service_role_key=env.get("SUPABASE_SERVICE_ROLE_KEY") or None,
            percepta_api_key=percepta_api_key,
            xai_api_key=env.get("XAI_API_KEY") or None,
            xai_base_url=env.get("XAI_BASE_URL", "https://api.x.ai/v1").rstrip("/"),
            xai_model=env.get("XAI_MODEL", "grok-3-mini"),
            daily_sample_size=daily_sample_size,
            lookback_days=lookback_days,
            min_trend_occurrences=_positive_int(
                "MIN_TREND_OCCURRENCES",
                env.get("MIN_TREND_OCCURRENCES"),
                1,
            ),
            trends_per_category=trends_per_category,
        )

    def require_apify(self, platform: str) -> tuple[str, str, dict[str, object]]:
        actor_id = {
            "tiktok": self.apify_tiktok_actor_id,
            "instagram_reels": self.apify_instagram_actor_id,
        }.get(platform)
        if not self.apify_api_token:
            raise SettingsError("APIFY_API_TOKEN is required for collection")
        if not actor_id:
            raise SettingsError(f"An Apify actor ID is required for {platform}")
        actor_input = (
            self.apify_tiktok_input
            if platform == "tiktok"
            else self.apify_instagram_input
        )
        if not actor_input:
            raise SettingsError(
                f"Configure actor discovery seeds and limits in "
                f"APIFY_{'TIKTOK' if platform == 'tiktok' else 'INSTAGRAM'}_INPUT_JSON"
            )
        return self.apify_api_token, actor_id, actor_input

    def require_supabase(self) -> tuple[str, str]:
        if not self.supabase_url or not self.supabase_service_role_key:
            raise SettingsError(
                "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required"
            )
        return self.supabase_url, self.supabase_service_role_key

    def require_firecrawl(self, platform: str) -> tuple[str, str]:
        if not self.firecrawl_api_key:
            raise SettingsError("FIRECRAWL_API_KEY is required for fallback collection")
        query = {
            "tiktok": self.firecrawl_tiktok_query,
            "instagram_reels": self.firecrawl_instagram_query,
        }.get(platform)
        if not query:
            raise SettingsError(
                f"FIRECRAWL_{'TIKTOK' if platform == 'tiktok' else 'INSTAGRAM'}_QUERY "
                "is required for fallback collection"
            )
        return self.firecrawl_api_key, query

    def require_xai(self) -> str:
        if not self.xai_api_key:
            raise SettingsError("XAI_API_KEY is required for Grok analysis")
        return self.xai_api_key
