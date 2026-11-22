import asyncio, httpx, time
from urllib.parse import quote
from datetime import UTC, datetime, timedelta
from percepta.models import Platform, normalize_post

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"
NOW = datetime.now(UTC)
CUTOFF = NOW - timedelta(days=7)

async def run(payload, label):
    async with httpx.AsyncClient(
        base_url="https://api.apify.com/v2",
        timeout=httpx.Timeout(60.0, connect=15.0),
    ) as client:
        r = await client.post(
            "/acts/kaitoeasyapi%2Ftiktok-search-scraper/runs",
            params={"waitForFinish": "0"},
            headers={"Authorization": f"Bearer {TOKEN}"},
            json=payload,
        )
        if r.status_code >= 400:
            print(f"{label}: FAILED {r.status_code}: {r.text[:200]}")
            return
        run_id = r.json()["data"]["id"]
        deadline = time.monotonic() + 300
        while time.monotonic() < deadline:
            await asyncio.sleep(4)
            r2 = await client.get(f"/actor-runs/{run_id}", headers={"Authorization": f"Bearer {TOKEN}"})
            d = r2.json()["data"]
            if d["status"] in ("SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"):
                if d["status"] != "SUCCEEDED":
                    print(f"{label}: {d['status']}")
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
                print(f"{label}: fetched={len(items)}  in_window={accepted}  yield={accepted/len(items):.0%}" if items else f"{label}: no items")
                return

async def main():
    # Option 1: widen to this_week
    await run(
        {"keywords": ["Business"], "maxResultsPerKeyword": 150,
         "publishTime": "7", "region": "PH", "sortType": "3"},
        "publishTime=7 (this week)"
    )
    # Option 2: keep 1 day, add 2 more keywords
    await run(
        {"keywords": ["Business", "Entrepreneur", "SmallBusiness"],
         "maxResultsPerKeyword": 50, "publishTime": "1",
         "region": "PH", "sortType": "3"},
        "publishTime=1 (24h) 3 keywords"
    )

asyncio.run(main())
