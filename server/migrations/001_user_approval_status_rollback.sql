-- Rollback for 001_user_approval_status.sql.
-- Run only after all pending/rejected/disabled accounts have been handled.

ALTER TABLE user_account
  DROP CONSTRAINT IF EXISTS user_account_status_check;

ALTER TABLE user_account
  DROP COLUMN IF EXISTS status;
