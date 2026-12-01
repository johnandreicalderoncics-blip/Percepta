"""Ranking impact of INCLUDE_NON_GROWING_TRENDS, per day, platform and category.

Read-only. Reconstructs both candidate sets from `trend_history`, which stores a
TGR for every frequency row and a rank for the ones that ranked:

  excluded  the rows that rank today (rank is not null)
  included  those plus eligible rows whose TGR is zero or negative, ordered
            worst-last and capped at the same 10 per category

The delta is how many slots the flag fills. It does NOT report Platform Fit
Score: keyword matching runs through Grok (`engine.engine.score_platform_fit`),
so a PFS distribution cannot be recomputed offline. To compare PFS, score the
same videos through the engine with the flag on and off.
"""

import argparse
import asyncio
import csv
import sys
from collections import defaultdict
from datetime import date

import httpx

from percepta.config import Settings

PAGE = 1000
CATEGORIES = ("audio", "hashtag", "keyword")
LIMIT_PER_CATEGORY = 10


async def fetch(client, path, params):
    rows, offset = [], 0
    while True:
        response = await client.get(path, params={**params, "offset": offset, "limit": PAGE})
        response.raise_for_status()
        page = response.json()
        rows.extend(page)
        if len(page) < PAGE:
            return rows
        offset += PAGE


def eligible(count, per_hundred, prior, *, daily_min, minimum, min_days):
    """Mirror of percepta.engine.is_eligible for the reconstructed history."""
    if count < daily_min:
        return False
    if count >= minimum:
        return True
    days_present = 1 + sum(1 for value in prior if value > 0)
    return days_present >= min_days and per_hundred + sum(prior) >= minimum


async def load(settings, start: date, end: date):
    url, key = settings.require_supabase()
    headers = {"apikey": key, "Authorization": f"Bearer {key}"}
    async with httpx.AsyncClient(base_url=f"{url}/rest/v1", headers=headers, timeout=60) as client:
        platforms = {
            row["platform_id"]: row["name"]
            for row in await fetch(client, "/platform", {"select": "platform_id,name"})
        }
        categories = {
            row["category_id"]: row["name"].lower()
            for row in await fetch(client, "/metadata_category", {"select": "category_id,name"})
        }
        runs = await fetch(client, "/collection_run", {
            "select": "run_id,platform_id,run_date,sample_size",
            "status": "eq.successful",
            "and": f"(run_date.gte.{start.isoformat()},run_date.lte.{end.isoformat()})",
            "order": "run_date.asc",
        })
        history = await fetch(client, "/trend_history", {
            "select": "run_id,category_id,value,count,tgr,rank",
            "run_id": f"in.({','.join(run['run_id'] for run in runs)})",
        }) if runs else []
    return platforms, categories, runs, history


def report(settings, platforms, categories, runs, history, out) -> None:
    by_run = defaultdict(list)
    for row in history:
        by_run[row["run_id"]].append(row)

    runs_by_platform = defaultdict(list)
    for run in runs:
        runs_by_platform[run["platform_id"]].append(run)

    writer = csv.writer(out)
    writer.writerow([
        "date", "platform", "category", "sample_size",
        "ranked_excluded", "ranked_included", "slots_filled", "worst_tgr_included",
    ])

    for platform_id, platform_runs in runs_by_platform.items():
        rates_by_day = []
        for run in platform_runs:
            day = defaultdict(dict)
            for row in by_run[run["run_id"]]:
                category = categories.get(row["category_id"], "?")
                day[category][row["value"].casefold()] = (
                    row["count"] / max(run["sample_size"], 1) * 100
                )
            rates_by_day.append(day)

        for index, run in enumerate(platform_runs):
            window = settings.stability_window_days - 1
            prior_days = rates_by_day[max(0, index - window):index][::-1]
            for category in CATEGORIES:
                rows = [
                    row for row in by_run[run["run_id"]]
                    if categories.get(row["category_id"]) == category
                ]
                excluded = [row for row in rows if row["rank"] is not None]

                # Rows that are eligible but held back only by a TGR of zero or below.
                fillers = []
                for row in rows:
                    if row["rank"] is not None or row["tgr"] is None or row["tgr"] > 0:
                        continue
                    per_hundred = row["count"] / max(run["sample_size"], 1) * 100
                    prior = [
                        day.get(category, {}).get(row["value"].casefold(), 0.0)
                        for day in prior_days
                    ]
                    if eligible(
                        row["count"], per_hundred, prior,
                        daily_min=settings.daily_min_occurrences,
                        minimum=settings.min_trend_occurrences,
                        min_days=settings.stability_min_days,
                    ):
                        fillers.append(row)

                fillers.sort(key=lambda row: (-row["tgr"], -row["count"], row["value"]))
                room = max(0, LIMIT_PER_CATEGORY - len(excluded))
                admitted = fillers[:room]
                writer.writerow([
                    run["run_date"], platforms.get(platform_id, platform_id), category,
                    run["sample_size"], len(excluded), len(excluded) + len(admitted),
                    len(admitted),
                    f"{admitted[-1]['tgr']:.1f}" if admitted else "",
                ])


async def main(start: date, end: date, out) -> None:
    settings = Settings.from_env()
    report(settings, *await load(settings, start, end), out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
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
