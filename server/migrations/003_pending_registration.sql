CREATE TABLE IF NOT EXISTS public.pending_registration (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  token_expires_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pending_registration_expires_at_idx
  ON public.pending_registration (expires_at);

ALTER TABLE public.pending_registration ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.pending_registration FROM anon, authenticated;
GRANT ALL ON public.pending_registration TO service_role;

CREATE EXTENSION IF NOT EXISTS pg_cron;

SELECT cron.unschedule(jobid)
  FROM cron.job
 WHERE jobname = 'percepta-purge-pending-registrations';

SELECT cron.schedule(
  'percepta-purge-pending-registrations',
  '*/15 * * * *',
  $job$DELETE FROM public.pending_registration WHERE expires_at < now()$job$
);
