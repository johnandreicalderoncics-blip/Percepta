import argparse
import asyncio
import csv
import sys
from collections import defaultdict
from datetime import date, timedelta

import httpx

from percepta.config import Settings
from percepta.models import ElementCategory, is_generic_audio, normalize_value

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


def effective_snapshots(runs, history_rows, refreshes, refresh_rows):
    history_by_run = defaultdict(list)
    for row in history_rows:
        history_by_run[row["run_id"]].append(row)

    latest_refresh_by_run = {}
    for refresh in refreshes:
        run_id = refresh["run_id"]
        previous = latest_refresh_by_run.get(run_id)
        if previous is None or (
            refresh["refreshed_at"], refresh["refresh_id"]
        ) > (previous["refreshed_at"], previous["refresh_id"]):
            latest_refresh_by_run[run_id] = refresh

    rows_by_refresh = defaultdict(list)
    for row in refresh_rows:
        rows_by_refresh[row["refresh_id"]].append({
            "category_id": row["category_id"],
            "value": row["value"],
            "count": row["frequency"],
            "rank": row["rank"],
        })

    snapshots = {}
    for run in runs:
        refresh = latest_refresh_by_run.get(run["run_id"])
        if refresh is None:
            snapshots[run["run_id"]] = {
                "sample_size": run["sample_size"],
                "rows": history_by_run[run["run_id"]],
            }
        else:
            snapshots[run["run_id"]] = {
                "sample_size": refresh["sample_size"],
                "rows": rows_by_refresh[refresh["refresh_id"]],
            }
    return snapshots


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
    query_start = start - timedelta(days=settings.stability_window_days - 1)
    async with httpx.AsyncClient(base_url=f"{url}/rest/v1", headers=headers, timeout=60) as client:
        platforms = {r["platform_id"]: r["name"] for r in await fetch(client, "/platform", {"select": "platform_id,name"})}
        categories = {r["category_id"]: r["name"].lower() for r in await fetch(client, "/metadata_category", {"select": "category_id,name"})}
        runs = await fetch(client, "/collection_run", {
            "select": "run_id,platform_id,run_date,sample_size",
            "status": "eq.successful",
            "and": f"(run_date.gte.{query_start.isoformat()},run_date.lte.{end.isoformat()})",
            "order": "run_date.asc,platform_id.asc,run_id.asc",
        })
        history = await fetch(client, "/trend_history", {
            "select": "run_id,category_id,value,count,rank",
            "run_id": f"in.({','.join(r['run_id'] for r in runs)})",
            "order": "run_id.asc,category_id.asc,value.asc,history_id.asc",
        }) if runs else []
        refreshes = await fetch(client, "/trend_engine_snapshot_refreshes", {
            "select": "refresh_id,run_id,sample_size,refreshed_at",
            "run_id": f"in.({','.join(r['run_id'] for r in runs)})",
            "order": "run_id.asc,refreshed_at.asc,refresh_id.asc",
        }) if runs else []
        refresh_ids = [row["refresh_id"] for row in refreshes]
        refresh_rows = await fetch(client, "/trend_engine_snapshot_refresh_rows", {
            "select": "refresh_id,category_id,value,frequency,rank",
            "refresh_id": f"in.({','.join(refresh_ids)})",
            "order": "refresh_id.asc,category_id.asc,value.asc,refresh_row_id.asc",
        }) if refresh_ids else []

    snapshots = effective_snapshots(runs, history, refreshes, refresh_rows)

    per_platform_days = defaultdict(list)
    for run in runs:
        per_platform_days[run["platform_id"]].append(run)

    writer = csv.writer(out)
    writer.writerow(["date", "platform", "category", "sample_size", "active_filled_of_10",
                     *[f"eligible_at_{t}_single_day" for t in THRESHOLDS],
                     "eligible_2_per_day_plus_stability"])
    for platform_id, day_runs in per_platform_days.items():
        counts_by_date = {}
        for run in day_runs:
            day_counts = defaultdict(dict)
            snapshot = snapshots[run["run_id"]]
            for row in snapshot["rows"]:
                cat = categories.get(row["category_id"], "?")
                per_hundred = row["count"] / max(snapshot["sample_size"], 1) * 100
                category = ElementCategory(cat)
                key = normalize_value(row["value"], category)
                day_counts[cat][key] = per_hundred
            counts_by_date[date.fromisoformat(run["run_date"])] = day_counts

        for run in day_runs:
            run_date = date.fromisoformat(run["run_date"])
            if run_date < start or run_date > end:
                continue
            snapshot = snapshots[run["run_id"]]
            prior_days = [
                counts_by_date.get(run_date - timedelta(days=offset), {})
                for offset in range(1, settings.stability_window_days)
            ]
            for cat in ("audio", "hashtag", "keyword"):
                category = ElementCategory(cat)
                rows = [
                    row for row in snapshot["rows"]
                    if categories.get(row["category_id"]) == cat
                ]
                filled = sum(1 for r in rows if r["rank"] is not None)
                candidates = [
                    row for row in rows
                    if cat != "audio" or not is_generic_audio(row["value"])
                ]
                single = [
                    min(10, sum(1 for row in candidates if row["count"] >= threshold))
                    for threshold in THRESHOLDS
                ]
                stab = sum(
                    1 for r in candidates
                    if stable(
                        r["count"],
                        [
                            d.get(cat, {}).get(
                                normalize_value(r["value"], category), 0.0
                            )
                            for d in prior_days
                        ],
                        settings.daily_min_occurrences,
                        settings.min_trend_occurrences,
                        settings.stability_min_days,
                    )
                )
                writer.writerow([run["run_date"], platforms.get(platform_id, platform_id), cat,
                                 snapshot["sample_size"], filled, *single, min(10, stab)])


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
