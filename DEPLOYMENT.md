# Deploying Percepta

Four parts, one Supabase database. The server and engine run together in Docker
Compose on an OVHcloud VPS; collection runs on GitHub Actions; the website on
Cloudflare.

| Folder | What it is | Host | Public? |
|---|---|---|---|
| `percepta-react/` | React (Vite) frontend + Cloudflare Worker that proxies `/api/*` | Cloudflare Workers | Yes |
| `server/` | Express API: auth, sessions, uploads, admin | VPS container `express` | Only through Caddy |
| `engine/` | Python FastAPI: Whisper, EasyOCR, Grok, Platform Fit Score | VPS container `engine` | No — internal only |
| `deploy/` | Caddyfile, Compose file, provisioning and update scripts | the VPS | — |
| `engine/` (job) | Daily trend collection | GitHub Actions schedule (free) | No |

```
browser ──► Cloudflare Worker ──/api/*──► Caddy (TLS) ──► express ──► Supabase
                    │                                       │
             static React build                             └──► engine ──► Supabase, xAI Grok

GitHub Actions, daily 23:00 PHT ──► trend collection ──► Apify ──► Supabase
```

Nothing runs on a team member's PC. The site works with every laptop switched off.

## Session inactivity

After five minutes without pointer, keyboard, touch, or wheel activity, the
frontend calls `/api/auth/logout`, clears the in-memory session, and returns to
the login page. Activity is synchronized between open tabs where
`BroadcastChannel` is supported. This signs the user out; it does not clear the
browser's general HTTP cache. A full browser refresh also signs out and returns
to the login page; normal in-app navigation is unaffected.

## 1. Supabase

Run the SQL files in `engine/supabase/migrations/` in filename order, then
`server/migrations/001_user_approval_status.sql` and
`server/migrations/002_admin_audit_log.sql` and
`server/migrations/003_pending_registration.sql` and
`server/migrations/004_registration_resend_cooldown.sql` in filename order.

Before `202611220001_...`, enable **pg_cron** under Database → Extensions. That
migration adds the `transcript` and `onscreen_text` columns and schedules the
nightly raw-post purge.

Migrations must be run by a Supabase database administrator in the SQL Editor;
the service-role REST key cannot execute them. The Supabase CLI is **not**
initialised for this project — there is no `config.toml`, and because the
migrations were applied by hand, `supabase db push` would try to re-run all of
them. Several are not idempotent. Use the SQL Editor.

## 2. The VPS

An OVHcloud VPS-1 in Sydney, `139.99.239.139`, reachable as
`api.percepta.fun`. Key-only SSH:

```bash
ssh -i "$USERPROFILE/.ssh/percepta_vps" ubuntu@139.99.239.139
```

Three containers, defined in `deploy/docker-compose.yml`:

- **caddy** — the only service with published ports. Terminates TLS with an
  automatically renewed Let's Encrypt certificate and proxies `/api/*` to
  `express:3001`. Anything else returns 404; the frontend lives on the Worker.
- **express** — the Node API. Reaches the engine at `http://engine:8000`.
- **engine** — FastAPI with Whisper and EasyOCR. `expose`d, never published, so
  it is unreachable from the internet. Capped at `mem_limit: 2800m` on the 4 GB
  box so a runaway analysis is killed rather than taking Caddy down with it.

### First-time provisioning

```bash
bash deploy/setup-01-harden.sh    # SSH hardening, firewall, unattended upgrades
bash deploy/setup-02-docker.sh    # Docker engine and compose plugin
```

Then copy `deploy/.env.example` to `deploy/.env` on the box and fill it in. The
real `.env` is gitignored and exists only on the VPS — keep a copy somewhere
safe, because nothing else holds those values.

### Updating

From the repository root **on your own machine** (the box has no git checkout
and no Node; `update.sh` builds locally, ships a tarball and rebuilds):

```bash
bash deploy/update.sh engine     # or: server | web | all
```

Docker's layer cache makes a code-only engine change take seconds rather than
re-installing PyTorch.

## 3. Cloudflare

`percepta-react/wrangler.jsonc` sets `vars.API_ORIGIN` to the VPS. It is baked
in at deploy time, so changing the file does nothing until you redeploy:

```bash
cd percepta-react && npm ci && npm run build && npx wrangler deploy
```

The deploy output prints the binding back — check it says the VPS URL. Uploads
go through the Worker, so Cloudflare's 100 MB request limit is also the app's
upload limit.

The public frontend domain is `blingify.percepta.fun`. Add it as a Custom
Domain for the `percepta` Worker in Cloudflare Workers & Pages, and make sure
the domain's DNS is managed by Cloudflare. The API hostname is
`api.percepta.fun`, a DNS-only A record pointing to the VPS. Set
`CADDY_HOSTNAME=api.percepta.fun` and
`ALLOWED_ORIGIN=https://blingify.percepta.fun` in `deploy/.env`. Do not set
`API_ORIGIN` to the frontend domain; it should be `https://api.percepta.fun`.
Restart Caddy after changing its hostname, and redeploy the Worker after
changing `API_ORIGIN`.

To confirm which backend is live, call `/api/health` through the site and
compare `uptimeSeconds` with the VPS directly. Railway
(`percepta-production-8fea.up.railway.app`) remains deployed as a rollback
target: switch `API_ORIGIN` back and redeploy.

## 4. Daily trend collection on GitHub Actions (free)

`.github/workflows/daily-collection.yml` runs `python -m percepta.daily` every
day at 23:00 PHT (15:00 UTC). This is a **separate code path from the VPS** — it
runs the engine source from the repository, so collection fixes only take effect
once they are pushed, not when the VPS is updated.

In **Settings → Secrets and variables → Actions**:

- **Secrets:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `APIFY_API_TOKEN`,
  `APIFY_TIKTOK_INPUT_JSON`, `APIFY_INSTAGRAM_URLS_JSON`.
- **Variables:** `APIFY_TIKTOK_ACTOR_ID`, `APIFY_INSTAGRAM_ACTOR_ID`,
  `APIFY_INSTAGRAM_RESULTS_LIMIT`, and the thresholds (defaults 100 / 5 / 2 / 3 / 2).

Paste secrets carefully: a trailing newline in a value makes `httpx` reject the
header outright (`Illegal header value`).

Run it once by hand: **Actions → Daily trend collection → Run workflow**. One
successful run per platform per day; a second that day is refused by the
database.

## 5. Local development

```bash
cd engine && python -m venv .venv && .venv/bin/pip install -e '.[dev]' && .venv/bin/uvicorn percepta.api:app --port 8000
```

```bash
cd server && npm ci && npm run dev
```

```bash
cd percepta-react && npm ci && npm run dev
```

Whisper and EasyOCR are only installed in the Docker image. To run `/analyze`
locally, also `pip install -e '.[media]'` and install ffmpeg.

## Tests

```bash
cd server && npm test
```

```bash
cd engine && .venv/bin/pytest
```
