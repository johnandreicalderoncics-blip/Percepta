import asyncio, httpx, time
from urllib.parse import quote
from datetime import UTC, datetime, timedelta
from percepta.models import Platform, normalize_post

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"
NOW = datetime.now(UTC)
CUTOFF = NOW - timedelta(days=7)


async def run_and_check(client, actor_id, payload, label, platform):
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
        print(f"  START FAILED {r.status_code}: {r.text[:300]}")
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
                print("  No items returned")
                return
            accepted = [
                p for item in items
                for p in [normalize_post(item, platform, now=NOW, lookback_days=7)]
                if p is not None
            ]
            rate = len(accepted) / len(items) if items else 0
            needed = int(100 / rate) + 100 if rate > 0 else 9999
            print(f"  total={len(items)}  accepted={len(accepted)}  yield={rate:.1%}")
            print(f"  To reliably get 100 samples: fetch ~{needed} raw items")
            print(f"  Keys: {list(items[0].keys())[:15]}")
            for k in ("createTimeISO","createTime","timestamp","takenAt","publishedAt"):
                if items[0].get(k):
                    print(f"  Date field: {k} = {items[0][k]}")
                    break
            if accepted:
                p = accepted[0]
                print(f"  Sample post: id={p.post_id}  date={p.published_at.date()}"
                      f"  audio={p.audio_title!r}  hashtags={p.hashtags[:3]}")
            return


async def main():
    async with httpx.AsyncClient(
        base_url="https://api.apify.com/v2",
        timeout=httpx.Timeout(60.0, connect=15.0),
    ) as client:
        # TikTok: kaitoeasyapi/tiktok-search-scraper
        await run_and_check(client,
            "kaitoeasyapi/tiktok-search-scraper",
            {"keywords": ["lifestyle","business","food","travel","fashion",
                          "fitness","beauty","tech","entertainment","health"],
             "maxItems": 50,
             "datePosted": "this_week",
             "sortType": "latest"},
            "kaitoeasyapi/tiktok-search-scraper",
            Platform.TIKTOK,
        )

        # Instagram: apify/instagram-scraper via hashtag explore
        await run_and_check(client,
            "apify/instagram-scraper",
            {"directUrls": [
                "https://www.instagram.com/explore/tags/lifestyle/",
                "https://www.instagram.com/explore/tags/business/",
                "https://www.instagram.com/explore/tags/food/",
                "https://www.instagram.com/explore/tags/travel/",
                "https://www.instagram.com/explore/tags/fashion/",
             ],
             "resultsType": "posts",
             "resultsLimit": 50,
             "addParentData": False},
            "apify/instagram-scraper",
            Platform.INSTAGRAM_REELS,
        )

asyncio.run(main())
