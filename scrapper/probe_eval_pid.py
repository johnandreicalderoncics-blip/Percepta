                                                                                                                                                                                                                                                                                        import httpx
import asyncio
import uuid
from datetime import UTC, datetime
from percepta.config import Settings


async def main():
    settings = Settings.from_env()
    url, key = settings.require_supabase()
    async with httpx.AsyncClient(base_url=f"{url}/rest/v1", timeout=30) as client:
        headers = {
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Prefer": "return=representation",
        }
        # Delete existing evaluation first
        await client.delete(
            "/evaluation?video_id=eq.7f2ccde2-9ae2-4b70-ba4b-06253b3d1802",
            headers=headers,
        )
        # Try inserting with platform_id
        eval_id = str(uuid.uuid4())
        r = await client.post(
            "/evaluation",
            headers=headers,
            json={
                "evaluation_id": eval_id,
                "video_id": "7f2ccde2-9ae2-4b70-ba4b-06253b3d1802",
                "trend_run_id": "35b3f807-cdb0-4549-9d46-59737ea3f657",
                "platform_id": "57d3bd80-2f91-4565-930e-cbda321d07ef",
                "computed_at": datetime.now(UTC).isoformat(),
                "llm_model": "grok-3-mini",
                "llm_temperature": 0.3,
                "prompt_version": "1.0",
            },
        )
        print(f"Insert with platform_id: {r.status_code}")
        print(f"  body: {r.text[:500]}")
        if r.status_code < 400:
            # Check evaluation_score
            r2 = await client.get(
                f"/evaluation_score?evaluation_id=eq.{eval_id}", headers=headers
            )
            print(f"  evaluation_score: {r2.json()}")
            # Try recommendation
            r3 = await client.post(
                "/recommendation",
                headers=headers,
                json={
                    "recommendation_id": str(uuid.uuid4()),
                    "evaluation_id": eval_id,
                    "suggested_title": "Test",
                    "suggested_caption": "Test",
                    "feedback_text": "Test",
                },
            )
            print(f"  recommendation: {r3.status_code} {r3.text[:300]}")
            if r3.status_code < 400:
                rec_id = r3.json()[0]["recommendation_id"]
                await client.delete(
                    f"/recommendation?recommendation_id=eq.{rec_id}",
                    headers=headers,
                )
            await client.delete(
                f"/evaluation?evaluation_id=eq.{eval_id}", headers=headers
            )


asyncio.run(main())
