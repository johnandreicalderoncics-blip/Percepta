"""
Full diagnostic of the Firecrawl collector for both platforms.
Shows raw API response, what _to_post_record produces, and why normalize_post accepts/rejects each result.
"""
import asyncio
import json
from datetime import UTC, datetime, timedelta
from urllib.parse import urlparse
import re

import httpx

FIRECRAWL_API_KEY = "fc-5039476c5857495ea4e67a8e4c902e12"
LOOKBACK_DAYS = 7

TIKTOK_VIDEO_ID = re.compile(r"/video/(\d+)")
INSTAGRAM_POST_ID = re.compile(r"/(?:p|reel|reels)/([A-Za-z0-9_-]+)")

PLATFORMS = [
    {
        "name": "tiktok",
        "query": "trending tiktok lifestyle business philippines",
        "domain": "tiktok.com",
        "id_pattern": TIKTOK_VIDEO_ID,
    },
    {
        "name": "instagram_reels",
        "query": "trending instagram reels lifestyle business philippines",
        "domain": "instagram.com",
        "id_pattern": INSTAGRAM_POST_ID,
    },
]


async def check_platform(client: httpx.AsyncClient, platform: dict, now: datetime) -> None:
    cutoff = now - timedelta(days=LOOKBACK_DAYS)
    print(f"\n{'='*60}")
    print(f"Platform: {platform['name']}")
    print(f"Query: {platform['query']}")
    print(f"Window: {cutoff.date()} → {now.date()}")
    print(f"{'='*60}")

    r = await client.post(
        "/search",
        headers={"Authorization": f"Bearer {FIRECRAWL_API_KEY}"},
        json={
            "query": platform["query"],
            "limit": 10,
            "sources": [{"type": "web", "tbs": "sbd:1,qdr:w"}],
            "includeDomains": [platform["domain"]],
            "scrapeOptions": {"formats": [{"type": "markdown"}]},
        },
    )
    print(f"HTTP status: {r.status_code}")
    payload = r.json()

    # Inspect response structure
    data = payload.get("data") if isinstance(payload, dict) else None
    results = data.get("web") if isinstance(data, dict) else None
    if not isinstance(results, list):
        print("ERROR: No web results array in response")
        print("Response keys:", list(payload.keys()) if isinstance(payload, dict) else type(payload))
        if isinstance(data, dict):
            print("data keys:", list(data.keys()))
        return

    print(f"Raw results returned: {len(results)}")

    accepted = 0
    for i, result in enumerate(results):
        url = result.get("url", "")
        hostname = (urlparse(url).hostname or "").lower()
        domain = platform["domain"]
        domain_ok = hostname == domain or hostname.endswith(f".{domain}")
        match = platform["id_pattern"].search(url) if domain_ok else None
        post_id = match.group(1) if match else None

        metadata = result.get("metadata") or {}
        published = next(
            (
                result.get(k) or metadata.get(k)
                for k in ("publishedAt", "publishedDate", "publishedTime", "date",
                          "og:published_time", "article:published_time")
                if result.get(k) or metadata.get(k)
            ),
            None,
        )

        # Try to parse the date
        date_ok = False
        parsed_date = None
        if published:
            try:
                parsed_date = datetime.fromisoformat(str(published).replace("Z", "+00:00"))
                date_ok = cutoff <= parsed_date <= now
            except ValueError:
                pass

        status_parts = []
        if not domain_ok:
            status_parts.append(f"wrong domain ({hostname})")
        if not post_id:
            status_parts.append("no post ID in URL")
        if not published:
            status_parts.append("no date field")
        elif not date_ok:
            status_parts.append(f"date out of window ({parsed_date})")

        status = "ACCEPT" if (domain_ok and post_id and date_ok) else f"REJECT ({'; '.join(status_parts)})"
        if domain_ok and post_id and date_ok:
            accepted += 1

        print(f"\n  [{i+1}] {status}")
        print(f"       url: {url[:80]}")
        print(f"       published: {published!r}  →  parsed: {parsed_date}")
        print(f"       post_id: {post_id!r}")
        all_date_keys = {k: result.get(k) or metadata.get(k) for k in
                         ("publishedAt","publishedDate","publishedTime","date",
                          "og:published_time","article:published_time",
                          "datePublished","modified","lastmod")}
        non_null = {k: v for k, v in all_date_keys.items() if v}
        if non_null:
            print(f"       date keys found: {non_null}")

    print(f"\nSummary: {accepted}/{len(results)} results would pass normalize_post")


async def main():
    now = datetime.now(UTC)
    async with httpx.AsyncClient(
        base_url="https://api.firecrawl.dev/v2",
        timeout=httpx.Timeout(60.0, connect=15.0),
    ) as client:
        for platform in PLATFORMS:
            await check_platform(client, platform, now)


asyncio.run(main())
