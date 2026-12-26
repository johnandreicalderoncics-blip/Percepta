ALTER TABLE public.pending_registration
  ADD COLUMN IF NOT EXISTS resend_available_at TIMESTAMPTZ NOT NULL DEFAULT now();
