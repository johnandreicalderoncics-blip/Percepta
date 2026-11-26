import argparse
import asyncio
import csv
import sys
from collections import defaultdict
from datetime import date

import httpx

from percepta.config import Settings

THRESHOLDS = (2, 3, 5, 7)


async def fetch(client, path, params):
    rows, offset = [], 0
    while True:
        response = await client.get(path, params={**params, "offset": offset, "limit": 1000})
        response.raise_for_status()
        page = response.json()
        rows.extend(page)
        if len(page) < 1000:
            return rows
        offset += 1000


def stable(count, prior, daily_min, minimum, min_days):
    if count < daily_min:
        return False
    if count >= minimum:
        return True
    present = 1 + sum(1 for value in prior if value > 0)
    return present >= min_days and count + sum(prior) >= minimum


async def main(start: date, end: date, out) -> None:
    settings = Settings.from_env()
    url, key = settings.require_supabase()
    headers = {"apikey": key, "Authorization": f"Bearer {key}"}
    async with httpx.AsyncClient(base_url=f"{url}/rest/v1", headers=headers, timeout=60) as client:
        platforms = {r["platform_id"]: r["name"] for r in await fetch(client, "/platform", {"select": "platform_id,name"})}
        categories = {r["category_id"]: r["name"].lower() for r in await fetch(client, "/metadata_category", {"select": "category_id,name"})}
        runs = await fetch(client, "/collection_run", {
            "select": "run_id,platform_id,run_date,sample_size",
            "status": "eq.successful",
            "and": f"(run_date.gte.{start.isoformat()},run_date.lte.{end.isoformat()})",
            "order": "run_date.asc",
        })
        history = await fetch(client, "/trend_history", {
            "select": "run_id,category_id,value,count,rank",
            "run_id": f"in.({','.join(r['run_id'] for r in runs)})",
        }) if runs else []

    by_run = defaultdict(list)
    for row in history:
        by_run[row["run_id"]].append(row)

    per_platform_days = defaultdict(list)
    for run in runs:
        per_platform_days[run["platform_id"]].append(run)

    writer = csv.writer(out)
    writer.writerow(["date", "platform", "category", "sample_size", "active_filled_of_10",
                     *[f"eligible_at_{t}_single_day" for t in THRESHOLDS],
                     "eligible_2_per_day_plus_stability"])
    for platform_id, day_runs in per_platform_days.items():
        counts_by_day = []
        for run in day_runs:
            day_counts = defaultdict(dict)
            for row in by_run[run["run_id"]]:
                cat = categories.get(row["category_id"], "?")
                per_hundred = row["count"] / max(run["sample_size"], 1) * 100
                day_counts[cat][row["value"].casefold()] = per_hundred
            counts_by_day.append(day_counts)

        for index, run in enumerate(day_runs):
            prior_days = counts_by_day[max(0, index - (settings.stability_window_days - 1)):index][::-1]
            for cat in ("audio", "hashtag", "keyword"):
                rows = [r for r in by_run[run["run_id"]] if categories.get(r["category_id"]) == cat]
                filled = sum(1 for r in rows if r["rank"] is not None)
                single = [min(10, sum(1 for r in rows if r["count"] >= t)) for t in THRESHOLDS]
                stab = sum(
                    1 for r in rows
                    if stable(
                        r["count"],
                        [d.get(cat, {}).get(r["value"].casefold(), 0.0) for d in prior_days],
                        settings.daily_min_occurrences,
                        settings.min_trend_occurrences,
                        settings.stability_min_days,
                    )
                )
                writer.writerow([run["run_date"], platforms.get(platform_id, platform_id), cat,
                                 run["sample_size"], filled, *single, min(10, stab)])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Top-10 fill rate and threshold sensitivity per day, platform and category.")
    parser.add_argument("--from", dest="start", type=date.fromisoformat, required=True)
    parser.add_argument("--to", dest="end", type=date.fromisoformat, default=date.today())
    parser.add_argument("--out", help="CSV file to write (default: print)")
    args = parser.parse_args()
    if args.out:
        with open(args.out, "w", newline="", encoding="utf-8") as handle:
            asyncio.run(main(args.start, args.end, handle))
        print(f"Wrote {args.out}")
    else:
        asyncio.run(main(args.start, args.end, sys.stdout))
