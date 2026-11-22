"""
Live end-to-end test of the fixed FirecrawlClient for both platforms.
"""
import asyncio
import logging
from datetime import UTC, datetime

from percepta.config import Settings
from percepta.firecrawl import FirecrawlClient
from percepta.models import Platform

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

async def main():
    settings = Settings.from_env()
    now = datetime.now(UTC)

    for platform in Platform:
        print(f"\n{'='*60}")
        print(f"Testing Firecrawl fallback for: {platform.value}")
        print(f"{'='*60}")
        client = FirecrawlClient(settings)
        try:
            posts = await client.collect(platform, now=now)
            print(f"SUCCESS — {len(posts)} posts collected")
            for post in posts:
                print(f"  id={post.post_id}  date={post.published_at.date()}  audio={post.audio_title!r}")
        except Exception as exc:
            print(f"FAILED — {type(exc).__name__}: {exc}")
        finally:
            await client.aclose()

asyncio.run(main())
