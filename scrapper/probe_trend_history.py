import httpx
import asyncio
from collections import Counter
from percepta.config import Settings


async def main():
    settings = Settings.from_env()
    url, key = settings.require_supabase()
    async with httpx.AsyncClient(base_url=f"{url}/rest/v1", timeout=30) as client:
        headers = {"apikey": key, "Authorization": f"Bearer {key}"}

        # Total rows
        r = await client.get(
            "/trend_history?select=history_id",
            headers={**headers, "Prefer": "count=exact", "Range": "0-0"},
        )
        print(f"Total rows: {r.headers.get('content-range')}")

        # Breakdown by run_id
        r2 = await client.get(
            "/trend_history?select=run_id", headers=headers
        )
        counts = Counter(row["run_id"] for row in r2.json())
        for run_id, count in counts.items():
            print(f"  run_id={run_id}  rows={count}")

        # Category names
        r4 = await client.get("/metadata_category?select=category_id,name", headers=headers)
        cats = {row["category_id"]: row["name"] for row in r4.json()}

        # Rows by category
        r5 = await client.get("/trend_history?select=category_id", headers=headers)
        cat_counts = Counter(
            cats.get(row["category_id"], row["category_id"]) for row in r5.json()
        )
        print(f"\nRows by category:")
        for cat, count in sorted(cat_counts.items()):
            print(f"  {cat}: {count}")

        # Ranked (active) rows sample
        r3 = await client.get(
            "/trend_history?rank=not.is.null&select=category_id,value,count,tgr,rank&order=rank.asc&limit=20",
            headers=headers,
        )
        ranked = r3.json()
        print(f"\nTop ranked entries: {len(ranked)}")
        for row in ranked:
            cat = cats.get(row["category_id"], "?")
            print(f"  rank={row['rank']}  [{cat}]  {row['value']}  count={row['count']}  tgr={row['tgr']}")

        # Rows with NULL rank (non-trending frequencies)
        r6 = await client.get(
            "/trend_history?rank=is.null&select=history_id",
            headers={**headers, "Prefer": "count=exact", "Range": "0-0"},
        )
        print(f"\nNull-rank rows (below threshold): {r6.headers.get('content-range')}")

        # TGR stats
        r7 = await client.get(
            "/trend_history?rank=not.is.null&tgr=not.is.null&select=tgr&order=tgr.desc&limit=5",
            headers=headers,
        )
        print(f"\nTop TGR values:")
        for row in r7.json():
            print(f"  tgr={row['tgr']}")

        r8 = await client.get(
            "/trend_history?rank=not.is.null&tgr=is.null&select=history_id",
            headers={**headers, "Prefer": "count=exact", "Range": "0-0"},
        )
        print(f"Null TGR (new/first-day): {r8.headers.get('content-range')}")


asyncio.run(main())
