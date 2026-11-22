"""
Probe: memo23/instagram-hashtag-scraper
Runs 3 hashtags, dumps raw shape, then runs through normalize_post.
"""
import asyncio
import json
import time
from datetime import UTC, datetime, timedelta
from urllib.parse import quote

import httpx
from percepta.config import Settings
from percepta.models import Platform, normalize_post

NOW = datetime.now(UTC)

async def main():
    settings = Settings.from_env()
    token = settings.apify_api_token
    actor_id = "memo23/instagram-hashtag-scraper"
    encoded = quote(actor_id, safe="")
    headers = {"Authorization": f"Bearer {token}"}

    run_input = {
        "hashtags": ["handmade", "smallbusiness", "craft"],
        "resultsType": "recent",
        "maxPostsPerHashtag": 10,
        "onlyVideos": True,
        "includeAudio": True,
    }

    print(f"Input: {json.dumps(run_input, indent=2)}")

    async with httpx.AsyncClient(
        base_url="https://api.apify.com/v2",
        timeout=httpx.Timeout(60.0, connect=15.0),
    ) as client:
        r = await client.post(
            f"/acts/{encoded}/runs",
            params={"waitForFinish": "0"},
            headers=headers,
            json=run_input,
        )
        if r.status_code >= 400:
            print(f"START FAILED {r.status_code}: {r.text[:300]}")
            return
        run_id = r.json()["data"]["id"]
        print(f"\nRun ID: {run_id}")

        deadline = time.monotonic() + 300
        while time.monotonic() < deadline:
            await asyncio.sleep(5)
            r2 = await client.get(
                f"/actor-runs/{quote(run_id, safe='')}",
                headers=headers,
            )
            data = r2.json()["data"]
            status = data["status"]
            print(f"  status: {status}")
            if status in ("SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"):
                if status != "SUCCEEDED":
                    print(f"  message: {data.get('statusMessage')}")
                    return
                ds_id = quote(data["defaultDatasetId"], safe="")
                r3 = await client.get(
                    f"/datasets/{ds_id}/items",
                    params={"format": "json", "clean": "true", "limit": "50"},
                    headers=headers,
                )
                items = r3.json()
                print(f"\nRaw items returned: {len(items)}")
                if not items:
                    print("No items in dataset.")
                    return

                print("\n--- First item keys ---")
                print(list(items[0].keys()))
                print("\n--- First item (truncated) ---")
                print(json.dumps(items[0], indent=2, default=str)[:2000])

                print("\n--- normalize_post results ---")
                accepted = 0
                for item in items:
                    post = normalize_post(item, Platform.INSTAGRAM_REELS, now=NOW, lookback_days=7)
                    if post:
                        accepted += 1
                        print(f"  ACCEPT  id={post.post_id}  date={post.published_at.date()}  audio={post.audio_title!r}  hashtags={post.hashtags[:3]}")
                    else:
                        pid = item.get("postId") or item.get("shortCode") or item.get("id") or "?"
                        ts = item.get("takenAt") or item.get("timestamp") or "no-date"
                        err = item.get("error") or ""
                        print(f"  REJECT  id={pid}  timestamp={ts}  {err}")
                print(f"\n{accepted}/{len(items)} accepted")
                return

asyncio.run(main())
