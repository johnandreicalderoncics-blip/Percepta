import asyncio, httpx, json, time
from urllib.parse import quote
from datetime import UTC, datetime, timedelta

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"
NOW = datetime.now(UTC)
CUTOFF = NOW - timedelta(days=7)

DATE_KEYS = ("takenAt", "createTimeISO", "createTime", "publishedAt",
             "timestamp", "date", "uploadedAt", "taken_at")


def count_in_window(items):
    in_window, no_date = 0, 0
    for item in items:
        raw = next((item.get(k) for k in DATE_KEYS if item.get(k)), None)
        if not raw:
            no_date += 1
            continue
        try:
            if isinstance(raw, (int, float)):
                ts = float(raw)
                if ts > 1e10:
                    ts /= 1000
                dt = datetime.fromtimestamp(ts, UTC)
            else:
                dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
            if CUTOFF <= dt <= NOW:
                in_window += 1
        except Exception:
            no_date += 1
    return in_window, no_date


async def run_actor(client, actor_id, payload, label):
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
        print(f"  START FAILED HTTP {r.status_code}: {r.text[:200]}")
        return
    run_id = r.json()["data"]["id"]
    print(f"  Run: {run_id}")
    deadline = time.monotonic() + 300
    while time.monotonic() < deadline:
        await asyncio.sleep(3)
        r2 = await client.get(
            f"/actor-runs/{run_id}",
            headers={"Authorization": f"Bearer {TOKEN}"},
        )
        d = r2.json()["data"]
        status = d["status"]
        if status in ("SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"):
            print(f"  Status: {status}")
            if status != "SUCCEEDED":
                return
            ds_id = quote(d["defaultDatasetId"], safe="")
            r3 = await client.get(
                f"/datasets/{ds_id}/items",
                params={"format": "json", "clean": "true", "limit": "500"},
                headers={"Authorization": f"Bearer {TOKEN}"},
            )
            items = r3.json()
            if not items:
                print("  No items returned")
                return
            in_window, no_date = count_in_window(items)
            print(f"  total={len(items)}  in_window={in_window}  no_date={no_date}")
            print(f"  Keys: {list(items[0].keys())[:15]}")
            # Show a date field sample
            sample = next((items[i] for i in range(min(3, len(items)))
                           if any(items[i].get(k) for k in DATE_KEYS)), None)
            if sample:
                date_vals = {k: sample.get(k) for k in DATE_KEYS if sample.get(k)}
                print(f"  Date fields: {date_vals}")
            return


async def main():
    async with httpx.AsyncClient(
        base_url="https://api.apify.com/v2",
        timeout=httpx.Timeout(60.0, connect=15.0),
    ) as client:

        # Current primary (baseline)
        await run_actor(client,
            "memo23/instagram-reels-search-scraper",
            {"contentType": "reels_only", "englishOnly": True,
             "hashtagFeedType": "top", "includeHistorical": True,
             "maxResultsPerQuery": 150,
             "newestPostDate": NOW.strftime("%Y-%m-%d"),
             "oldestPostDate": CUTOFF.strftime("%Y-%m-%d"),
             "queries": ["lifestyle","business","food","travel","fashion",
                         "fitness","beauty","tech","entertainment","health"],
             "searchCoverage": "efficient"},
            "memo23/instagram-reels-search-scraper (current)")

        # Official Apify actor via hashtag explore
        await run_actor(client,
            "apify/instagram-scraper",
            {"directUrls": [
                "https://www.instagram.com/explore/tags/lifestyle/",
                "https://www.instagram.com/explore/tags/business/",
                "https://www.instagram.com/explore/tags/food/",
                "https://www.instagram.com/explore/tags/travel/",
                "https://www.instagram.com/explore/tags/fashion/",
             ],
             "resultsType": "posts", "resultsLimit": 30, "addParentData": False},
            "apify/instagram-scraper (official)")

        # instagram-data-api actor
        await run_actor(client,
            "instagram-data-api/instagram-reels-scraper",
            {"hashtags": ["lifestyle","business","food","travel","fashion",
                          "fitness","beauty","tech","entertainment","health"],
             "resultsLimit": 150},
            "instagram-data-api/instagram-reels-scraper")

asyncio.run(main())
