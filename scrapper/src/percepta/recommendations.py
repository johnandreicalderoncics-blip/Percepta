from __future__ import annotations

import json
import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import httpx

from percepta.config import Settings, SettingsError
from percepta.engine import PlatformFitScore
from percepta.models import Platform, normalize_value
from percepta.supabase import SupabaseError, SupabaseRepository

logger = logging.getLogger("percepta.recommendations")


class RecommendationError(RuntimeError):
    """Raised when recommendation generation fails."""


@dataclass(frozen=True)
class RecommendationResult:
    evaluation_id: str
    recommendation_id: str
    suggested_title: str
    suggested_caption: str
    feedback_text: str
    items: list[RecommendationItem]


@dataclass(frozen=True)
class RecommendationItem:
    item_id: str
    history_id: str
    replaces_element_id: str | None


async def generate_recommendations(
    video_id: str,
    platform: Platform,
    fit_score: PlatformFitScore,
    video_metadata: dict[str, Any],
    *,
    settings: Settings,
    http_client: httpx.AsyncClient | None = None,
) -> RecommendationResult:
    """Generate AI-powered recommendations for a video based on its fit score and trends."""
    try:
        base_url, model = settings.require_recommendation_llm()
        api_key = settings.xai_api_key
    except SettingsError:
        # No LLM configured - generate rule-based recommendations
        return _generate_fallback_recommendations(video_id, platform, fit_score, video_metadata)

    active_trends = await _fetch_active_trends(platform, settings, http_client)

    prompt = _build_prompt(
        video_id=video_id,
        platform=platform,
        fit_score=fit_score,
        video_metadata=video_metadata,
        active_trends=active_trends,
    )

    try:
        response = await _call_llm(
            base_url=base_url,
            api_key=api_key,
            model=model,
            prompt=prompt,
            http_client=http_client,
        )
    except RecommendationError:
        # LLM call failed - fall back to rule-based recommendations
        logger.warning("LLM recommendation failed for video %s, using fallback", video_id)
        return _generate_fallback_recommendations(video_id, platform, fit_score, video_metadata)

    return _parse_response(response, video_id, platform)


async def _fetch_active_trends(
    platform: Platform,
    settings: Settings,
    http_client: httpx.AsyncClient | None,
) -> dict[str, list[str]]:
    """Fetch active trends grouped by category."""
    repo = SupabaseRepository(settings, http_client=http_client)
    try:
        trends = await repo.active_trends(platform)
        result: dict[str, list[str]] = {"audio": [], "hashtag": [], "keyword": []}
        for trend in trends:
            cat = trend.category.value
            if cat in result:
                result[cat].append(trend.value)
        return result
    finally:
        await repo.aclose()


def _build_prompt(
    video_id: str,
    platform: Platform,
    fit_score: PlatformFitScore,
    video_metadata: dict[str, Any],
    active_trends: dict[str, list[str]],
) -> str:
    """Build the LLM prompt for recommendation generation."""
    category_breakdown = "\n".join(
        f"- {cs.category.value}: {cs.matched_elements}/{cs.total_elements} matched ({cs.score:.1f}%)"
        for cs in fit_score.category_scores
    )

    trends_text = "\n".join(
        f"{cat}: {', '.join(values[:10]) if values else 'none'}"
        for cat, values in active_trends.items()
    )

    metadata_text = "\n".join(
        f"- {k}: {v}" for k, v in video_metadata.items() if v
    )

    return f"""You are a short-form video strategy expert for {platform.value.title()}. Analyze this video's performance and provide actionable recommendations.

VIDEO METADATA:
{metadata_text}

PLATFORM FIT SCORE: {fit_score.score:.1f}% ({fit_score.matched_elements}/{fit_score.total_elements} elements matched)
{category_breakdown}

CURRENT ACTIVE TRENDS ({platform.value.title()}):
{trends_text}

TASK: Provide specific, actionable recommendations to improve this video's trend alignment. Focus on:
1. Which metadata elements to add/change (hashtags, keywords, audio)
2. Content angle adjustments
3. Trend participation opportunities

Respond with ONLY valid JSON in this exact format:
{{
  "suggested_title": "Catchy title under 100 chars",
  "suggested_caption": "Optimized caption with strategic hashtags, under 2200 chars",
  "feedback_text": "2-3 sentence explanation of what works and what to improve",
  "items": [
    {{"action": "add_hashtag", "value": "#trendingtag", "reason": "Matches active trend 'trendingtag' (rank #3)"}},
    {{"action": "replace_keyword", "old": "oldkeyword", "new": "trendingkeyword", "reason": "Aligns with rising keyword trend"}},
    {{"action": "change_audio", "value": "trending audio name", "reason": "Top audio trend with 15% relative frequency"}}
  ]
}}

Actions must be one of: add_hashtag, replace_hashtag, add_keyword, replace_keyword, change_audio.
Max 5 items. Be specific and reference actual trends from the list above."""  # noqa: E501


