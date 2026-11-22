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
        # Push harder: more profiles per query and more hashtags
        r = await client.post(
            "/acts/clockworks%2Ftiktok-scraper/runs",
            params={"waitForFinish": "0"},
            headers={"Authorization": f"Bearer {TOKEN}"},
            json={
                "hashtags": ["lifestyle","business","food","travel","fashion",
                             "fitness","beauty","tech","entertainment","health",
                             "comedy","music","sports","gaming","education"],
                "resultsPerPage": 100,
                "maxProfilesPerQuery": 50,
            },
        )
        run_id = r.json()["data"]["id"]
        print(f"Run: {run_id}")
        deadline = time.monotonic() + 600
        while time.monotonic() < deadline:
            await asyncio.sleep(5)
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
                    params={"format": "json", "clean": "true", "limit": "2000"},
                    headers={"Authorization": f"Bearer {TOKEN}"},
                )
                items = r3.json()
                in_window = sum(
                    1 for item in items
                    if normalize_post(item, Platform.TIKTOK, now=NOW, lookback_days=7)
                )
                yield_rate = in_window / len(items) if items else 0
                print(f"total={len(items)}  in_window={in_window}  yield={yield_rate:.1%}")
                print(f"Enough for 100 samples: {in_window >= 100}")
                # How many total items needed to guarantee 100?
                if yield_rate > 0:
                    needed = int(100 / yield_rate) + 50
                    print(f"To reliably get 100: need ~{needed} total items (fetch {needed} from actor)")
                break

asyncio.run(main())
