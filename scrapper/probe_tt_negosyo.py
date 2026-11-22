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
        r = await client.post(
            "/acts/kaitoeasyapi%2Ftiktok-search-scraper/runs",
            params={"waitForFinish": "0"},
            headers={"Authorization": f"Bearer {TOKEN}"},
            json={
                "keywords": ["Business", "Entrepreneur", "SmallBusiness",
                             "Negosyo", "Marketing", "Freelance"],
                "maxResultsPerKeyword": 25,
                "publishTime": "1",
                "region": "PH",
                "sortType": "3",
            },
        )
        if r.status_code >= 400:
            print(f"FAILED {r.status_code}: {r.text[:200]}")
            return
        run_id = r.json()["data"]["id"]
        print(f"Run: {run_id}")
        deadline = time.monotonic() + 300
        while time.monotonic() < deadline:
            await asyncio.sleep(4)
            r2 = await client.get(f"/actor-runs/{run_id}", headers={"Authorization": f"Bearer {TOKEN}"})
            d = r2.json()["data"]
            if d["status"] in ("SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"):
                print(f"Status: {d['status']}")
                if d["status"] != "SUCCEEDED":
                    return
                ds_id = quote(d["defaultDatasetId"], safe="")
                r3 = await client.get(
                    f"/datasets/{ds_id}/items",
                    params={"format": "json", "clean": "true", "limit": "2000"},
                    headers={"Authorization": f"Bearer {TOKEN}"},
                )
                items = r3.json()
                accepted = sum(
                    1 for item in items
                    if normalize_post(item, Platform.TIKTOK, now=NOW, lookback_days=7)
                )
                print(f"fetched={len(items)}  in_window={accepted}  enough={'YES' if accepted >= 100 else 'NO'}")
                return

asyncio.run(main())
