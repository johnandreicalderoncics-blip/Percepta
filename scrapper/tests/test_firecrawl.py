from dataclasses import replace
from datetime import UTC, datetime

import httpx
import pytest

from percepta.apify import IncompleteSampleError
from percepta.config import Settings
from percepta.firecrawl import FirecrawlClient
from percepta.models import Platform


NOW = datetime(2026, 11, 8, 12, tzinfo=UTC)


def settings(**overrides):
    values = {
        "FIRECRAWL_API_KEY": "test-firecrawl-key",
        "FIRECRAWL_TIKTOK_QUERY": "recent cooking trends",
        "FIRECRAWL_INSTAGRAM_QUERY": "recent cooking reels",
    }
    values.update(overrides)
    return replace(Settings.from_env(values), daily_sample_size=2)


@pytest.mark.asyncio
async def test_firecrawl_maps_recent_social_results_to_posts():
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "web": [
                        {
                            "url": f"https://www.tiktok.com/@creator/video/{index}",
                            "title": f"Cooking trend #{index}",
                            "description": "easy meal recipe",
                            "metadata": {"publishedTime": "2026-11-07T10:00:00Z"},
                        }
                        for index in (1, 2)
                    ]
                },
            },
        )

    client = httpx.AsyncClient(
        base_url="https://api.firecrawl.dev/v2",
        transport=httpx.MockTransport(handler),
    )
    collector = FirecrawlClient(settings(), http_client=client)

    posts = await collector.collect(Platform.TIKTOK, now=NOW)

    assert len(posts) == 2
    assert {post.post_id for post in posts} == {"1", "2"}
    assert posts[0].hashtags
    assert requests[0].headers["Authorization"] == "Bearer test-firecrawl-key"
    assert requests[0].read() == (
        b'{"query":"recent cooking trends","limit":2,'
        b'"sources":[{"type":"web","tbs":"sbd:1,qdr:w"}],'
        b'"includeDomains":["tiktok.com"],'
        b'"scrapeOptions":{"formats":[{"type":"markdown"}]}}'
    )
    await client.aclose()


@pytest.mark.asyncio
async def test_firecrawl_rejects_results_without_publish_dates_or_valid_ids():
    client = httpx.AsyncClient(
        base_url="https://api.firecrawl.dev/v2",
        transport=httpx.MockTransport(
            lambda _: httpx.Response(
                200,
                json={
                    "success": True,
                    "data": {
                        "web": [
                            {
                                "url": "https://www.tiktok.com/@creator/video/1",
                                "description": "No date",
                            },
                            {
                                "url": "https://example.com/not-a-post",
                                "publishedDate": "2026-11-07",
                            },
                        ]
                    },
                },
            )
        ),
    )
    collector = FirecrawlClient(settings(), http_client=client)

    with pytest.raises(IncompleteSampleError, match="expected 2 eligible posts, received 0"):
        await collector.collect(Platform.TIKTOK, now=NOW)
    await client.aclose()


def test_firecrawl_settings_are_required_per_platform():
    with pytest.raises(ValueError, match="FIRECRAWL_API_KEY"):
        Settings.from_env({}).require_firecrawl("tiktok")

    config = Settings.from_env({"FIRECRAWL_API_KEY": "key"})
    with pytest.raises(ValueError, match="FIRECRAWL_TIKTOK_QUERY"):
        config.require_firecrawl("tiktok")
