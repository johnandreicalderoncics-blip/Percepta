from __future__ import annotations

import json
import os
import logging
import re
import uuid
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime
from typing import Any

import httpx

from percepta.config import Settings, SettingsError
from percepta.engine import PlatformFitScore
from percepta.models import ElementCategory, Platform, normalize_value
from percepta.supabase import SupabaseError, SupabaseRepository

logger = logging.getLogger("percepta.recommendations")


class RecommendationError(RuntimeError):
    pass


@dataclass(frozen=True)
class RecommendationItem:
    item_id: str
    history_id: str
    replaces_element_id: str | None
    category: str = ""
    value: str = ""
    replaces: str | None = None
    reason: str = ""


@dataclass(frozen=True)
class RecommendationResult:
    evaluation_id: str
    recommendation_id: str
    suggested_title: str
    suggested_caption: str
    feedback_text: str
    items: list[RecommendationItem]


@dataclass(frozen=True)
class TrendCandidate:
    history_id: str
    category: str
    value: str
    tgr: float | None
    rank: int | None
    # A pooled candidate carried over from an earlier run: its TGR was measured
    # on `last_seen_on`, not today, so it must not be described in the present
    # tense. `rank` is the pool rank.
    last_seen_on: date | None = None
    is_carried_over: bool = False


CANDIDATES_PER_CATEGORY = 5
def max_per_category() -> int:
    try:
        return max(1, int(os.environ.get("MAX_SUGGESTIONS_PER_CATEGORY") or 3))
    except ValueError:
        return 3


def cap_items(candidates: list["TrendCandidate"]) -> list["TrendCandidate"]:
    limit = max_per_category()
    counts: dict[str, int] = {}
    kept: list[TrendCandidate] = []
    for c in candidates:
        if counts.get(c.category, 0) >= limit:
            continue
        counts[c.category] = counts.get(c.category, 0) + 1
        kept.append(c)
    return kept
_HASHTAG_RE = re.compile(r"(?<![\w&])#[\w\u00C0-\u024F]+")


def select_candidates(
    trends: list[TrendCandidate],
    video_metadata: dict[str, Any],
) -> list[TrendCandidate]:
    used = {
        "hashtag": {normalize_value(v, ElementCategory.HASHTAG) for v in video_metadata.get("hashtags") or []},
        "keyword": {normalize_value(v) for v in video_metadata.get("keywords") or []},
        "audio": {normalize_value(video_metadata.get("audio_title") or "")},
    }
    picked: list[TrendCandidate] = []
    for category in ("hashtag", "keyword", "audio"):
        pool = [
            t for t in trends
            if t.category == category
            and normalize_value(t.value, ElementCategory(category)) not in used[category]
        ]
        pool.sort(key=lambda t: t.rank or 10**6)
        picked.extend(pool[:CANDIDATES_PER_CATEGORY])
    return picked


def strip_hashtags(text: str) -> str:
    return re.sub(r"\s{2,}", " ", _HASHTAG_RE.sub("", text or "")).strip()


async def generate_recommendations(
    video_id: str,
    platform: Platform,
    fit_score: PlatformFitScore,
    video_metadata: dict[str, Any],
    *,
    settings: Settings,
    http_client: httpx.AsyncClient | None = None,
    trends: list[TrendCandidate] | None = None,
) -> RecommendationResult:
    if trends is None:
        trends = await _fetch_trend_candidates(platform, settings, http_client)
    candidates = select_candidates(trends, video_metadata)

    try:
        base_url, model = settings.require_recommendation_llm()
    except SettingsError:
        return assign_replacements(
            _generate_fallback_recommendations(video_id, platform, fit_score, video_metadata, candidates),
            fit_score,
        )

    prompt = _build_prompt(platform, fit_score, video_metadata, candidates)
    try:
        response = await _call_llm(
            base_url=base_url,
            api_key=settings.xai_api_key,
            model=model,
            prompt=prompt,
            http_client=http_client,
        )
        return assign_replacements(_parse_response(response, candidates), fit_score)
    except RecommendationError as exc:
        logger.warning("Grok recommendation failed for video %s, using fallback: %s", video_id, exc)
        return assign_replacements(
            _generate_fallback_recommendations(video_id, platform, fit_score, video_metadata, candidates),
            fit_score,
        )


async def _fetch_trend_candidates(
    platform: Platform,
    settings: Settings,
    http_client: httpx.AsyncClient | None,
) -> list[TrendCandidate]:
    repo = SupabaseRepository(settings, http_client=http_client)
    try:
        return await repo.active_trend_candidates(platform)
    finally:
        await repo.aclose()


