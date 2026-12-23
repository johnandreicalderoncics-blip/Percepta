import json
from dataclasses import replace
from datetime import date

import httpx
import pytest

from percepta import extract as extraction
from percepta.api import create_app
from percepta.config import Settings
from percepta.engine import CategoryFitScore, PlatformFitScore
from percepta.models import ElementCategory, Platform
from percepta.recommendations import (
    TrendCandidate,
    _parse_response,
    generate_recommendations,
    select_candidates,
    strip_hashtags,
    trend_reason,
)

KEY = "k" * 32


def _app(env=None):
    return create_app(Settings.from_env({"PERCEPTA_API_KEY": KEY, **(env or {})}))


@pytest.mark.asyncio
async def test_analyze_requires_api_key():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=_app()), base_url="http://t") as c:
        r = await c.post("/analyze", files={"file": ("a.mp4", b"x", "video/mp4")})
    assert r.status_code == 401


@pytest.mark.asyncio
async def test_analyze_returns_extracted_text_without_grok(monkeypatch):
    monkeypatch.setattr(
        extraction,
        "extract_text",
        lambda data, name: extraction.ExtractedText("hello mga ka-negosyo", "SALE 50% OFF", 12.0),
    )
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=_app()), base_url="http://t") as c:
        r = await c.post(
            "/analyze",
            files={"file": ("a.mp4", b"x", "video/mp4")},
            data={"caption": "bagong labas"},
            headers={"X-API-Key": KEY},
        )
    assert r.status_code == 200
    body = r.json()
    assert body["transcript"] == "hello mga ka-negosyo"
    assert body["onscreen_text"] == "SALE 50% OFF"
    assert body["content_category"] == "uncategorized"
    assert body["sentiment"] == "neutral"


@pytest.mark.asyncio
async def test_analyze_rejects_non_video_extension():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=_app()), base_url="http://t") as c:
        r = await c.post(
            "/analyze", files={"file": ("a.txt", b"x", "text/plain")}, headers={"X-API-Key": KEY}
        )
    assert r.status_code == 422


def test_ocr_uses_configured_frame_width(monkeypatch, tmp_path):
    commands = []
    monkeypatch.setattr(extraction, "FRAME_WIDTH", 360)
    monkeypatch.setattr(extraction, "_run", lambda command: commands.append(command))

    assert extraction.read_onscreen_text(tmp_path / "video.mp4", tmp_path) == ""
    filter_arg = commands[0][commands[0].index("-vf") + 1]
    assert "scale=360:-2" in filter_arg


TRENDS = [
    TrendCandidate("h1", "hashtag", "ootd", 40.0, 2),
    TrendCandidate("h2", "hashtag", "fyp", 90.0, 1),
    TrendCandidate("h3", "hashtag", "skincare", None, 3),
    TrendCandidate("k1", "keyword", "glow up", 10.0, 1),
    TrendCandidate("a1", "audio", "original sound", 5.0, 1),
]


def test_select_candidates_skips_used_and_orders_by_rank():
    picked = select_candidates(TRENDS, {"hashtags": ["#FYP"], "keywords": [], "audio_title": None})
    hashtags = [c.value for c in picked if c.category == "hashtag"]
    assert hashtags == ["ootd", "skincare"]


def test_parse_response_only_keeps_verified_candidates_and_strips_hashtags():
    result = _parse_response(
        {
            "relevant_ids": [0, 0, 99, "1", 3],
            "suggested_title": "Glow up tayo #fyp",
            "suggested_caption": "Try this #skincare routine #ootd today",
            "feedback_text": "Good.",
        },
        TRENDS,
    )
    assert [i.history_id for i in result.items] == ["h1", "k1"]
    assert "#" not in result.suggested_title
    assert strip_hashtags("Try this #skincare routine") == "Try this routine"


@pytest.mark.asyncio
async def test_fallback_without_llm_uses_real_history_ids():
    score = PlatformFitScore(
        platform=Platform.TIKTOK,
        matched_elements=1,
        total_elements=3,
        score=33.3,
        category_scores=(CategoryFitScore(ElementCategory.HASHTAG, 1, 3, 33.3),),
    )
    result = await generate_recommendations(
        "v1", Platform.TIKTOK, score, {"caption": "Hello #x", "hashtags": []},
        settings=Settings.from_env({}), trends=TRENDS,
    )
    ids = {c.history_id for c in TRENDS}
    assert result.items and all(i.history_id in ids for i in result.items)
    assert "#" not in result.suggested_caption


