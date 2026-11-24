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

### Deferred
- Admin audit trail (who changed which account and when). Not in the approved scope; account changes are not logged yet.
