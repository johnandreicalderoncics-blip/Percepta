import asyncio, httpx, json

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Origin": "https://ads.tiktok.com",
    "Referer": "https://ads.tiktok.com/",
    "agw-js-conv": "str",
}

async def probe(client, label, url, params=None):
    try:
        r = await client.get(url, headers=HEADERS, params=params)
        print(f"\n{label}")
        print(f"  HTTP {r.status_code}  {r.url}")
        if r.status_code == 200:
            try:
                d = r.json()
                print("  keys:", list(d.keys())[:10])
                print("  sample:", json.dumps(d, default=str)[:500])
            except Exception:
                print("  body:", r.text[:300])
        else:
            print("  body:", r.text[:200])
    except Exception as exc:
        print(f"\n{label}  ERROR: {exc}")

async def main():
    async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
        base = "https://ads.us.tiktok.com/CreativeOne/Report"

        # Overview - check last week timestamp
        await probe(client, "Overview", f"{base}/GetTopContentsOverview")

        # Videos endpoint (from the article)
        await probe(client, "Videos", f"{base}/CreativeCenterGetTopContentsList", {
            "countryCode": "US", "contentLabelIDs": "",
            "orderByMetric": 1, "organicOnly": "false",
            "periodDimension": 3, "page": 1, "limit": 20,
        })

        # Try hashtag on the new base
        await probe(client, "Hashtags new base", f"{base}/CreativeCenterGetHashtagList", {
            "countryCode": "PH", "period": 7, "page": 1, "limit": 20,
        })

        # Try without country restriction
        await probe(client, "Hashtags no country", f"{base}/CreativeCenterGetHashtagList", {
            "period": 7, "page": 1, "limit": 20,
        })

        # Try sounds/music
        await probe(client, "Music new base", f"{base}/CreativeCenterGetMusicList", {
            "countryCode": "PH", "period": 7, "page": 1, "limit": 20,
        })

asyncio.run(main())
