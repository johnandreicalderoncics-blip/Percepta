import httpx, json, asyncio, time
from urllib.parse import quote

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"
ACTOR = "clover_folktale/tiktok-creative-center-scraper"

async def probe():
    payload = {"hashtags": ["lifestyle", "business"], "maxItems": 20}
    encoded = quote(ACTOR, safe="")
    async with httpx.AsyncClient(base_url="https://api.apify.com/v2", timeout=60) as client:
        r = await client.post(
            f"/acts/{encoded}/runs",
            params={"waitForFinish": "0"},
            headers={"Authorization": f"Bearer {TOKEN}"},
            json=payload,
        )
        print("HTTP:", r.status_code)
        if r.status_code >= 400:
            print("Error:", r.text[:500])
            return
        run_id = r.json()["data"]["id"]
        print("Run:", run_id)
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            await asyncio.sleep(3)
            r2 = await client.get(
                f"/actor-runs/{run_id}",
                headers={"Authorization": f"Bearer {TOKEN}"},
            )
            d = r2.json()["data"]
            if d["status"] in ("SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"):
                print("Status:", d["status"])
                dataset_id = d["defaultDatasetId"]
                encoded_ds = quote(dataset_id, safe="")
                r3 = await client.get(
                    f"/datasets/{encoded_ds}/items",
                    params={"format": "json", "clean": "true", "limit": "3"},
                    headers={"Authorization": f"Bearer {TOKEN}"},
                )
                items = r3.json()
                print("Items:", len(items))
                if items:
                    print("Keys:", list(items[0].keys()))
                    print(json.dumps(items[0], default=str, indent=2)[:2000])
                return
            print("Waiting...", d["status"])

asyncio.run(probe())
