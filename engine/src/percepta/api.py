from __future__ import annotations

import asyncio
import hmac
import logging
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, field_validator

from percepta.config import Settings, SettingsError
from percepta.engine import score_platform_fit
from percepta import extract as extraction
from percepta.grok import GrokError, GrokKeywordMatcher, classify_video
from percepta.models import Platform, complete_keywords, normalize_post
from percepta.recommendations import RecommendationError, generate_recommendations, save_recommendation
from percepta.supabase import SupabaseError, SupabaseRepository


class FitScoreRequest(BaseModel):
    platform: Platform
    video_id: UUID
    caption: str = Field(default="", max_length=20_000)
    audio_title: str | None = Field(default=None, max_length=500)
    hashtags: list[str] = Field(default_factory=list, max_length=5)
    keywords: list[str] = Field(default_factory=list, max_length=5)
    content_category: str = Field(default="uncategorized", max_length=100)
    transcript: str = Field(default="", max_length=50_000)
    onscreen_text: str = Field(default="", max_length=20_000)

    @field_validator("hashtags", "keywords")
    @classmethod
    def validate_elements(cls, values: list[str]) -> list[str]:
        cleaned = [value.strip() for value in values]
        if any(not value or len(value) > 200 for value in cleaned):
            raise ValueError("metadata elements must contain 1 to 200 characters")
        return cleaned


MAX_UPLOAD_BYTES = 200 * 1024 * 1024


