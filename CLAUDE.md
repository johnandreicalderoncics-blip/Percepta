# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Percepta: a short-form video (TikTok / Instagram Reels) trend monitor. It collects daily trend metadata (audio, hashtags, keywords), ranks active trends, and scores a creator's video against them (Platform Fit Score), with Grok-written recommendations. It is a capstone project; scope follows the thesis "Chapter 1–3" (see `CHANGELOG.md`). The Chapter1-3 revision PDF is a revision matrix, not a UI spec.

Three apps, one Supabase Postgres database:

| Folder | Stack | Hosted on |
|---|---|---|
| `percepta-react/` | React 19 + Vite SPA, plus a Cloudflare Worker (`worker/index.js`) | Cloudflare Workers |
| `server/` | Node 22 Express API (ESM, no build step) | OVHcloud VPS, Docker container `express` behind Caddy |
| `engine/` | Python 3.11+ FastAPI package `percepta` (`src/` layout) | Same VPS, container `engine` (internal only); daily collection on GitHub Actions |

`deploy/` holds the VPS stack: `Caddyfile`, `docker-compose.yml`, provisioning scripts and `update.sh` (run from the repo root: `bash deploy/update.sh engine|server|web|all`). The real `deploy/.env` lives only on the VPS.

`scrapper/` is the old name of `engine/` (leftover file only). `.kiro/specs/` holds requirement/design docs from earlier feature work. `DEPLOYMENT.md` is the source of truth for hosting and env vars.

## Commands

Server (`server/`):
```bash
npm ci
npm run dev                                # node --watch, loads .env if present, port 3001
npm test                                   # node --test tests/*.test.js
node --test tests/trendScorer.test.js      # single file
node --test --test-name-pattern="..." tests/trends.test.js
```

Frontend (`percepta-react/`):
```bash
npm ci
npm run dev       # Vite; proxies /api -> http://localhost:3001
npm run lint      # oxlint
npm run build && npx wrangler deploy
```

Engine (`engine/`, Windows paths shown; use `.venv/bin/` elsewhere):
```powershell
python -m venv .venv; .\.venv\Scripts\python -m pip install -e ".[dev]"
.\.venv\Scripts\python -m pytest -q
.\.venv\Scripts\python -m pytest tests/test_engine.py -k "eligible"
.\.venv\Scripts\python -m uvicorn percepta.api:app --port 8000
.\.venv\Scripts\python -m percepta.daily      # one daily collection run (both platforms)
```
`POST /analyze` (Whisper + EasyOCR) additionally needs `pip install -e ".[media]"` and ffmpeg on PATH. Engine tests use mocked HTTP and never hit Apify, Grok or Supabase.

## Architecture

### Request path
```
browser ─► Cloudflare Worker ─/api/*─► Caddy (VPS) ─► Express ─► Supabase (service role)
                │                                       └─► engine:8000 (X-API-Key) ─► Supabase, xAI Grok
         static dist/ (SPA fallback)
GitHub Actions cron ─► python -m percepta.daily ─► Apify ─► Supabase
```
- The browser only ever calls same-origin `/api/*` (`src/lib/api.js`, `credentials: 'include'`). In dev Vite proxies it; in prod the Worker forwards it to `API_ORIGIN` in `wrangler.jsonc`. No Supabase keys exist in the frontend. The anon role has no grants, so all DB access goes through Express or the engine using the service-role key.
- Uploads stream through the Worker, so Cloudflare's 100 MB request limit is the upload limit.

### Server (`server/src`)
- `app.js` builds the Express app (`createApp`), `index.js` starts it. Routes are mounted under `/api`: `auth`, `reference` (platforms/categories), `trends`, `insights` (dashboard/recommendations), `videos`, `admin`.
- Auth is custom, not Supabase Auth: bcrypt passwords (`auth/passwords.js`), a signed `percepta_session` cookie (`auth/sessions.js`), OTP codes for verify/reset (`auth/tokens.js`, emailed via Resend in `mailer.js`; with `DEV_EXPOSE_OTP=true` and non-production, the code is returned in the response). Users have role `admin`/`user` and an approval status that gates login (`server/migrations/001_user_approval_status.sql`).
- `middleware/originCheck.js` is the CSRF guard: non-GET requests whose Origin differs from `ALLOWED_ORIGIN` (or the Host) get a 403. This is why the Vite proxy keeps `changeOrigin` off.
- Throw `ApiError(status, message, details?)` from `http.js`; the error handler in `app.js` turns it into `{ error, details }` JSON, which the frontend's `ApiError` reads.
- `trendScorer.js` is the only engine client (`/fit-score`, `/analyze`, `/collect`). It validates engine responses strictly. In production `TREND_SCORER_URL` is `http://engine:8000` (the compose network).
- Tests swap the Supabase client with `setDbForTests(createFakeDb({...tables}))` (`tests/helpers/fakeDb.js`), an in-memory query-builder fake. Extend the fake when a route uses a new Supabase call.

