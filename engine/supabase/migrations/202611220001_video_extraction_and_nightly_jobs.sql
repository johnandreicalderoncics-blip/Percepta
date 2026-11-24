-- Text extracted from uploaded videos (Whisper transcript, EasyOCR on-screen
-- text). The video file itself is never stored.
alter table public.video
    add column if not exists transcript text,
    add column if not exists onscreen_text text;

-- Nightly maintenance with pg_cron (enable "pg_cron" under Database >
-- Extensions in Supabase first). Raw collected rows are purged; trend history
-- and active trends are kept and rebuilt by the daily collection run.
create extension if not exists pg_cron;

-- Idempotent: unschedule first so re-running the migration is safe.
select cron.unschedule(jobid) from cron.job where jobname = 'percepta-purge-raw-posts';
select cron.schedule(
    'percepta-purge-raw-posts',
    '15 16 * * *', -- 00:15 Asia/Manila
    $job$delete from public.trend_engine_raw_posts where staged_at < now() - interval '1 day'$job$
);