def create_app(settings: Settings | None = None) -> FastAPI:
    configured = settings or Settings.from_env()
    app = FastAPI(
        title="Percepta Trend Engine",
        version="0.1.0",
        description="Metadata-first short-form video trend analysis API.",
    )

    @app.get("/healthz")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    def require_key(x_api_key: str | None) -> None:
        if not configured.percepta_api_key:
            raise HTTPException(
                status_code=503,
                detail="PERCEPTA_API_KEY must be configured before scoring is enabled",
            )
        if x_api_key is None or not hmac.compare_digest(x_api_key, configured.percepta_api_key):
            raise HTTPException(status_code=401, detail="Invalid API key")

    collection_state: dict[str, object] = {"running": False, "last_error": None}

    @app.post("/collect", status_code=202)
    async def collect(x_api_key: Annotated[str | None, Header()] = None) -> dict[str, object]:
        require_key(x_api_key)
        if collection_state["running"]:
            raise HTTPException(status_code=409, detail="A collection run is already in progress")

        async def _run() -> None:
            from percepta.pipeline import run_daily_collection

            collection_state["running"] = True
            collection_state["last_error"] = None
            try:
                await run_daily_collection(configured)
            except Exception as exc:
                logging.getLogger("percepta.api").exception("Manual collection failed")
                collection_state["last_error"] = str(exc)[:300]
            finally:
                collection_state["running"] = False

        asyncio.create_task(_run())
        return {"started": True}

    @app.get("/collect/status")
    async def collect_status(x_api_key: Annotated[str | None, Header()] = None) -> dict[str, object]:
        require_key(x_api_key)
        return dict(collection_state)

    @app.post("/analyze")
    async def analyze(
        file: Annotated[UploadFile, File()],
        caption: Annotated[str, Form(max_length=20_000)] = "",
        x_api_key: Annotated[str | None, Header()] = None,
    ) -> dict[str, object]:
        require_key(x_api_key)
        data = await file.read(MAX_UPLOAD_BYTES + 1)
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Video exceeds the upload size limit")
        try:
            text = await run_in_threadpool(extraction.extract_text, data, file.filename or "")
        except extraction.ExtractionError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        finally:
            del data
        category, sentiment = await classify_video(
            configured,
            caption=caption,
            transcript=text.transcript,
            onscreen_text=text.onscreen_text,
        )
        return {
            "transcript": text.transcript,
            "onscreen_text": text.onscreen_text,
            "duration_seconds": text.duration_seconds,
            "content_category": category,
            "sentiment": sentiment,
        }

    @app.post("/fit-score")
    async def fit_score(
        request: FitScoreRequest,
        x_api_key: Annotated[str | None, Header()] = None,
    ) -> dict[str, object]:
        if not configured.percepta_api_key:
            raise HTTPException(
                status_code=503,
                detail="PERCEPTA_API_KEY must be configured before scoring is enabled",
            )
        if x_api_key is None or not hmac.compare_digest(
            x_api_key, configured.percepta_api_key
        ):
            raise HTTPException(status_code=401, detail="Invalid API key")

        now = datetime.now(UTC)
        evaluated_keywords = complete_keywords(
            request.keywords,
            [request.caption, request.transcript, request.onscreen_text],
        )
        normalized = normalize_post(
            {
                "id": str(request.video_id),
                "publishedAt": now.isoformat(),
                "caption": request.caption,
                "audioTitle": request.audio_title,
                "hashtags": request.hashtags,
                "keywords": list(evaluated_keywords),
                "contentCategory": request.content_category,
            },
            request.platform,
            now=now,
        )
        if normalized is None:
            raise HTTPException(
                status_code=422,
                detail="Video metadata could not be normalized",
            )
        if len(normalized.elements()) < 3:
            raise HTTPException(
                status_code=422,
                detail="At least three unique metadata elements are required",
            )

        repository: SupabaseRepository | None = None
        matcher: GrokKeywordMatcher | None = None
        try:
            repository = SupabaseRepository(configured)
            active_trends = await repository.active_trends(request.platform)
            matcher = GrokKeywordMatcher(configured)
            score = await score_platform_fit(
                normalized,
                active_trends,
                keyword_matcher=matcher,
            )
            if score is None:
                raise HTTPException(
                    status_code=422,
                    detail="At least three unique metadata elements are required",
                )
            await repository.save_fit_score(
                str(request.video_id), score, scored_at=now
            )


            platform_trends = [t for t in active_trends if t.platform == request.platform]
            trend_date = max((t.collected_on for t in platform_trends), default=None)
            latest_failed = await repository.latest_run_failed(request.platform)
            stale = trend_date is None or (now.date() - trend_date).days > 1 or latest_failed

            recommendation, recommendation_error = await _recommend(
                video_id=str(request.video_id),
                platform=request.platform,
                fit_score=score,
                video_metadata={
                    "caption": request.caption,
                    "audio_title": request.audio_title,
                    "hashtags": request.hashtags,
                    "keywords": list(evaluated_keywords),
                    "content_category": request.content_category,
                    "transcript": request.transcript[:4000],
                    "onscreen_text": request.onscreen_text[:2000],
                },
                settings=configured,
            )

            return {
                "platform": score.platform.value,
                "video_id": str(request.video_id),
                "matched_elements": score.matched_elements,
                "total_elements": score.total_elements,
                "score": score.score,
                "category_scores": [
                    {
                        "category": item.category.value,
                        "matched_elements": item.matched_elements,
                        "total_elements": item.total_elements,
                        "score": item.score,
                    }
                    for item in score.category_scores
                ],
                "recommendation": recommendation,
                "recommendation_error": recommendation_error,
                "evaluated_keywords": list(evaluated_keywords),
                "trend_date": trend_date.isoformat() if trend_date else None,
                "stale": stale,
                "elements": [
                    {
                        "category": r.category.value,
                        "value": r.value,
                        "matched": r.matched,
                        "matched_trend": r.matched_trend,
                        "matched_status": r.matched_status,
                        "matched_tgr": r.matched_tgr,
                    }
                    for r in score.element_results
                ],
            }
        except SettingsError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except (GrokError, SupabaseError) as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        finally:
            if matcher is not None:
                await matcher.aclose()
            if repository is not None:
                await repository.aclose()

    return app


async def _recommend(
    video_id: str,
    platform: Platform,
    fit_score: PlatformFitScore,
    video_metadata: dict[str, object],
    settings: Settings,
) -> tuple[dict[str, object] | None, str | None]:
    logger = logging.getLogger("percepta.api")
    try:
        result = await generate_recommendations(
            video_id=video_id,
            platform=platform,
            fit_score=fit_score,
            video_metadata=video_metadata,
            settings=settings,
        )
        await save_recommendation(
            result=result,
            video_id=video_id,
            platform=platform,
            fit_score=fit_score,
            settings=settings,
        )
    except Exception as exc:
        logger.exception("Recommendations failed for video %s", video_id)
        return None, str(exc)[:300] or exc.__class__.__name__
    return {
        "suggested_title": result.suggested_title,
        "suggested_caption": result.suggested_caption,
        "feedback_text": result.feedback_text,
        "items": [
            {"category": item.category, "value": item.value, "replaces": item.replaces, "reason": item.reason}
            for item in result.items
        ],
    }, None


app = create_app()
