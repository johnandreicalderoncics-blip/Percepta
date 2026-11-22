from __future__ import annotations

import hmac
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field, field_validator

from percepta.config import Settings, SettingsError
from percepta.engine import score_platform_fit
from percepta.grok import GrokError, GrokKeywordMatcher
from percepta.models import Platform, normalize_post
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

    @field_validator("hashtags", "keywords")
    @classmethod
    def validate_elements(cls, values: list[str]) -> list[str]:
        cleaned = [value.strip() for value in values]
        if any(not value or len(value) > 200 for value in cleaned):
            raise ValueError("metadata elements must contain 1 to 200 characters")
        return cleaned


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
        normalized = normalize_post(
            {
                "id": str(request.video_id),
                "publishedAt": now.isoformat(),
                "caption": request.caption,
                "audioTitle": request.audio_title,
                "hashtags": request.hashtags,
                "keywords": request.keywords,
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

            # Generate and save recommendations (non-blocking, fire-and-forget)
            import asyncio
            asyncio.create_task(_generate_and_save_recommendations(
                video_id=str(request.video_id),
                platform=request.platform,
                fit_score=score,
                video_metadata={
                    "caption": request.caption,
                    "audio_title": request.audio_title,
                    "hashtags": request.hashtags,
                    "keywords": request.keywords,
                    "content_category": request.content_category,
                },
                settings=configured,
            ))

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


async def _generate_and_save_recommendations(
    video_id: str,
    platform: Platform,
    fit_score: PlatformFitScore,
    video_metadata: dict[str, object],
    settings: Settings,
) -> None:
    """Background task to generate and save recommendations."""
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
    except RecommendationError as exc:
        # Log but don't fail the main request
        import logging
        logging.getLogger("percepta.api").warning(
            "Recommendation generation failed for video %s: %s", video_id, exc
        )
    except Exception as exc:  # noqa: BLE001
        import logging
        logging.getLogger("percepta.api").exception(
            "Unexpected error generating recommendations for video %s", video_id
        )


app = create_app()
