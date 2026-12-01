# Changelog

## Unreleased (2026-11-22)

### Scope alignment (Chapter 1 scope)
- Engine: Whisper speech-to-text and EasyOCR on-screen text (`engine/src/percepta/extract.py`, `POST /analyze`). Video files are deleted after extraction.
- Engine: Grok classifies content category and sentiment.
- Recommendations: code selects candidates from the active trend table ordered by TGR; Grok only judges relevance and writes title, caption and feedback; hashtags are stripped from titles and captions. Fixes items being saved with random `history_id`s.
- Nightly pg_cron purge of raw collected posts.
- Registration requires privacy-notice consent (RA 10173). OTP valid 10 minutes, resend endpoint, optional email delivery via Resend.

### Fixes from the test report
- `validateStatus` error lists valid values; `requireAdmin` message is "Admin access required".
- Tests for login and session blocking by account status and for `PATCH /api/admin/users/:id`.
- Admin header: Refresh trends action (starts a real collection run), server uptime from `/api/admin/health`.
- Admin nav: hamburger icon on mobile; health panel shows real API, database and engine checks.
- Analytics page with real data; admin Settings removed from navigation (not in the approved scope).
- Loading, empty and error states; Trends page no longer crashes on new trends with no TGR.

### Front end
- New design system in one stylesheet; Tailwind removed. New login, register, upload and results screens.

### Deployment
- `scrapper/` renamed to `engine/`; Dockerfile and `railway.json` per service; `DEPLOYMENT.md`.

### Active trend ranking

- TGR now orders the top 10 instead of gating entry. Eligible items that are no
  longer growing (TGR zero or negative) fill the ranked slots that `New` and
  growing items leave empty, ordered worst-last, so the ranks above them never
  move. Previously any item present the day before with a TGR of zero or below
  was discarded, which half-defeated the stability rule: an item appearing the
  same number of times on consecutive days has a TGR of exactly zero.
  Configurable through `INCLUDE_NON_GROWING_TRENDS` (default true); set it to
  false to restore the earlier behaviour.
- Trends carry one of four trajectories: `New`, `Growing`, `Steady`,
  `Declining`. The Trend Monitor, the admin Trend database and the video results
  page show the trajectory beside the TGR instead of labelling everything
  `Growing`. Recommendation reasons no longer describe a declining trend as
  "rising".
- Recommendation candidates are ordered by published rank rather than by TGR
  directly, so a declining trend cannot outrank a `New` one in the pool.
- The admin Trend database no longer presents ten as always achievable: a short
  column is marked as such, and the "Ranking uncertain" badge now works on
  columns with fewer than ten items instead of being silently disabled.

### Trend eligibility (Chapter 3)
- An item is eligible only if it appears at least 2 times in the day's 100-post sample AND either 5+ times that day, or on 2 of the last 3 days with 5+ occurrences in total (stability filter). Configurable: `MIN_TREND_OCCURRENCES`, `DAILY_MIN_OCCURRENCES`, `STABILITY_WINDOW_DAYS`, `STABILITY_MIN_DAYS`.
- Admin Trend database marks items whose Wilson 95% interval overlaps the last ranked item as "Ranking uncertain".
- `engine/scripts/fill_rate_report.py` exports Top-10 fill rate and threshold sensitivity (2/3/5/7 and the stability rule) per day, platform and category for Chapter 4.

### Deferred
- Admin audit trail (who changed which account and when). Not in the approved scope; account changes are not logged yet.
