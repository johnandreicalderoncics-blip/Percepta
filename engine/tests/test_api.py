from datetime import date

import httpx
import pytest

from percepta.api import create_app
from percepta.config import Settings
from percepta.engine import ActiveTrend
from percepta.models import ElementCategory, Platform


@pytest.mark.asyncio
async def test_health_check_does_not_require_secrets():
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=create_app(Settings.from_env({}))),
        base_url="http://test",
    ) as client:
        response = await client.get("/healthz")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.asyncio
async def test_fit_score_rejects_missing_or_invalid_api_key_before_service_calls():
    settings = Settings.from_env({"PERCEPTA_API_KEY": "s" * 32})
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=create_app(settings)),
        base_url="http://test",
    ) as client:
        response = await client.post(
            "/fit-score",
            json={
                "platform": "tiktok",
                "video_id": "550e8400-e29b-41d4-a716-446655440000",
            },
            headers={"X-API-Key": "wrong"},
        )

    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid API key"


@pytest.mark.asyncio
async def test_fit_score_is_disabled_until_application_api_key_is_configured():
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=create_app(Settings.from_env({}))),
        base_url="http://test",
    ) as client:
        response = await client.post(
            "/fit-score",
            json={
                "platform": "tiktok",
                "video_id": "550e8400-e29b-41d4-a716-446655440000",
            },
        )

    assert response.status_code == 503
    assert "PERCEPTA_API_KEY" in response.json()["detail"]


@pytest.mark.asyncio
async def test_fit_score_uses_active_trends_and_persists_success(monkeypatch):
    persisted = []

    class FakeRepository:
        def __init__(self, settings):
            pass

        async def active_trends(self, platform):
            return (
                ActiveTrend(
                    platform=platform,
                    category=ElementCategory.HASHTAG,
                    value="food",
                    frequency=10,
                    relative_frequency=10,
                    growth_rate_percent=10,
                    is_new=False,
                    collected_on=date(2026, 10, 19),
                ),
                ActiveTrend(
                    platform=platform,
                    category=ElementCategory.AUDIO,
                    value="pasilyo",
                    frequency=10,
                    relative_frequency=10,
                    growth_rate_percent=10,
                    is_new=False,
                    collected_on=date(2026, 10, 19),
                ),
                ActiveTrend(
                    platform=platform,
                    category=ElementCategory.KEYWORD,
                    value="meal planning",
                    frequency=10,
                    relative_frequency=10,
                    growth_rate_percent=10,
                    is_new=False,
                    collected_on=date(2026, 10, 19),
                ),
            )

        async def save_fit_score(self, video_id, score, *, scored_at=None):
            persisted.append((video_id, score.score))

        async def latest_run_failed(self, platform):
            return False

        async def aclose(self):
            pass

    class FakeMatcher:
        def __init__(self, settings):
            pass

        async def matches_any(self, keyword, active_trends):
            return keyword == "meal prep" and "meal planning" in active_trends

        async def aclose(self):
            pass

    monkeypatch.setattr("percepta.api.SupabaseRepository", FakeRepository)
    monkeypatch.setattr("percepta.api.GrokKeywordMatcher", FakeMatcher)
    settings = Settings.from_env({"PERCEPTA_API_KEY": "a" * 32})
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=create_app(settings)),
        base_url="http://test",
    ) as client:
        response = await client.post(
            "/fit-score",
            headers={"X-API-Key": "a" * 32},
            json={
                "platform": "tiktok",
                "video_id": "550e8400-e29b-41d4-a716-446655440000",
                "audio_title": "Pasilyo",
                "hashtags": ["#food"],
                "keywords": ["meal prep"],
            },
        )

    assert response.status_code == 200
    assert response.json()["score"] == 100
    assert response.json()["total_elements"] == 3
    assert persisted == [("550e8400-e29b-41d4-a716-446655440000", 100)]


@pytest.mark.asyncio
async def test_fit_score_rejects_too_few_unique_elements_before_service_calls():
    settings = Settings.from_env({"PERCEPTA_API_KEY": "a" * 32})
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=create_app(settings)),
        base_url="http://test",
    ) as client:
        response = await client.post(
            "/fit-score",
            headers={"X-API-Key": "a" * 32},
            json={
                "platform": "tiktok",
                "video_id": "550e8400-e29b-41d4-a716-446655440000",
                "hashtags": ["#food", "Food"],
            },
        )

    assert response.status_code == 422


@pytest.mark.asyncio
async def test_fit_score_requires_a_video_uuid():
    settings = Settings.from_env({"PERCEPTA_API_KEY": "a" * 32})
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=create_app(settings)),
        base_url="http://test",
    ) as client:
        response = await client.post(
            "/fit-score",
            headers={"X-API-Key": "a" * 32},
            json={"platform": "tiktok", "video_id": "video-1"},
        )

    assert response.status_code == 422
