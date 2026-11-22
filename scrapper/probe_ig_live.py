import asyncio, httpx, time
from urllib.parse import quote
from datetime import UTC, datetime, timedelta
from percepta.config import Settings
from percepta.models import Platform, normalize_post

NOW = datetime.now(UTC)
CUTOFF = NOW - timedelta(days=7)

async def main():
    settings = Settings.from_env()
    token, actor_id, urls = settings.require_apify("instagram_reels")
    encoded = quote(actor_id, safe="")

    async with httpx.AsyncClient(
        base_url="https://api.apify.com/v2",
        timeout=httpx.Timeout(60.0, connect=15.0),
    ) as client:
        r = await client.post(
            f"/acts/{encoded}/runs",
            params={"waitForFinish": "0"},
            headers={"Authorization": f"Bearer {token}"},
            json={
                "directUrls": list(urls),
                "resultsType": "posts",
                "resultsLimit": settings.apify_instagram_results_limit,
                "addParentData": False,
            },
        )
        if r.status_code >= 400:
            print(f"START FAILED {r.status_code}: {r.text[:200]}")
            return
        run_id = r.json()["data"]["id"]
        print(f"Run: {run_id}")
        print(f"Hashtags: {[u.split('/tags/')[1].rstrip('/') for u in urls]}")
        print(f"Results per URL: {settings.apify_instagram_results_limit}")
        print(f"Window: {CUTOFF.date()} → {NOW.date()}")

        deadline = time.monotonic() + 300
        while time.monotonic() < deadline:
            await asyncio.sleep(4)
            r2 = await client.get(f"/actor-runs/{run_id}", headers={"Authorization": f"Bearer {token}"})
            d = r2.json()["data"]
            if d["status"] in ("SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"):
                print(f"Status: {d['status']}")
                if d["status"] != "SUCCEEDED":
                    return
                ds_id = quote(d["defaultDatasetId"], safe="")
                r3 = await client.get(
                    f"/datasets/{ds_id}/items",
                    params={"format": "json", "clean": "true", "limit": "2000"},
                    headers={"Authorization": f"Bearer {token}"},
                )
                items = r3.json()
                accepted = []
                for item in items:
                    post = normalize_post(item, Platform.INSTAGRAM_REELS, now=NOW, lookback_days=7)
                    if post:
                        accepted.append(post)

                rate = len(accepted) / len(items) if items else 0
                print(f"\nfetched={len(items)}  in_window={len(accepted)}  yield={rate:.0%}")
                print(f"Enough for {settings.daily_sample_size} samples: {'YES' if len(accepted) >= settings.daily_sample_size else f'NO — short by {settings.daily_sample_size - len(accepted)}'}")

                if accepted:
                    print(f"\nSample posts:")
                    for post in accepted[:3]:
                        print(f"  id={post.post_id}  date={post.published_at.date()}")
                        print(f"  hashtags={post.hashtags[:4]}")
                        print(f"  keywords={post.keywords[:4]}")
                        print(f"  audio={post.audio_title!r}")
                return

asyncio.run(main())
