import asyncio, httpx, time
from urllib.parse import quote
from datetime import UTC, datetime, timedelta
from percepta.models import Platform, normalize_post

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"
NOW = datetime.now(UTC)
CUTOFF = NOW - timedelta(days=7)

QUERIES = ["business","smallbusiness","handmade","diy","charms",
           "keychain","accessories","craft","bazaar","popup"]

async def main():
    async with httpx.AsyncClient(
        base_url="https://api.apify.com/v2",
        timeout=httpx.Timeout(60.0, connect=15.0),
    ) as client:
        r = await client.post(
            "/acts/memo23%2Finstagram-reels-search-scraper/runs",
            params={"waitForFinish": "0"},
            headers={"Authorization": f"Bearer {TOKEN}"},
            json={
                "contentType": "reels_only",
                "queries": QUERIES,
                "maxResultsPerQuery": 20,
                "newestPostDate": NOW.date().isoformat(),
                "oldestPostDate": CUTOFF.date().isoformat(),
                "hashtagFeedType": "top",
                "includeHistorical": True,
                "searchCoverage": "efficient",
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
                accepted = [
                    p for item in items
                    for p in [normalize_post(item, Platform.INSTAGRAM_REELS, now=NOW, lookback_days=7)]
                    if p is not None
                ]
                rate = len(accepted) / len(items) if items else 0
                print(f"fetched={len(items)}  in_window={len(accepted)}  yield={rate:.0%}")
                print(f"Enough for 100: {'YES' if len(accepted) >= 100 else f'NO — short by {100-len(accepted)}'}")
                for p in accepted[:3]:
                    print(f"  {p.post_id}  {p.published_at.date()}  hashtags={p.hashtags[:3]}  kw={p.keywords[:3]}")
                return

asyncio.run(main())