### Engine (`engine/src/percepta`)
- `api.py`: FastAPI `create_app()` with `/healthz`, `/collect` + `/collect/status` (admin "Refresh trends"), `/analyze` (video file → transcript + on-screen text via `extract.py`, then Grok category/sentiment, then recommendations; the file is deleted afterwards), `/fit-score`. Everything except `/healthz` requires `X-API-Key == PERCEPTA_API_KEY` and is disabled when that key is unset.
- Daily pipeline: `daily.py` → `pipeline.run_daily_collection` → `collector.FailoverCollector` (currently Apify only; `firecrawl.py` exists but is not wired in, despite the engine README) → `engine.compute_daily_frequencies` / `is_eligible` / `rank_active_trends` → `supabase.py` publishes through a single RPC transaction. `pipeline.py` defines `Collector` / `TrendRepository` Protocols, and tests inject fakes through them.
- `config.Settings.from_env()` is the single place env vars are parsed and validated.
- `models.py` normalizes posts (IDs, dates, audio, hashtags, caption keywords).
- `grok.py`: the xAI Grok client (not Groq). `recommendations.py`: candidate trends are chosen in code from the active-trend table ordered by TGR; Grok only judges relevance and writes title/caption/feedback; hashtags are stripped from its text.

### Domain rules (the parts that are easy to break)
- Engagement fields (views/likes/etc.) are discarded and never enter any score.
- TGR = `((cur_rel - prev_rel) / (prev_rel + 1)) * 100`, with frequency normalized per 100 sampled posts. No previous day, or a zero previous frequency, means `New` with no number. TGR orders the ranked list but does not gate entry: `New` first, then growing, then non-growing (TGR zero or negative) worst-last, so non-growing items only fill slots the others leave empty. Set `INCLUDE_NON_GROWING_TRENDS=false` to rank only `New` and growing items. Up to 10 per category, and fewer when fewer items are eligible.
- The **active trend pool** is what everything reads: `active_trend_pool` (view) and `get_active_trend_pool` (RPC), from `engine/supabase/migrations/202612110001_active_trend_pool.sql`. It merges the last **3 successful runs** per platform (runs, not calendar days), deduplicates on `(platform, category, value)` keeping the most recent run's row, and cuts to the same 10 per category. Every row from the latest run sorts ahead of every carried-over row, so when a category fills all 10 the pool equals that run's snapshot and carry-overs only fill empty slots. A carried-over row keeps the metrics of the run where it last ranked and exposes `last_seen_on` / `is_carried_over`; `rank` is the pool rank and `run_rank` the one its own run published. It is a read model: the daily publish, `rank_active_trends` and per-run `rank` are unchanged, and the window is a constant in that migration, not an env var. `active_trend` still exists and still means "what one run published".
- Eligibility: ≥ `DAILY_MIN_OCCURRENCES` today AND (≥ `MIN_TREND_OCCURRENCES` today OR present on `STABILITY_MIN_DAYS` of the last `STABILITY_WINDOW_DAYS` days with ≥ `MIN_TREND_OCCURRENCES` in total).
- PFS = matched / unique video elements × 100, over 1 audio, ≤5 hashtags and ≤5 keywords, deduplicated per category. Needs ≥3 elements. Audio and hashtags use exact normalized match; keywords are matched by Grok, and a Grok error fails the score rather than counting as a miss. Only the latest score per video+platform is kept.
- A run must collect exactly `DAILY_SAMPLE_SIZE` eligible posts (from the last 7 days); otherwise the run is marked incomplete/failed and active trends are left untouched. The DB allows one successful run per platform per day. Trend history is append-only (same-day refreshes append a new snapshot).

### Database
- Migrations live in `engine/supabase/migrations/` (apply in filename order), then `server/migrations/`. The latest engine migration requires the `pg_cron` extension (nightly raw-post purge).
- The publish RPC re-checks frequencies, TGR and New flags against history and rejects mismatches. If you change scoring math in Python, update the SQL to match.
- RLS is on and only `service_role` is granted access. `video.user_id` is `ON DELETE RESTRICT` (admins can't delete users who have videos).

### Frontend (`percepta-react/src`)
- Routes are in `App.jsx`: public auth pages; `ProtectedRoute` + `MainLayout` for user pages; `AdminProtectedRoute` + `AdminLayout` for `/admin/*`. Session state is in `contexts/AuthContext.jsx` (from `/api/auth/me`).
- All API calls are in `lib/api.js`. Use `hooks/useApiQuery.js` for loading, error and empty states.
- Plain CSS design system in a single file, `styles/index.css` (Tailwind was removed). Plain JSX, no TypeScript.

## Gotchas
- The workflow cron `0 16 * * *` is 00:00 PHT, but `DEPLOYMENT.md` says 23:00 PHT / 15:00 UTC. Check which one is intended before changing either.
- Instagram input is `APIFY_INSTAGRAM_URLS_JSON` (a JSON array) in code, `.env.example` and CI. The engine README's `APIFY_INSTAGRAM_INPUT_JSON` is outdated.
- `engine/scripts/dev/probe_*.py` / `check_*.py` are throwaway live-API probes, not tests.
- Leave changes unstaged and uncommitted; the user reviews and commits themselves.
