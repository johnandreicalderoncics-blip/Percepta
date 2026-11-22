import httpx
import asyncio
from percepta.config import Settings


async def main():
    settings = Settings.from_env()
    url, key = settings.require_supabase()
    async with httpx.AsyncClient(base_url=f"{url}/rest/v1", timeout=30) as client:
        headers = {"apikey": key, "Authorization": f"Bearer {key}"}

        for table in ["evaluation", "match_result", "recommendation"]:
            r = await client.get(
                f"/{table}?select=*",
                headers={**headers, "Prefer": "count=exact", "Range": "0-0"},
            )
            count = r.headers.get("content-range", "?")
            print(f"{table}: {count}")

        print()
        # match_result details
        r2 = await client.get(
            "/match_result?select=match_id,element_id,matched_history_id",
            headers=headers,
        )
        rows = r2.json()
        matched = sum(1 for row in rows if row["matched_history_id"] is not None)
        print(f"match_result: {len(rows)} rows, {matched} matched")

        # evaluation_score
        r3 = await client.get("/evaluation_score?select=*", headers=headers)
        print(f"evaluation_score:")
        for row in r3.json():
            print(f"  {row}")

        # recommendation
        r4 = await client.get("/recommendation?select=*", headers=headers)
        print(f"recommendation: {len(r4.json())} rows")
        if r4.json():
            rec = r4.json()[0]
            print(f"  title: {rec.get('suggested_title')}")
            print(f"  caption: {rec.get('suggested_caption', '')[:100]}")
            print(f"  feedback: {rec.get('feedback_text')}")


asyncio.run(main())
