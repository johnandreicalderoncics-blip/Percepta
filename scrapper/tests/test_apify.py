from datetime import UTC, datetime
from dataclasses import replace

import httpx
import pytest

from percepta.apify import ApifyClient, ApifyError, IncompleteSampleError
from percepta.config import Settings
from percepta.models import Platform


NOW = datetime(2026, 10, 19, 12, tzinfo=UTC)


def settings(**overrides):
    values = {
        "APIFY_API_TOKEN": "test-token",
        "APIFY_TIKTOK_ACTOR_ID": "maintainer/tiktok-scraper",
        "APIFY_TIKTOK_INPUT_JSON": '{"searchQueries":["food"]}',
    }
    values.update(overrides)
    return replace(Settings.from_env(values), daily_sample_size=3)


def make_handler(dataset):
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.method == "POST":
            return httpx.Response(201, json={"data": {"id": "run-1"}})
        if request.url.path.endswith("/actor-runs/run-1"):
            return httpx.Response(
                200,
                json={
                    "data": {
                        "status": "SUCCEEDED",
                        "defaultDatasetId": "dataset-1",
                    }
                },
            )
        return httpx.Response(200, json=dataset)

    return requests, handler


def dataset(count):
    return [
        {
            "id": f"post-{index}",
            "createTimeISO": "2026-10-18T12:00:00Z",
            "text": f"Weekend cooking plans #{index}",
            "musicMeta": {"musicName": "Original sound"},
        }
        for index in range(count)
    ]


@pytest.mark.asyncio
async def test_apify_adapter_runs_actor_and_normalizes_sample():
    requests, handler = make_handler(dataset(3))
    client = httpx.AsyncClient(
        base_url="https://api.apify.com/v2", transport=httpx.MockTransport(handler)
    )
    apify = ApifyClient(settings(), http_client=client, poll_interval=0)

    posts = await apify.collect(Platform.TIKTOK, now=NOW)

    assert len(posts) == 3
    assert posts[0].audio_title == "Original sound"
    assert posts[0].hashtags == ("0",)
    assert posts[0].keywords
    assert requests[0].url.raw_path.decode() == (
        "/v2/acts/maintainer%2Ftiktok-scraper/runs?waitForFinish=0"
    )
    assert requests[0].headers["Authorization"] == "Bearer test-token"
    assert requests[0].read() == b'{"searchQueries":["food"]}'
    await client.aclose()


@pytest.mark.asyncio
async def test_short_apify_dataset_fails_instead_of_publishing_partial_sample():
    _, handler = make_handler(dataset(2))
    client = httpx.AsyncClient(
        base_url="https://api.apify.com/v2", transport=httpx.MockTransport(handler)
    )
    apify = ApifyClient(settings(), http_client=client, poll_interval=0)

    with pytest.raises(IncompleteSampleError, match="expected 3 eligible posts"):
        await apify.collect(Platform.TIKTOK, now=NOW)
    await client.aclose()


@pytest.mark.asyncio
async def test_actor_failure_is_reported():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            return httpx.Response(201, json={"data": {"id": "run-1"}})
        return httpx.Response(
            200,
            json={"data": {"status": "FAILED", "statusMessage": "actor crashed"}},
        )

    client = httpx.AsyncClient(
        base_url="https://api.apify.com/v2", transport=httpx.MockTransport(handler)
    )
    apify = ApifyClient(settings(), http_client=client, poll_interval=0)
    with pytest.raises(ApifyError, match="actor crashed"):
        await apify.collect(Platform.TIKTOK, now=NOW)
    await client.aclose()
