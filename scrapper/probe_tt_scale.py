import asyncio, httpx, time
from urllib.parse import quote
from datetime import UTC, datetime, timedelta
from percepta.models import Platform, normalize_post

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"
NOW = datetime.now(UTC)
CUTOFF = NOW - timedelta(days=7)

async def main():
    async with httpx.AsyncClient(
        base_url="https://api.apify.com/v2",
        timeout=httpx.Timeout(60.0, connect=15.0),
    ) as client:
        # Run clockworks with a larger pool to simulate 100-sample production
        r = await client.post(
            "/acts/clockworks%2Ftiktok-scraper/runs",
            params={"waitForFinish": "0"},
            headers={"Authorization": f"Bearer {TOKEN}"},
            json={
                "hashtags": ["lifestyle","business","food","travel","fashion",
                             "fitness","beauty","tech","entertainment","health"],
                "resultsPerPage": 50,
                "maxProfilesPerQuery": 20,
            },
        )
        run_id = r.json()["data"]["id"]
        print(f"Run: {run_id}")
        deadline = time.monotonic() + 300
        while time.monotonic() < deadline:
            await asyncio.sleep(3)
            r2 = await client.get(
                f"/actor-runs/{run_id}",
                headers={"Authorization": f"Bearer {TOKEN}"},
            )
            d = r2.json()["data"]
            if d["status"] in ("SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"):
                print(f"Status: {d['status']}")
                ds_id = quote(d["defaultDatasetId"], safe="")
                r3 = await client.get(
                    f"/datasets/{ds_id}/items",
                    params={"format": "json", "clean": "true", "limit": "1000"},
                    headers={"Authorization": f"Bearer {TOKEN}"},
                )
                items = r3.json()
                in_window = sum(
                    1 for item in items
                    if normalize_post(item, Platform.TIKTOK, now=NOW, lookback_days=7)
                )
                print(f"total={len(items)}  in_window={in_window}")
                print(f"Enough for 100 samples: {in_window >= 100}")
                break

asyncio.run(main())
