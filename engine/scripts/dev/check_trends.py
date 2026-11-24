import httpx, asyncio

SUPABASE_URL = "https://ewirrsuzglklaqicvjgy.supabase.co"
KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV3aXJyc3V6Z2xrbGFxaWN2amd5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4ODg0NjUwOSwiZXhwIjoyMTA0NDIyNTA5fQ.bZ4_5lt4S8F8JB34mGPUTRnfNwe19YfPFBI_Ln3vzdo"

async def main():
    async with httpx.AsyncClient(base_url=SUPABASE_URL, timeout=15) as client:
        r = await client.get(
            "/rest/v1/active_trend",
            params={"select": "value,count,rank,category_name,run_id", "category_name": "eq.audio", "order": "rank.asc"},
            headers={"apikey": KEY, "Authorization": f"Bearer {KEY}"},
        )
        rows = r.json()
        print(f"Audio trends ({len(rows)}):")
        for row in rows:
            print(f"  rank={row['rank']}  count={row['count']}  run={row['run_id'][:8]}  value={row['value']!r}")

asyncio.run(main())
