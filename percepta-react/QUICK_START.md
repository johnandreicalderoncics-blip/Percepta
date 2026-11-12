# Percepta Quick Start

## Prerequisites

- Node.js 20 or newer
- Python 3.11 or newer
- A Supabase project with the Percepta application schema

The browser calls the Express API. Supabase service credentials and the
Python scorer key belong in server-side environment files only; the frontend
does not need Supabase environment variables.

## Configure services

1. Copy `server/.env.example` to `server/.env` and set the Supabase project URL
   and server-only service-role key.
2. Follow [the Supabase setup guide](./SUPABASE_SETUP.md) to check the database
   prerequisites and apply the additive trend-engine migration.
3. Configure the Python service using [`../../scrapper/README.md`](../../scrapper/README.md).
   Set the same scorer key in the Python and Express environments.

## Start locally

From the Percepta repository root, start Express in one terminal:

```powershell
cd server
npm install
npm run dev
```

Start the React development server in another terminal:

```powershell
cd percepta-react
npm install
npm run dev
```

Start the Python scoring API in another terminal:

```powershell
cd ..\scrapper
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
Copy-Item .env.example .env
uvicorn percepta.api:app --host 127.0.0.1 --port 8000
```

Set the required values in each `.env` before using Supabase-backed features.
The daily trend collector is a separate scheduled job; follow the Python
service guide and check provider pricing before enabling it.

## Verify

- Open the Vite URL printed by `npm run dev`.
- Register and sign in; in development, Express can expose verification codes
  when `DEV_EXPOSE_OTP=true`.
- Check the Trends page after a successful collection run.
- Try video scoring after applying the trend-engine migration and configuring
  matching scorer API keys in Python and Express.
