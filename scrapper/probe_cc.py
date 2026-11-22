import asyncio, httpx, json, re

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
}

CANDIDATES = [
    # Current known paths (2024-era)
    "https://ads.tiktok.com/creative-center/api/v1/trends/hashtag/list?period=7&country_code=PH&page=1&limit=20&sort_by=popular",
    "https://ads.tiktok.com/creative-center/api/v1/trends/music/list?period=7&country_code=PH&page=1&limit=20&sort_by=popular",
    # Versioned variants
    "https://ads.tiktok.com/creative-center/api/v2/trends/hashtag/list?period=7&country_code=PH&page=1&limit=20",
    "https://ads.tiktok.com/creative-center/api/v2/trends/music/list?period=7&country_code=PH&page=1&limit=20",
    # Without country filter
    "https://ads.tiktok.com/creative-center/api/v1/trends/hashtag/list?period=7&page=1&limit=10",
    # Different base path
    "https://ads.tiktok.com/api/v1/trends/hashtag/list?period=7&country_code=PH&page=1&limit=10",
    # Business API
    "https://business-api.tiktok.com/portal/api/v1.0/creative_center/trends/hashtag/?period=7&country_code=PH",
]

async def main():
    async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
        for url in CANDIDATES:
            try:
                r = await client.get(url, headers=HEADERS)
                print(f"HTTP {r.status_code}  {url[:90]}")
                if r.status_code == 200:
                    try:
                        d = r.json()
                        print("  keys:", list(d.keys())[:8])
                        print("  sample:", json.dumps(d, default=str)[:400])
                    except Exception:
                        print("  body:", r.text[:200])
            except Exception as exc:
                print(f"ERROR  {url[:60]}  {exc}")

asyncio.run(main())
