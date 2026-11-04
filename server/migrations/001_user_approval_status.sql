-- User approval workflow.
-- Existing accounts remain active; public registrations are assigned pending
-- by the API after this migration is applied.

ALTER TABLE user_account
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

UPDATE user_account
SET status = 'active'
WHERE status IS NULL;

ALTER TABLE user_account
  ALTER COLUMN status SET DEFAULT 'active',
  ALTER COLUMN status SET NOT NULL;

ALTER TABLE user_account
  DROP CONSTRAINT IF EXISTS user_account_status_check;

ALTER TABLE user_account
  ADD CONSTRAINT user_account_status_check
  CHECK (status IN ('pending', 'active', 'disabled', 'rejected'));
