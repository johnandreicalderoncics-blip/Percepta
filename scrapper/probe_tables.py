import httpx
import asyncio
from percepta.config import Settings


async def main():
    settings = Settings.from_env()
    url, key = settings.require_supabase()
    async with httpx.AsyncClient(base_url=f"{url}/rest/v1", timeout=30) as client:
        headers = {"apikey": key, "Authorization": f"Bearer {key}"}
        for table in ["evaluation_run", "trend_evaluation_run", "trend_run",
                       "evaluation", "recommendation", "recommendation_item"]:
            r = await client.get(f"/{table}?select=*&limit=1", headers=headers)
            status = r.status_code
            if status == 200:
                print(f"{table}: OK rows={len(r.json())}")
            else:
                msg = r.text[:150]
                print(f"{table}: {status} {msg}")


asyncio.run(main())
