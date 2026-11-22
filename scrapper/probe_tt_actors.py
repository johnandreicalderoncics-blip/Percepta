import asyncio, httpx, time
from urllib.parse import quote
from datetime import UTC, datetime, timedelta
from percepta.models import Platform, normalize_post

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"
NOW = datetime.now(UTC)
CUTOFF = NOW - timedelta(days=7)

HASHTAGS = ["lifestyle","business","food","travel","fashion",
            "fitness","beauty","tech","entertainment","health"]


async def run_and_check(client, actor_id, payload, label):
    print(f"\n{'='*60}")
    print(f"Testing: {label}")
    encoded = quote(actor_id, safe="")
    r = await client.post(
        f"/acts/{encoded}/runs",
        params={"waitForFinish": "0"},
        headers={"Authorization": f"Bearer {TOKEN}"},
        json=payload,
    )
    if r.status_code >= 400:
        print(f"  START FAILED {r.status_code}: {r.text[:200]}")
        return
    run_id = r.json()["data"]["id"]
    print(f"  Run: {run_id}")
    deadline = time.monotonic() + 300
    while time.monotonic() < deadline:
        await asyncio.sleep(4)
        r2 = await client.get(
            f"/actor-runs/{run_id}",
            headers={"Authorization": f"Bearer {TOKEN}"},
        )
        d = r2.json()["data"]
        if d["status"] in ("SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"):
            print(f"  Status: {d['status']}")
            if d["status"] != "SUCCEEDED":
                return
            ds_id = quote(d["defaultDatasetId"], safe="")
            r3 = await client.get(
                f"/datasets/{ds_id}/items",
                params={"format": "json", "clean": "true", "limit": "1000"},
                headers={"Authorization": f"Bearer {TOKEN}"},
            )
            items = r3.json()
            if not items:
                print("  No items")
                return
            in_window = sum(
                1 for item in items
                if normalize_post(item, Platform.TIKTOK, now=NOW, lookback_days=7)
            )
            rate = in_window / len(items) if items else 0
            needed = int(100 / rate) + 50 if rate > 0 else 999
            print(f"  total={len(items)}  in_window={in_window}  yield={rate:.1%}")
            print(f"  Keys: {list(items[0].keys())[:12]}")
            print(f"  To get 100: need ~{needed} raw items")
            # Show date field
            for item in items[:3]:
                for k in ("createTimeISO","createTime","publishedAt","timestamp","takenAt"):
                    if item.get(k):
                        print(f"  Date field: {k}={item[k]}")
                        break
            return


async def main():
    async with httpx.AsyncClient(
        base_url="https://api.apify.com/v2",
        timeout=httpx.Timeout(60.0, connect=15.0),
    ) as client:
        await run_and_check(client,
            "socialscrapers/tiktok-scraper",
            {"hashtags": HASHTAGS, "maxItems": 200},
            "socialscrapers/tiktok-scraper ($0.15/1K)")

        await run_and_check(client,
            "get-leads/all-in-one-tiktok-scraper",
            {"hashtags": HASHTAGS, "resultsPerPage": 50, "maxProfilesPerQuery": 20},
            "get-leads/all-in-one-tiktok-scraper (clockworks drop-in)")

asyncio.run(main())
