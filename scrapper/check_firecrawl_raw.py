"""
Dump the full raw Firecrawl response to see every field available.
"""
import asyncio
import json
import httpx

FIRECRAWL_API_KEY = "fc-5039476c5857495ea4e67a8e4c902e12"

async def search(query, domain):
    async with httpx.AsyncClient(base_url="https://api.firecrawl.dev/v2", timeout=60) as client:
        r = await client.post(
            "/search",
            headers={"Authorization": f"Bearer {FIRECRAWL_API_KEY}"},
            json={
                "query": query,
                "limit": 5,
                "sources": [{"type": "web", "tbs": "sbd:1,qdr:w"}],
                "includeDomains": [domain],
                "scrapeOptions": {"formats": [{"type": "markdown"}]},
            },
        )
        print(f"\n{'='*60}")
        print(f"Query: {query}")
        print(f"HTTP: {r.status_code}")
        payload = r.json()
        # Print top-level keys
        print("Top-level keys:", list(payload.keys()) if isinstance(payload, dict) else type(payload))
        data = payload.get("data") if isinstance(payload, dict) else None
        if isinstance(data, dict):
            print("data keys:", list(data.keys()))
        results = data.get("web") if isinstance(data, dict) else (data if isinstance(data, list) else None)
        # Maybe results are directly in data as a list?
        if results is None and isinstance(payload.get("data"), list):
            results = payload["data"]
        if not results:
            # Try direct list
            if isinstance(payload, list):
                results = payload
        if not results:
            print("Full response:")
            print(json.dumps(payload, indent=2, default=str)[:3000])
            return
        print(f"Results: {len(results)}")
        for i, item in enumerate(results[:3]):
            print(f"\n--- Result {i+1} ---")
            print(json.dumps(item, indent=2, default=str)[:3000])

async def main():
    await search("trending tiktok lifestyle philippines site:tiktok.com/video", "tiktok.com")
    await search("trending instagram reels lifestyle site:instagram.com/reel", "instagram.com")

asyncio.run(main())