def _build_prompt(
    platform: Platform,
    fit_score: PlatformFitScore,
    video_metadata: dict[str, Any],
    candidates: list[TrendCandidate],
) -> str:
    platform_name = "TikTok" if platform == Platform.TIKTOK else "Instagram Reels"
    breakdown = "\n".join(
        f"- {cs.category.value}: {cs.matched_elements}/{cs.total_elements} matched"
        for cs in fit_score.category_scores
    )
    metadata = "\n".join(f"- {k}: {v}" for k, v in video_metadata.items() if v)
    listing = "\n".join(
        f'- id={i} [{c.category}] "{c.value}" (TGR: {"new" if c.tgr is None else f"{c.tgr:.1f}%"}'
        f'{f", last measured {c.last_seen_on.isoformat()}" if c.is_carried_over and c.last_seen_on else ""})'
        for i, c in enumerate(candidates)
    ) or "- (no candidate trends available)"
    return f"""Platform: {platform_name}

VIDEO (creator metadata plus text extracted from the video):
{metadata}

PLATFORM FIT SCORE: {fit_score.score:.1f}% ({fit_score.matched_elements}/{fit_score.total_elements} elements match an active trend)
{breakdown}

CANDIDATE ACTIVE TRENDS (already verified, ordered by growth rate within each category):
{listing}

Tasks:
1. Judge which candidates are relevant to this video's content. Only list ids from above.
2. Write a suggested title (under 100 characters) and caption (under 2200 characters) for {platform_name}. Do not put hashtags in the title or caption.
3. Write 2-3 sentences of feedback on what aligns with current trends and what to change.

Reply with JSON only:
{{"relevant_ids": [0, 3], "suggested_title": "...", "suggested_caption": "...", "feedback_text": "..."}}"""


async def _call_llm(
    base_url: str,
    api_key: str | None,
    model: str,
    prompt: str,
    http_client: httpx.AsyncClient | None,
) -> dict[str, Any]:
    owns_client = http_client is None
    client = http_client or httpx.AsyncClient(timeout=60.0)
    try:
        response = await client.post(
            f"{base_url}/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": "You help Filipino short-form video creators. Respond only with valid JSON."},
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.3,
                "max_tokens": 1200,
            },
        )
        response.raise_for_status()
        return parse_json_content(response.json()["choices"][0]["message"]["content"])
    except (httpx.HTTPError, KeyError, IndexError, json.JSONDecodeError, TypeError) as exc:
        raise RecommendationError(f"LLM call failed: {exc}") from exc
    finally:
        if owns_client:
            await client.aclose()


def parse_json_content(content: str) -> dict[str, Any]:
    content = content.strip()
    if content.startswith("```"):
        content = content.split("\n", 1)[1] if "\n" in content else content[3:]
        content = content.rsplit("```", 1)[0]
    data = json.loads(content.strip())
    if not isinstance(data, dict):
        raise json.JSONDecodeError("expected an object", content, 0)
    return data


def _parse_response(response: dict[str, Any], candidates: list[TrendCandidate]) -> RecommendationResult:
    for key in ("suggested_title", "suggested_caption", "feedback_text"):
        if not isinstance(response.get(key), str):
            raise RecommendationError(f"LLM response missing {key}")
    ids = response.get("relevant_ids") or []
    chosen: list[TrendCandidate] = []
    for raw in ids if isinstance(ids, list) else []:

        if isinstance(raw, int) and 0 <= raw < len(candidates) and candidates[raw] not in chosen:
            chosen.append(candidates[raw])
    return RecommendationResult(
        evaluation_id=str(uuid.uuid4()),
        recommendation_id=str(uuid.uuid4()),
        suggested_title=strip_hashtags(response["suggested_title"])[:100],
        suggested_caption=strip_hashtags(response["suggested_caption"])[:2200],
        feedback_text=response["feedback_text"].strip()[:1000],
        items=[_item(c) for c in cap_items(chosen)],
    )


def trend_reason(candidate: TrendCandidate) -> str:
    # A carried-over candidate's TGR comes from the run where it last ranked,
    # so the reason says when it was measured instead of implying "today".
    asof = (
        f" as of {candidate.last_seen_on.isoformat()}"
        if candidate.is_carried_over and candidate.last_seen_on
        else ""
    )
    if candidate.tgr is None:
        return f"New{asof}" if asof else "New"
    if candidate.tgr > 0:
        return f"rising, TGR {candidate.tgr:+.0f}%{asof}"
    if candidate.tgr < 0:
        return f"declining, TGR {candidate.tgr:+.0f}%{asof}"
    return f"steady, TGR +0%{asof}"


def _item(candidate: TrendCandidate) -> RecommendationItem:
    return RecommendationItem(
        item_id=str(uuid.uuid4()),
        history_id=candidate.history_id,
        replaces_element_id=None,
        category=candidate.category,
        value=candidate.value,
        reason=trend_reason(candidate),
    )