async def _call_llm(
    base_url: str,
    api_key: str,
    model: str,
    prompt: str,
    http_client: httpx.AsyncClient | None,
) -> dict[str, Any]:
    """Call the LLM API."""
    owns_client = http_client is None
    client = http_client or httpx.AsyncClient(timeout=60.0)
    try:
        response = await client.post(
            f"{base_url}/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "messages": [
                    {
                        "role": "system",
                        "content": "You are a short-form video strategy expert. Respond only with valid JSON.",
                    },
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.3,
                "max_tokens": 1500,
            },
        )
        response.raise_for_status()
        data = response.json()
        content = data["choices"][0]["message"]["content"]
        # Extract JSON from response (handle potential markdown code blocks)
        content = content.strip()
        if content.startswith("```json"):
            content = content[7:]
        if content.startswith("```"):
            content = content[3:]
        if content.endswith("```"):
            content = content[:-3]
        return json.loads(content.strip())
    except (httpx.HTTPError, KeyError, json.JSONDecodeError) as exc:
        raise RecommendationError(f"LLM call failed: {exc}") from exc
    finally:
        if owns_client:
            await client.aclose()


def _parse_response(
    response: dict[str, Any],
    video_id: str,
    platform: Platform,
) -> RecommendationResult:
    """Parse and validate LLM response."""
    required_keys = {"suggested_title", "suggested_caption", "feedback_text", "items"}
    if not all(k in response for k in required_keys):
        raise RecommendationError(f"LLM response missing required keys: {required_keys - response.keys()}")

    items = []
    for item in response["items"][:5]:
        if not all(k in item for k in ("action", "value", "reason")):
            continue
        item_id = str(uuid.uuid4())
        # For now, we don't link to specific history_id or replaces_element_id
        # These would require more complex matching logic
        history_id = str(uuid.uuid4())  # placeholder
        replaces_element_id = None
        items.append(RecommendationItem(
            item_id=item_id,
            history_id=history_id,
            replaces_element_id=replaces_element_id,
        ))

    evaluation_id = str(uuid.uuid4())
    recommendation_id = str(uuid.uuid4())

    return RecommendationResult(
        evaluation_id=evaluation_id,
        recommendation_id=recommendation_id,
        suggested_title=response["suggested_title"][:100],
        suggested_caption=response["suggested_caption"][:2200],
        feedback_text=response["feedback_text"][:500],
        items=items,
    )


