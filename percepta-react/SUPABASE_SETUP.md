# Supabase Setup

Percepta accesses Supabase through its Express backend. Do not configure a
Supabase client or service credential in the browser. The previous guide used
Supabase Auth and legacy `user_profiles` / `video_analyses` tables; that does
not match the current Express-managed authentication and application schema.

## Application database

The Express API expects the Percepta application tables to exist in the
Supabase project. The trend-engine migration is additive and does not create
or repair the base application schema. Confirm the project's schema matches
the current server before applying migrations; do not run the legacy SQL from
the old setup guide.

## Trend engine

Follow the [Python service guide](../../scrapper/README.md) to verify migration
prerequisites, apply
[`202610190001_initial_trend_engine.sql`](../../scrapper/supabase/migrations/202610190001_initial_trend_engine.sql),
configure the collector, and run it. Applying the migration requires an
authorized Supabase database administrator.

## Credentials

- Put `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `server/.env` and
  `scrapper/.env` only.
- Set matching `TREND_SCORER_API_KEY` and `PERCEPTA_API_KEY` values in Express
  and Python when enabling scoring.
- Keep Apify and Grok credentials in the Python environment.
- Never commit `.env` files or place secrets in `VITE_*` variables.
