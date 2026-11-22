import asyncio, httpx, json
from urllib.parse import quote

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"

async def main():
    async with httpx.AsyncClient(base_url="https://api.apify.com/v2", timeout=30) as client:
        r = await client.get("/actor-runs/UugOjJMImBgAWnTQG",
                             headers={"Authorization": f"Bearer {TOKEN}"})
        ds_id = quote(r.json()["data"]["defaultDatasetId"], safe="")
        r2 = await client.get(
            f"/datasets/{ds_id}/items",
            params={"format": "json", "clean": "true", "limit": "3"},
            headers={"Authorization": f"Bearer {TOKEN}"},
        )
        items = r2.json()
        for i, item in enumerate(items):
            print(f"\n--- Item {i+1} ---")
            print(json.dumps(item, indent=2, default=str)[:2000])

asyncio.run(main())
