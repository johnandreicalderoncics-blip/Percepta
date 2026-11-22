"""
Check what keyword-related fields each actor returns in the raw data,
and what normalize_post extracts as keywords.
"""
import asyncio, httpx, json
from urllib.parse import quote
from datetime import UTC, datetime, timedelta
from percepta.models import Platform, normalize_post

TOKEN = "apify_api_AqJOugNXQLgmEQKaCUOvsioZJgt0Mh3R3msf"
NOW = datetime.now(UTC)

async def check_dataset(client, dataset_id, platform, label):
    ds_id = quote(dataset_id, safe="")
    r = await client.get(
        f"/datasets/{ds_id}/items",
        params={"format": "json", "clean": "true", "limit": "5"},
        headers={"Authorization": f"Bearer {TOKEN}"},
    )
    items = r.json()
    print(f"\n{'='*60}")
    print(f"{label} — {len(items)} items")
    for item in items[:3]:
        # Show raw keyword-related fields
        kw_fields = {k: v for k, v in item.items()
                     if any(x in k.lower() for x in ("keyword","tag","hashtag","caption","text","desc"))}
        print(f"\n  Raw keyword fields: {json.dumps(kw_fields, default=str)[:400]}")
        post = normalize_post(item, platform, now=NOW, lookback_days=7)
        if post:
            print(f"  Normalized keywords: {post.keywords}")
            print(f"  Normalized hashtags: {post.hashtags}")
            print(f"  Caption snippet:     {post.caption[:80]!r}")
        else:
            print("  Post rejected by normalize_post")

async def main():
    async with httpx.AsyncClient(
        base_url="https://api.apify.com/v2",
        timeout=httpx.Timeout(30.0),
    ) as client:
        # Use the most recent successful run datasets
        # TikTok: last run was UugOjJMImBgAWnTQG
        r = await client.get("/actor-runs/UugOjJMImBgAWnTQG",
                             headers={"Authorization": f"Bearer {TOKEN}"})
        tt_ds = r.json()["data"]["defaultDatasetId"]
        await check_dataset(client, tt_ds, Platform.TIKTOK, "TikTok (kaitoeasyapi)")

        # Instagram: last run was e2V7g5R3QLIBWRpNc
        r = await client.get("/actor-runs/e2V7g5R3QLIBWRpNc",
                             headers={"Authorization": f"Bearer {TOKEN}"})
        ig_ds = r.json()["data"]["defaultDatasetId"]
        await check_dataset(client, ig_ds, Platform.INSTAGRAM_REELS, "Instagram (apify/instagram-scraper)")

asyncio.run(main())
