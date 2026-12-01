# Percepta Trend Engine

Backend-only Python/FastAPI service for the metadata-first short-form video trend workflow in the Percepta design.

This is the single daily trend collector and metadata scorer used by Percepta.
React and Express are JavaScript; trend collection and scoring run in Python.

## Included

- Daily Apify collection for TikTok and Instagram Reels.
- Firecrawl web-search fallback when an Apify request, actor run, or eligible sample fails.
- Normalization of post ID/date, audio title, hashtags, and keywords.
- Caption-derived keyword candidates when the actor does not provide keywords.
- Daily per-platform metadata frequencies, TGR, `New` trend handling, provisional minimum count, and top-10 ranking.
- Platform Fit Score calculation and per-metadata-category breakdown.
- Grok judgments for keyword-to-trend matches.
- Supabase migrations and an atomic snapshot-publish RPC.
- Authenticated `POST /fit-score`; the endpoint is disabled until `PERCEPTA_API_KEY` is configured.

Engagement fields (views, likes, comments, shares) are intentionally discarded and never enter TGR or PFS.

## Setup

Use Python 3.11 or newer. From this directory:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
Copy-Item .env.example .env
```

Fill `.env` locally; it is excluded from version control. Configure:

- `APIFY_API_TOKEN` and the platform actor inputs.
- Optional `FIRECRAWL_API_KEY`, `FIRECRAWL_TIKTOK_QUERY`, and
  `FIRECRAWL_INSTAGRAM_QUERY` for fallback collection.
- `SUPABASE_URL` and the server-only `SUPABASE_SERVICE_ROLE_KEY`.
- `XAI_API_KEY` for Grok keyword matching when keyword active trends exist.
- A long random `PERCEPTA_API_KEY` to enable the scoring endpoint.

The default actor IDs are `clockworks/tiktok-scraper` and `apify/instagram-scraper`. Both actors require actor-specific discovery input (for example, search queries, hashtags, or profile/Reels URLs). Copy the JSON input from each actor's Apify Console/API page into `APIFY_TIKTOK_INPUT_JSON` and `APIFY_INSTAGRAM_INPUT_JSON`. Choose seeds representative of the categories you want to monitor and configure each actor to return enough recent results. The Instagram Reels Search actor does not filter results by date, so increase its pages and use suitable queries to obtain recent Reels. The integration filters results to the last seven days and requires exactly `DAILY_SAMPLE_SIZE` unique eligible posts. Set `DAILY_SAMPLE_SIZE` from 1 to 100; it defaults to 100, and smaller values are useful for temporary testing but make trend estimates less reliable. Apify actor pricing and availability can change; check each actor's current terms and pricing before running it.

The adapters are actor-ID and input configurable. Keep each input schema matched to its chosen actor when overriding the defaults. An empty input is rejected before an actor run starts. Apify is always tried first; Firecrawl is attempted after any Apify error, including an incomplete eligible sample. Firecrawl searches only the configured platform domain and the previous week, and collection is rejected unless it can identify exactly `DAILY_SAMPLE_SIZE` unique posts with eligible publication dates. Search results may not expose enough post metadata or dates to meet this requirement; in that case the run fails rather than publishing an incomplete or mixed-source snapshot. Firecrawl requires its own API key and incurs separate usage charges.

The trend migrations reuse the existing `collection_run`, `trend_history`,
`active_trend`, `platform`, `metadata_category`, and `video` tables. They do
not delete pre-existing trend history. The initial migration writes `running`, `successful`,
`incomplete`, or `failed` to `collection_run.status`; its private
`trend_engine_run_details.run_status` uses `running`, `complete`, `incomplete`,
or `failed`. The existing `active_trend` view filters for `successful`, so the
published collection status must use that value. The live project schema has
been verified read-only: the view filters on `successful`, and the required
base columns and foreign keys are present. The migration writes
the `source` value `Apify`, updates both run records when expiring stale runs,
returns active relative frequency as a percentage of the run sample, and rejects
publication if an active candidate's frequency, relative frequency, TGR, or
new-trend flag disagrees with the run's calculated frequencies and history. It
also rejects duplicate frequency keys, frequencies outside `0..sample_size`,
more than 10 active trends per category, and active-candidate dates that differ
from the run date. An empty active-trend array is valid when no candidates meet
the configured threshold; publication then intentionally clears that platform's
previous active snapshot rather than presenting stale trends as current.
The initial migration creates the trend-engine tables and RPCs. The follow-up
`20261108120633_normalize_fit_scores.sql` links fit scores to `video` with a
UUID foreign key, stores category breakdowns in
`trend_engine_fit_score_categories`, and derives overall and per-category
scores from their matched/total counts. It backfills existing breakdown data
and refuses to proceed if a stored score references a missing video or an
unknown/invalid category. Raw staged-post metadata remains JSONB because it is
transient actor input with a variable shape.

The migrations enable RLS on the new tables, grant direct access only to
`service_role`, and restrict RPC execution to `service_role`. No
public/anonymous policies are created. Do not expose the service-role key to a
browser or mobile client. Migrations must be executed by a Supabase database
administrator; the service-role REST key used by the application cannot execute
SQL Editor migrations. The trend migrations have been applied to the configured
Supabase project.

The application schema also uses `ON DELETE RESTRICT` for
`video.user_id`, matching the admin API's behavior of refusing to delete a
user while videos remain. The `raw_trend_item` legacy table is empty, has no
external foreign-key or trigger dependencies, and was not referenced by
application code; it was removed by
`20261108121753_drop_unused_raw_trend_item.sql` after review and approval.
Fit scores intentionally keep only the latest score per video and platform;
rescoring updates that row rather than retaining score history.
The performance migration
`20261108140512_optimize_fit_score_indexes.sql` adds indexes for fit-score
foreign keys and removes a duplicate `match_result` uniqueness constraint
while preserving the equivalent constraint.

## Percepta application integration

The React upload flow sends the selected platform and saved metadata to
`POST /api/videos/:videoId/fit-score`. Express verifies that the signed-in user
owns the video, then forwards its metadata to this service. Set the same
high-entropy value (at least 32 characters) as `PERCEPTA_API_KEY` here and
`TREND_SCORER_API_KEY` in `server/.env`; set `TREND_SCORER_URL` there
to this service's URL. Never put this key in frontend variables.

The scorer persists results to `trend_engine_fit_scores` and
`trend_engine_fit_score_categories`. The video file itself is not uploaded to
this service; the current score uses supplied caption/audio/hashtag/keyword
metadata only.

## Run

Run the API:

```powershell
.\.venv\Scripts\Activate.ps1
uvicorn percepta.api:app --host 127.0.0.1 --port 8000
```

`GET /healthz` is a dependency-free health check. `POST /fit-score` requires `X-API-Key: <PERCEPTA_API_KEY>` and accepts a platform, video ID, caption, optional audio title, up to five hashtags, and up to five keywords. At least three unique metadata elements are required. Scores are persisted by platform/video ID. Do not put either this API key or the Supabase service-role key in browser/mobile code; place an authenticated server-side application in front of this API.

Run one daily collection for each platform from a scheduler configured for one UTC run per day:

```powershell
python -m percepta.daily
```

The command collects exactly `DAILY_SAMPLE_SIZE` eligible posts per platform, stages normalized metadata, reads the previous UTC day's frequencies, computes the new snapshot, and publishes through a single Supabase transaction. If either platform returns fewer than the configured number of eligible posts or a step fails, that run is marked incomplete/failed; active trends are not replaced. The setting defaults to 100 and can be lowered (no higher than 100) for temporary testing. A full day of history is required for numeric TGR. First-day items are labeled `New`; a prior zero frequency also yields `New` without a percentage.

If a successful run already exists for a platform on the current UTC date, a
repeat scheduled or manual invocation skips that platform. Failed or incomplete
runs remain retryable.

For an approved same-day refresh, `SupabaseRepository.refresh_daily_snapshot` appends a replacement frequency snapshot without deleting immutable trend history. Active-trend reads use the latest refresh for the latest successful run, and the refreshed frequencies are used as the next day's comparison baseline.

Caption keyword fallback is deterministic and lexical (common stopwords removed, candidate unigrams/bigrams ranked by frequency); it is not a transcript or semantic extraction. Actor-provided `keywords`/`topics` take precedence. PFS uses exact normalized matching for audio and hashtags, and Grok for keyword matches. Grok errors fail scoring rather than being counted as non-matches.

## Scoring and data rules

- `TGR = ((current relative frequency - previous relative frequency) / (previous relative frequency + 1)) * 100`, using frequencies normalized per 100 posts.
- Relative frequency is occurrences per 100 sampled posts. No numeric TGR is emitted when there is no prior day or the prior frequency is zero.
- TGR orders active rankings rather than gating them: `New` trends first, then growing, then non-growing (TGR zero or negative) worst-last. Non-growing items only occupy slots that `New` and growing items leave empty, so adding them never changes the ranks above. Set `INCLUDE_NON_GROWING_TRENDS=false` to exclude them, as earlier versions did.
- Generic audio labels such as “Original sound” are excluded when no artist is available; with an artist name, the combined title-and-artist value is eligible and only matches the same artist.
- The minimum trend occurrence threshold defaults to five and is configurable through `MIN_TREND_OCCURRENCES`.
- TGR and frequency select active trends; PFS does not weight or reuse TGR.
- `PFS = matched elements / unique counted video elements * 100`; one audio title, up to five hashtags, and up to five keywords are considered. Elements are deduplicated within their metadata category after normalization. Overall PFS requires at least three elements; category scores use the same formula within each populated category.
- Raw post metadata is deleted by the atomic publish RPC after the daily snapshot is committed.

## Top-10 fill-rate audit

Use the read-only report to compare the published top-10 fill count with
single-day threshold sensitivity for a date range:

```powershell
python scripts/fill_rate_report.py --from 2026-11-01 --to 2026-12-01
```

The report uses the latest append-only refresh for each collection run when one
exists, and includes the preceding stability-window days when calculating the
first requested date. Threshold-sensitivity values use the local engine
settings; the `active_filled_of_10` column is the count actually published for
that run. The report does not change trend eligibility or `DAILY_SAMPLE_SIZE`.

## Tests

```powershell
python -m pytest -q
```

The tests use deterministic fixtures and mocked HTTP transports; they do not call Apify, Grok, or the production Supabase project. A live run requires valid local credentials and actor-specific discovery inputs.