def assign_replacements(result: RecommendationResult, fit_score: PlatformFitScore) -> RecommendationResult:
    off_trend: dict[str, list[str]] = {}
    for element in getattr(fit_score, "element_results", ()) or ():
        if not element.matched:
            off_trend.setdefault(element.category.value, []).append(element.value)
    used: dict[str, int] = {}
    items = []
    for item in result.items:
        pool = off_trend.get(item.category, [])
        index = used.get(item.category, 0)
        replaces = pool[index] if index < len(pool) else None
        used[item.category] = index + 1
        items.append(replace(item, replaces=replaces))
    return replace(result, items=items)


async def _creator_element_ids(repo: SupabaseRepository, video_id: str) -> dict[tuple[str, str], str]:
    try:
        elements = (await repo._request(
            "GET", "/video_element",
            params={"video_id": f"eq.{video_id}", "select": "element_id,value,category_id"},
        )).json()
        categories = (await repo._request(
            "GET", "/metadata_category", params={"select": "category_id,name"},
        )).json()
    except SupabaseError:
        return {}
    names = {c["category_id"]: str(c["name"]).lower() for c in categories}
    mapping: dict[tuple[str, str], str] = {}
    for e in elements:
        name = names.get(e["category_id"])
        try:
            category = ElementCategory(name)
        except ValueError:
            continue
        mapping[(name, normalize_value(str(e["value"]), category))] = str(e["element_id"])
    return mapping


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
    repo = SupabaseRepository(settings, http_client=http_client)
    try:
        if trend_run_id is None:
            trend_run_id = await repo.latest_successful_run_id(platform)
        if trend_run_id is None:
            raise RecommendationError(
                f"No successful trend collection run found for {platform.value}"
            )

        headers = {
            "apikey": settings.supabase_service_role_key,
            "Authorization": f"Bearer {settings.supabase_service_role_key}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        }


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


        await repo.save_match_results(
            result.evaluation_id, video_id, platform, fit_score.element_results
        )


        rec_data = {
            "recommendation_id": result.recommendation_id,
            "evaluation_id": result.evaluation_id,
            "suggested_title": result.suggested_title,
            "suggested_caption": result.suggested_caption,
            "feedback_text": result.feedback_text,
        }
        r = await repo._client.post("/recommendation", headers=headers, json=rec_data)
        r.raise_for_status()


        if result.items:
            element_ids = await _creator_element_ids(repo, video_id)
            seen: set[str] = set()
            items_data = []
            for item in result.items:
                if not item.history_id or item.history_id in seen:
                    continue
                seen.add(item.history_id)
                replaces_id = item.replaces_element_id
                if replaces_id is None and item.replaces:
                    replaces_id = element_ids.get(
                        (item.category, normalize_value(item.replaces, ElementCategory(item.category)))
                    )
                items_data.append({
                    "item_id": item.item_id,
                    "recommendation_id": result.recommendation_id,
                    "history_id": item.history_id,
                    "replaces_element_id": replaces_id,
                })
            if items_data:
                r = await repo._client.post("/recommendation_item", headers=headers, json=items_data)
                r.raise_for_status()

        logger.info(
            "Saved recommendation for video %s (eval=%s, rec=%s)",
            video_id,
            result.evaluation_id[:8],
            result.recommendation_id[:8],
        )
    except httpx.HTTPStatusError as exc:
        table = exc.request.url.path.rsplit("/", 1)[-1]
        try:
            detail = exc.response.json()
            reason = detail.get("message") or detail
            hint = detail.get("details") or detail.get("hint") or ""
        except ValueError:
            reason, hint = exc.response.text[:300], ""
        raise RecommendationError(
            f"Supabase rejected the {table} row ({exc.response.status_code}): {reason} {hint}".strip()
        ) from exc
    except httpx.HTTPError as exc:
        raise RecommendationError(f"Failed to save recommendation: {exc}") from exc
    finally:
        await repo.aclose()


def _generate_fallback_recommendations(
    video_id: str,
    platform: Platform,
    fit_score: PlatformFitScore,
    video_metadata: dict[str, Any],
    candidates: list[TrendCandidate],
) -> RecommendationResult:
    top: list[TrendCandidate] = []
    for category in ("hashtag", "keyword", "audio"):
        top.extend([c for c in candidates if c.category == category][:2])
    caption = strip_hashtags(str(video_metadata.get("caption") or ""))
    parts = [f"Platform Fit Score is {fit_score.score:.1f}%"]
    parts += [
        f"{cs.category.value}: {cs.matched_elements} of {cs.total_elements} match an active trend"
        for cs in fit_score.category_scores
    ]
    feedback = "; ".join(parts) + ". Suggestions are the fastest-growing active trends you are not using yet (AI wording unavailable)."
    return RecommendationResult(
        evaluation_id=str(uuid.uuid4()),
        recommendation_id=str(uuid.uuid4()),
        suggested_title=(caption.split(".")[0] or "Untitled video")[:100],
        suggested_caption=caption[:2200],
        feedback_text=feedback[:1000],
        items=[_item(c) for c in cap_items(top)],
    )