@pytest.mark.asyncio
async def test_recommend_returns_items_or_error(monkeypatch):
    import percepta.api as api_module
    from percepta.recommendations import RecommendationItem, RecommendationResult

    score = PlatformFitScore(
        platform=Platform.TIKTOK, matched_elements=0, total_elements=3, score=0.0,
        category_scores=(CategoryFitScore(ElementCategory.HASHTAG, 0, 3, 0.0),),
    )
    result = RecommendationResult("e", "r", "Title", "Caption", "Feedback",
                                  [RecommendationItem("i", "h1", None, "hashtag", "negosyo")])

    async def ok_gen(**_):
        return result

    async def ok_save(**_):
        return None

    monkeypatch.setattr(api_module, "generate_recommendations", ok_gen)
    monkeypatch.setattr(api_module, "save_recommendation", ok_save)
    rec, err = await api_module._recommend("v", Platform.TIKTOK, score, {}, Settings.from_env({}))
    assert err is None
    assert rec["items"] == [{"category": "hashtag", "value": "negosyo", "replaces": None, "reason": ""}]

    async def bad_save(**_):
        raise RuntimeError("insert failed")

    monkeypatch.setattr(api_module, "save_recommendation", bad_save)
    rec, err = await api_module._recommend("v", Platform.TIKTOK, score, {}, Settings.from_env({}))
    assert rec is None and "insert failed" in err


def test_items_capped_at_three_per_category():
    many = [TrendCandidate(f"h{i}", "hashtag", f"tag{i}", 50.0 - i, i) for i in range(7)]
    result = _parse_response(
        {"relevant_ids": list(range(7)), "suggested_title": "t", "suggested_caption": "c", "feedback_text": "f"},
        many,
    )
    assert len(result.items) == 3


def test_suggestions_name_the_off_trend_element_and_reason():
    from percepta.engine import ElementResult
    from percepta.recommendations import assign_replacements

    score = PlatformFitScore(
        platform=Platform.TIKTOK, matched_elements=1, total_elements=3, score=33.3,
        category_scores=(CategoryFitScore(ElementCategory.HASHTAG, 1, 3, 33.3),),
        element_results=(
            ElementResult(ElementCategory.HASHTAG, "#mine", False, None),
            ElementResult(ElementCategory.HASHTAG, "#ok", True, "ok"),
        ),
    )
    result = _parse_response(
        {"relevant_ids": [0, 2], "suggested_title": "t", "suggested_caption": "c", "feedback_text": "f"},
        TRENDS,
    )
    result = assign_replacements(result, score)
    assert result.items[0].replaces == "#mine"
    assert result.items[0].reason == "rising, TGR +40%"
    assert result.items[1].replaces is None
    assert result.items[1].reason == "New"


def test_declining_candidates_never_outrank_new_ones():
    # rank is the engine's own order: the New trend at rank 1 must come first
    # even though the declining trend carries a numeric TGR.
    trends = [
        TrendCandidate("d1", "hashtag", "fading", -90.0, 2),
        TrendCandidate("n1", "hashtag", "fresh", None, 1),
    ]

    picked = select_candidates(trends, {"hashtags": [], "keywords": [], "audio_title": None})

    assert [c.value for c in picked] == ["fresh", "fading"]


def test_trend_reason_dates_a_carried_over_candidate():
    # A pooled candidate's TGR was measured on the run where it last ranked, so
    # the reason must not read as a statement about today.
    carried = TrendCandidate(
        "h",
        "hashtag",
        "x",
        40.0,
        1,
        last_seen_on=date(2026, 12, 9),
        is_carried_over=True,
    )
    assert trend_reason(carried) == "rising, TGR +40% as of 2026-12-09"
    assert trend_reason(replace(carried, tgr=None)) == "New as of 2026-12-09"
    # Same metrics, measured in the current run: unchanged wording.
    assert trend_reason(replace(carried, is_carried_over=False)) == "rising, TGR +40%"


def test_trend_reason_names_the_trajectory():
    def candidate(tgr):
        return TrendCandidate("h", "hashtag", "x", tgr, 1)

    assert trend_reason(candidate(None)) == "New"
    assert trend_reason(candidate(40.0)) == "rising, TGR +40%"
    assert trend_reason(candidate(0.0)) == "steady, TGR +0%"
    assert trend_reason(candidate(-12.0)) == "declining, TGR -12%"
