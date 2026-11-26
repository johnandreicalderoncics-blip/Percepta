# Deploying Percepta

Four parts, one Supabase database. The server runs on Railway; the engine on a team PC through ngrok; collection on GitHub Actions; the website on Cloudflare.

| Folder | What it is | Host | Public? |
|---|---|---|---|
| `percepta-react/` | React (Vite) frontend + Cloudflare Worker that proxies `/api/*` | Cloudflare Workers | Yes |
| `server/` | Express API: auth, sessions, uploads, admin | Railway service `percepta-api` | Yes (only the Worker calls it) |
| `engine/` | Python FastAPI: Whisper, EasyOCR, Grok, Platform Fit Score | Team PC + ngrok tunnel (free) | Public URL, requires API key |
| `engine/` (job) | Daily trend collection | GitHub Actions schedule (free) | No |

```
browser ──► Cloudflare Worker ──/api/*──► Express (Railway) ──► Supabase
                    │                          │
             static React build                └──► engine (team PC via ngrok) ──► Supabase, xAI Grok

GitHub Actions, daily 23:00 PHT ──► trend collection ──► Apify / Firecrawl ──► Supabase
```

## 1. Supabase

Run the SQL files in `engine/supabase/migrations/` in filename order, then `server/migrations/001_user_approval_status.sql`.
Before the last engine migration (`202611220001_...`), enable **pg_cron** under Database → Extensions. That migration adds the `transcript` and `onscreen_text` columns and schedules the nightly raw-post purge.

## 2. Engine on a team PC, reached through ngrok (free, no card)

The engine (Whisper, EasyOCR, Grok, scoring) runs on one team member's Windows PC. A free ngrok tunnel gives it a fixed public address that the Railway server calls. Video checks work only while that PC is on and the engine is running; logins, history and trends keep working without it.

**One-time setup on the engine PC**
1. Set up the engine as in section 6 (Python 3.12 `.venv`, `pip install -e ".[dev]"`, CPU PyTorch, `pip install -e ".[media]"`, ffmpeg, filled `engine\.env`).
2. Sign up at ngrok.com (no card), then in PowerShell: `winget install ngrok.ngrok`, reopen PowerShell, and `ngrok config add-authtoken <your token>`.
3. In the ngrok dashboard, open **Domains** and copy your free domain (`something.ngrok-free.app`).
4. Add it to `engine\.env`: `NGROK_DOMAIN=something.ngrok-free.app`.

**Every session**
From the `engine` folder: `powershell -ExecutionPolicy Bypass -File .\start-engine.ps1`. It opens the tunnel in a second window and starts the engine. Check `https://<NGROK_DOMAIN>/healthz` shows `{"status":"ok"}`.

The address is public but the engine refuses any request without `PERCEPTA_API_KEY`. ngrok's free plan has a monthly data allowance and every video passes through it; check the allowance on ngrok's pricing page before UAT.

## 3. Server on Railway

In the existing server service (Root Directory `server`, Watch Paths `/server/**`):

| Variable | Value |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | from Supabase → Settings → API |
| `SESSION_SECRET` | random, 48+ chars |
| `COOKIE_SECURE` | `true` |
| `NODE_ENV` | `production` |
| `ALLOWED_ORIGIN` | the Cloudflare URL |
| `TREND_SCORER_URL` | `https://<NGROK_DOMAIN>` |
| `TREND_SCORER_API_KEY` | same as `PERCEPTA_API_KEY` in the engine PC's `engine\.env` |
| `RESEND_API_KEY`, `MAIL_FROM` | needed so users receive their OTP email |

## 4. Daily trend collection on GitHub Actions (free)

The workflow `.github/workflows/daily-collection.yml` runs `python -m percepta.daily` every day at 23:00 PHT (15:00 UTC). In the GitHub repo, **Settings → Secrets and variables → Actions**:

- **Secrets:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `APIFY_API_TOKEN`, `APIFY_TIKTOK_INPUT_JSON`, `APIFY_INSTAGRAM_URLS_JSON`, and optionally `FIRECRAWL_API_KEY`.
- **Variables:** `APIFY_TIKTOK_ACTOR_ID`, `APIFY_INSTAGRAM_ACTOR_ID`, optionally `FIRECRAWL_TIKTOK_QUERY`, `FIRECRAWL_INSTAGRAM_QUERY`, and the threshold settings (defaults 100 / 5 / 2 / 3 / 2).

Run it once by hand: **Actions → Daily trend collection → Run workflow**. Runs and errors appear in the Actions tab. One successful run per platform per day; a second run that day is refused by the database.

## 5. Cloudflare

In `percepta-react/wrangler.jsonc`, set `vars.API_ORIGIN` to the percepta-api Railway URL. Then:

```bash
cd percepta-react && npm ci && npm run build && npx wrangler deploy
```

Uploads go through the Worker, so the 100 MB Cloudflare request limit is also the app's upload limit.

## 6. Local development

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