async def save_recommendation(
    result: RecommendationResult,
    video_id: str,
    platform: Platform,
    fit_score: PlatformFitScore,
    *,
    settings: Settings,
    http_client: httpx.AsyncClient | None = None,
    trend_run_id: str | None = None,
) -> None:
    """Save recommendation to Supabase."""
    repo = SupabaseRepository(settings, http_client=http_client)
    try:
        if trend_run_id is None:
            trend_run_id = await repo.latest_successful_run_id(platform)

        headers = {
            "apikey": settings.supabase_service_role_key,
            "Authorization": f"Bearer {settings.supabase_service_role_key}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        }

        # 1. Insert evaluation (linked to video and trend run)
        eval_data = {
            "evaluation_id": result.evaluation_id,
            "video_id": video_id,
            "trend_run_id": trend_run_id,
            "computed_at": datetime.now(UTC).isoformat(),
            "llm_model": settings.recommendation_model,
            "llm_temperature": 0.3,
            "prompt_version": "1.0",
        }
        r = await repo._client.post("/evaluation", headers=headers, json=eval_data)
        r.raise_for_status()

        # 1b. Save match results (links video elements to trend history)
        await repo.save_match_results(
            result.evaluation_id, video_id, platform
        )

        # 2. Insert recommendation
        rec_data = {
            "recommendation_id": result.recommendation_id,
            "evaluation_id": result.evaluation_id,
            "suggested_title": result.suggested_title,
            "suggested_caption": result.suggested_caption,
            "feedback_text": result.feedback_text,
        }
        r = await repo._client.post("/recommendation", headers=headers, json=rec_data)
        r.raise_for_status()

        # 3. Insert recommendation items using real matched history_ids
        if result.items:
            # Fetch matched history_ids from match_result for this evaluation
            mr_response = await repo._client.get(
                "/match_result",
                params={
                    "evaluation_id": f"eq.{result.evaluation_id}",
                    "matched_history_id": "not.is.null",
                    "select": "match_id,element_id,matched_history_id",
                },
                headers={"apikey": settings.supabase_service_role_key,
                         "Authorization": f"Bearer {settings.supabase_service_role_key}"},
            )
            matched_rows = mr_response.json() if mr_response.status_code == 200 else []
            matched_history_ids = [
                row["matched_history_id"]
                for row in matched_rows
                if row.get("matched_history_id")
            ]

            items_data = []
            for idx, item in enumerate(result.items[:len(matched_history_ids)]):
                items_data.append({
                    "item_id": item.item_id,
                    "recommendation_id": result.recommendation_id,
                    "history_id": matched_history_ids[idx],
                    "replaces_element_id": item.replaces_element_id,
                })

            if items_data:
                try:
                    r = await repo._client.post(
                        "/recommendation_item",
                        headers=headers,
                        json=items_data,
                    )
                    r.raise_for_status()
                except httpx.HTTPError as exc:
                    logger.warning(
                        "Recommendation items could not be saved for video %s: %s",
                        video_id,
                        exc,
                    )

        logger.info(
            "Saved recommendation for video %s (eval=%s, rec=%s)",
            video_id,
            result.evaluation_id[:8],
            result.recommendation_id[:8],
        )
    except httpx.HTTPError as exc:
        raise RecommendationError(f"Failed to save recommendation: {exc}") from exc
    finally:
        await repo.aclose()




def _generate_fallback_recommendations(
    video_id: str,
    platform: Platform,
    fit_score: PlatformFitScore,
    video_metadata: dict[str, Any],
) -> RecommendationResult:
    """Generate rule-based recommendations when LLM is unavailable."""
    import uuid

    items = []
    item_id = 1

    # Check each category for improvement opportunities
    for cs in fit_score.category_scores:
        if cs.matched_elements < cs.total_elements:
            missing = cs.total_elements - cs.matched_elements
            if cs.category.value == "hashtag":
                items.append(RecommendationItem(
                    item_id=str(uuid.uuid4()),
                    history_id=str(uuid.uuid4()),
                    replaces_element_id=None,
                ))
            elif cs.category.value == "keyword":
                items.append(RecommendationItem(
                    item_id=str(uuid.uuid4()),
                    history_id=str(uuid.uuid4()),
                    replaces_element_id=None,
                ))
            elif cs.category.value == "audio" and cs.total_elements > 0:
                items.append(RecommendationItem(
                    item_id=str(uuid.uuid4()),
                    history_id=str(uuid.uuid4()),
                    replaces_element_id=None,
                ))

    # Build basic suggestions
    suggested_title = video_metadata.get("caption", "Untitled Video")[:100]
    suggested_caption = video_metadata.get("caption", "")
    if video_metadata.get("hashtags"):
        suggested_caption += " " + " ".join(f"#{h}" for h in video_metadata["hashtags"][:5])
    if video_metadata.get("keywords"):
        suggested_caption += " " + " ".join(video_metadata["keywords"][:5])

    feedback_parts = [f"Platform Fit Score: {fit_score.score:.1f}%"]
    for cs in fit_score.category_scores:
        feedback_parts.append(f"{cs.category.value.title()}: {cs.matched_elements}/{cs.total_elements} matched")
    feedback_text = ". ".join(feedback_parts) + ". Add more relevant hashtags and keywords to improve trend alignment."

    return RecommendationResult(
        evaluation_id=str(uuid.uuid4()),
        recommendation_id=str(uuid.uuid4()),
        suggested_title=suggested_title or "Optimized Video Title",
        suggested_caption=suggested_caption[:2200],
        feedback_text=feedback_text[:500],
        items=items[:5],
    )