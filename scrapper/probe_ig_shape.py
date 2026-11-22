import asyncio, httpx, json
from urllib.parse import quote
from datetime import UTC, datetime, timedelta
from percepta.models import Platform, normalize_post

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"
NOW = datetime.now(UTC)
CUTOFF = NOW - timedelta(days=7)

async def main():
    async with httpx.AsyncClient(base_url="https://api.apify.com/v2", timeout=30) as client:
        # Fetch items from the run we just did: Z9f6c4j23IPAEa1pO
        ds_id = quote("cBelFjekluH8gEerz", safe="")  # from that run
        # Actually fetch by run ID
        r = await client.get(
            "/actor-runs/Z9f6c4j23IPAEa1pO",
            headers={"Authorization": f"Bearer {TOKEN}"},
        )
        ds_id = quote(r.json()["data"]["defaultDatasetId"], safe="")
        r2 = await client.get(
            f"/datasets/{ds_id}/items",
            params={"format": "json", "clean": "true", "limit": "10"},
            headers={"Authorization": f"Bearer {TOKEN}"},
        )
        items = r2.json()

    print(f"Fetched {len(items)} items")
    accepted = 0
    for item in items:
        post = normalize_post(item, Platform.INSTAGRAM_REELS, now=NOW, lookback_days=7)
        status = "ACCEPT" if post else "REJECT"
        if post:
            accepted += 1
            print(f"  {status}  id={post.post_id}  date={post.published_at.date()}"
                  f"  audio={post.audio_title!r}  hashtags={post.hashtags[:3]}")
        else:
            # Show why rejected
            pid = item.get("id") or item.get("shortCode") or "?"
            ts = item.get("timestamp") or item.get("takenAt") or "no-date"
            print(f"  {status}  id={pid}  timestamp={ts}")

    print(f"\n{accepted}/{len(items)} accepted by normalize_post")

asyncio.run(main())
