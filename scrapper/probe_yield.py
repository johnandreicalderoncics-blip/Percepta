"""
Quick yield check: how many in-window posts do 3 business hashtags produce
on Instagram at resultsLimit=35, and 3 keywords on TikTok at maxItems=220?
Uses the already-collected datasets from earlier runs to avoid spending credits.
"""
import asyncio, httpx, time
from urllib.parse import quote
from datetime import UTC, datetime, timedelta
from percepta.models import Platform, normalize_post

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"
NOW = datetime.now(UTC)
CUTOFF = NOW - timedelta(days=7)


async def run_and_count(client, actor_id, payload, label, platform):
    encoded = quote(actor_id, safe="")
    r = await client.post(
        f"/acts/{encoded}/runs",
        params={"waitForFinish": "0"},
        headers={"Authorization": f"Bearer {TOKEN}"},
        json=payload,
    )
    if r.status_code >= 400:
        print(f"{label}: START FAILED {r.status_code}: {r.text[:200]}")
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
                if normalize_post(item, platform, now=NOW, lookback_days=7)
            )
            rate = accepted / len(items) if items else 0
            needed = int(100 / rate) if rate > 0 else 9999
            print(f"{label}: fetched={len(items)}  in_window={accepted}  "
                  f"yield={rate:.0%}  need_fetched_for_100={needed}")
            return


async def main():
    async with httpx.AsyncClient(
        base_url="https://api.apify.com/v2",
        timeout=httpx.Timeout(60.0, connect=15.0),
    ) as client:
        # Instagram: 3 hashtags x 35 = 105 fetched
        await run_and_count(client,
            "apify/instagram-scraper",
            {"directUrls": [
                "https://www.instagram.com/explore/tags/business/",
                "https://www.instagram.com/explore/tags/entrepreneur/",
                "https://www.instagram.com/explore/tags/smallbusiness/",
            ], "resultsType": "posts", "resultsLimit": 35, "addParentData": False},
            "Instagram 3 hashtags x 35",
            Platform.INSTAGRAM_REELS,
        )

        # TikTok: 3 keywords, maxItems=220
        await run_and_count(client,
            "kaitoeasyapi/tiktok-search-scraper",
            {"keywords": ["business", "entrepreneur", "smallbusiness"],
             "maxItems": 220, "datePosted": "this_week", "sortType": "3"},
            "TikTok 3 keywords maxItems=220",
            Platform.TIKTOK,
        )

asyncio.run(main())
