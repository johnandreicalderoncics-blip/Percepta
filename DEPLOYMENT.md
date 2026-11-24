# Deploying Percepta

Three services, one Supabase database.

| Folder | What it is | Host | Public? |
|---|---|---|---|
| `percepta-react/` | React (Vite) frontend + Cloudflare Worker that proxies `/api/*` | Cloudflare Workers | Yes |
| `server/` | Express API: auth, sessions, uploads, admin | Railway service `percepta-api` | Yes (only the Worker calls it) |
| `engine/` | Python FastAPI: Whisper, EasyOCR, Grok, Platform Fit Score, trend collection | Railway service `percepta-engine` (+ cron) | No, private network only |

```
browser ──► Cloudflare Worker ──/api/*──► Express (Railway) ──► Supabase
                    │                          │
             static React build                └──► engine (Railway private) ──► Supabase, xAI Grok, Apify, Firecrawl
```

## 1. Supabase

Run the SQL files in `engine/supabase/migrations/` in filename order, then `server/migrations/001_user_approval_status.sql`.
Before the last engine migration (`202611220001_...`), enable **pg_cron** under Database → Extensions. That migration adds the `transcript` and `onscreen_text` columns and schedules the nightly raw-post purge.

## 2. Railway

Create one project with three services from this repository. In each service's **Settings → Source → Root Directory**, set the folder; Railway then picks up that folder's `railway.json`.

**percepta-engine** (root `engine`). Builds from `engine/Dockerfile`, about 2 GB with the Whisper `small` model. Give it at least 2 GB RAM. Do not generate a public domain.

| Variable | Value |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | from Supabase → Settings → API |
| `PERCEPTA_API_KEY` | random string, 32+ chars (same as `TREND_SCORER_API_KEY` below) |
| `XAI_API_KEY` | **xAI Grok** key from console.x.ai (starts `xai-`). A Groq key (`gsk_…`) will not work |
| `APIFY_API_TOKEN`, `APIFY_*` | see `engine/.env.example` |
| `FIRECRAWL_API_KEY` | optional fallback |
| `WHISPER_MODEL` | `small` (default) or `base` if CPU is tight |
| `PORT` | `8000` |

**percepta-collector** (root `engine`, same image). Settings → Deploy: Custom Start Command `python -m percepta.daily`, Cron Schedule `0 15 * * *` (23:00 Manila). Same variables as the engine.

**percepta-api** (root `server`). Generate a public domain.

| Variable | Value |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | same as above |
| `SESSION_SECRET` | random, 48+ chars |
| `COOKIE_SECURE` | `true` |
| `NODE_ENV` | `production` |
| `ALLOWED_ORIGIN` | the Cloudflare URL, e.g. `https://percepta.<sub>.workers.dev` |
| `TREND_SCORER_URL` | `http://percepta-engine.railway.internal:8000` |
| `TREND_SCORER_API_KEY` | same as the engine's `PERCEPTA_API_KEY` |
| `RESEND_API_KEY`, `MAIL_FROM` | needed so users receive their OTP email |

## 3. Cloudflare

In `percepta-react/wrangler.jsonc`, set `vars.API_ORIGIN` to the percepta-api Railway URL. Then:

```bash
cd percepta-react && npm ci && npm run build && npx wrangler deploy
```

Uploads go through the Worker, so the 100 MB Cloudflare request limit is also the app's upload limit.

## 4. Local development

```bash
cd engine && python -m venv .venv && .venv/bin/pip install -e '.[dev]' && .venv/bin/uvicorn percepta.api:app --port 8000
```

```bash
cd server && npm ci && npm run dev
```

```bash
cd percepta-react && npm ci && npm run dev
```

Whisper and EasyOCR are only installed in the Docker image. To run `/analyze` locally, also install `pip install -e '.[media]'` and ffmpeg.

## Tests

```bash
cd server && npm test
```

```bash
cd engine && .venv/bin/pytest
```
