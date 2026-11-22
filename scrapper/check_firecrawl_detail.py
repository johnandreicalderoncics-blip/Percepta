"""
Detailed per-result breakdown of what Firecrawl returns and why each passes or fails.
"""
import asyncio
import re
from datetime import UTC, datetime, timedelta
from urllib.parse import urlparse

import httpx

from percepta.firecrawl import (
    _INSTAGRAM_POST_ID,
    _TIKTOK_VIDEO_ID,
    _timestamp_from_instagram_shortcode,
    _timestamp_from_tiktok_id,
)

FIRECRAWL_API_KEY = "fc-5039476c5857495ea4e67a8e4c902e12"
LOOKBACK_DAYS = 7

PLATFORMS = [
    {
        "name": "tiktok",
        "query": "trending tiktok lifestyle business philippines",
        "domain": "tiktok.com",
        "id_pattern": _TIKTOK_VIDEO_ID,
        "decode_ts": _timestamp_from_tiktok_id,
    },
    {
        "name": "instagram_reels",
        "query": "trending instagram reels lifestyle business philippines",
        "domain": "instagram.com",
        "id_pattern": _INSTAGRAM_POST_ID,
        "decode_ts": _timestamp_from_instagram_shortcode,
    },
]


async def main():
    now = datetime.now(UTC)
    cutoff = now - timedelta(days=LOOKBACK_DAYS)

    async with httpx.AsyncClient(base_url="https://api.firecrawl.dev/v2", timeout=60) as client:
        for plat in PLATFORMS:
            r = await client.post(
                "/search",
                headers={"Authorization": f"Bearer {FIRECRAWL_API_KEY}"},
                json={
                    "query": plat["query"],
                    "limit": 10,
                    "sources": [{"type": "web", "tbs": "sbd:1,qdr:w"}],
                    "includeDomains": [plat["domain"]],
                    "scrapeOptions": {"formats": [{"type": "markdown"}]},
                },
            )
            results = r.json().get("data", {}).get("web", [])
            print(f"\n{'='*60}")
            print(f"{plat['name']}  ({len(results)} results)  window: {cutoff.date()} -> {now.date()}")
            print(f"{'='*60}")

            for i, item in enumerate(results):
                url = item.get("url", "")
                hostname = (urlparse(url).hostname or "").lower()
                domain = plat["domain"]
                domain_ok = hostname == domain or hostname.endswith(f".{domain}")
                match = plat["id_pattern"].search(url) if domain_ok else None
                post_id = match.group(1) if match else None

                ts = plat["decode_ts"](post_id) if post_id else None
                in_window = (cutoff <= ts <= now) if ts else False

                reasons = []
                if not domain_ok:
                    reasons.append(f"wrong domain ({hostname})")
                if domain_ok and not post_id:
                    reasons.append("URL has no post/video ID")
                if post_id and ts is None:
                    reasons.append("ID timestamp decode failed")
                if post_id and ts and not in_window:
                    reasons.append(f"date {ts.date()} outside window")

                verdict = "PASS" if (domain_ok and post_id and in_window) else f"SKIP ({'; '.join(reasons)})"
                print(f"  [{i+1}] {verdict}")
                print(f"       {url}")
                if ts:
                    print(f"       decoded date: {ts.date()}")

asyncio.run(main())
