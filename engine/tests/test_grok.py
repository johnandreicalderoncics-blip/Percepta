import json

import httpx
import pytest

from percepta.config import Settings, SettingsError
from percepta.grok import GrokError, GrokKeywordMatcher


def configured_settings():
    return Settings.from_env({"XAI_API_KEY": "test-key"})


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("content", "expected"),
    [
        ('{"matching_indices":[1]}', True),
        ('{"matching_indices":[]}', False),
    ],
)
async def test_grok_keyword_judgment_parses_candidate_indices(content, expected):
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": content}}]},
        )

    client = httpx.AsyncClient(
        base_url="https://api.x.ai/v1",
        transport=httpx.MockTransport(handler),
    )
    matcher = GrokKeywordMatcher(configured_settings(), http_client=client)

    assert await matcher.matches_any(
        "meal prep", ["cooking tips", "meal planning"]
    ) is expected
    assert requests[0].url.path == "/v1/chat/completions"
    request_payload = json.loads(requests[0].content)
    user_payload = json.loads(request_payload["messages"][1]["content"])
    assert user_payload == {
        "video_keyword": "meal prep",
        "candidate_trends": ["cooking tips", "meal planning"],
    }
    assert requests[0].headers["Authorization"] == "Bearer test-key"
    await client.aclose()


@pytest.mark.asyncio
async def test_grok_missing_credentials_and_malformed_response_are_not_silent():
    matcher = GrokKeywordMatcher(Settings.from_env({}))
    with pytest.raises(SettingsError, match="XAI_API_KEY"):
        await matcher.matches_any("meal prep", ["meal planning"])
    await matcher.aclose()

    client = httpx.AsyncClient(
        base_url="https://api.x.ai/v1",
        transport=httpx.MockTransport(
            lambda request: httpx.Response(
                200,
                json={
                    "choices": [{"message": {"content": '{"matching_indices":[4]}'}}]
                },
            )
        ),
    )
    matcher = GrokKeywordMatcher(configured_settings(), http_client=client)
    with pytest.raises(GrokError, match="invalid matching trend indices"):
        await matcher.matches_any("meal prep", ["meal planning"])
    await client.aclose()
