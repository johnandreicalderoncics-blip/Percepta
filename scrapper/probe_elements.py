import httpx
import asyncio
from percepta.config import Settings


async def main():
    settings = Settings.from_env()
    url, key = settings.require_supabase()
    async with httpx.AsyncClient(base_url=f"{url}/rest/v1", timeout=30) as client:
        headers = {"apikey": key, "Authorization": f"Bearer {key}"}
        r = await client.get(
            "/video_element?select=source,value&limit=20", headers=headers
        )
        rows = r.json()
        print(f"rows: {len(rows)}")
        sources = set()
        for row in rows:
            sources.add(row["source"])
            print(f"  source={row['source']}  value={row['value']}")
        print(f"valid sources: {sources}")


asyncio.run(main())
