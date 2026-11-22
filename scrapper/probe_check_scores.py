import httpx
import asyncio
from percepta.config import Settings


async def main():
    settings = Settings.from_env()
    url, key = settings.require_supabase()
    async with httpx.AsyncClient(base_url=f"{url}/rest/v1", timeout=30) as client:
        headers = {"apikey": key, "Authorization": f"Bearer {key}"}
        r = await client.get(
            "/trend_engine_fit_scores?select=*&order=scored_at.desc&limit=5",
            headers=headers,
        )
        print(f"Status: {r.status_code}")
        if r.status_code == 200:
            rows = r.json()
            print(f"rows: {len(rows)}")
            for row in rows:
                vid = row.get("video_id")
                pid = row.get("platform_id")
                matched = row.get("matched_elements")
                total = row.get("total_elements")
                score = row.get("score")
                scored = row.get("scored_at")
                print(f"  video_id={vid}  matched={matched}/{total}  score={score}  scored_at={scored}")

        # Also check categories
        r2 = await client.get(
            "/trend_engine_fit_score_categories?order=scored_at.desc&limit=10",
            headers=headers,
        )
        print(f"\nCategories: {r2.status_code}")
        if r2.status_code == 200:
            rows = r2.json()
            print(f"rows: {len(rows)}")
            for row in rows:
                cat = row.get("category")
                m = row.get("matched_elements")
                t = row.get("total_elements")
                s = row.get("score")
                print(f"  category={cat}  matched={m}/{t}  score={s}")


asyncio.run(main())
