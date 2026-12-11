import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://fake.local';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
process.env.SESSION_SECRET = 'test-session-secret-'.padEnd(64, 'x');
process.env.BCRYPT_ROUNDS = '4';

const { createApp } = await import('../src/app.js');
const { getConfig } = await import('../src/env.js');
const { setDbForTests } = await import('../src/db.js');
const { hashPassword } = await import('../src/auth/passwords.js');
const { createFakeDb } = await import('./helpers/fakeDb.js');

const USER = '22222222-2222-4222-8222-222222222222';
const PASSWORD = 'Secret123';
const TIKTOK = 'tt-platform-id';

let server;
let base;
let cookie;

before(async () => {
  const hash = await hashPassword(PASSWORD);
  setDbForTests(
    createFakeDb({
      user_account: [
        {
          user_id: USER,
          name: 'Creator',
          email: 'user@test.ph',
          password_hash: hash,
          role: 'user',
          status: 'active',
          consent_at: null,
        },
      ],
      auth_token: [],
      platform: [
        { platform_id: TIKTOK, name: 'TikTok' },
        { platform_id: 'ig-platform-id', name: 'Instagram Reels' },
        { platform_id: 'yt-platform-id', name: 'YouTube' },
      ],
      collection_run: [
        { run_id: 'run-today', platform_id: TIKTOK, run_date: '2026-12-11', sample_size: 100, status: 'successful' },
        { run_id: 'run-older', platform_id: TIKTOK, run_date: '2026-12-09', sample_size: 50, status: 'successful' },
      ],
      // Shaped like the active_trend_pool view: the latest run takes rank 1,
      // an earlier run fills rank 2 and keeps its own sample size.
      active_trend_pool: [
        {
          history_id: 'today-hashtag',
          run_id: 'run-today',
          platform_id: TIKTOK,
          value: '#adobo',
          count: 18,
          tgr: 22.5,
          rank: 1,
          run_rank: 1,
          category_name: 'hashtag',
          sample_size: 100,
          last_seen_on: '2026-12-11',
          is_carried_over: false,
        },
        {
          history_id: 'carried-hashtag',
          run_id: 'run-older',
          platform_id: TIKTOK,
          value: '#merienda',
          count: 9,
          tgr: null,
          rank: 2,
          run_rank: 4,
          category_name: 'hashtag',
          sample_size: 50,
          last_seen_on: '2026-12-09',
          is_carried_over: true,
        },
      ],
    })
  );
  server = createApp(getConfig()).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'user@test.ph', password: PASSWORD }),
  });
  cookie = res.headers.get('set-cookie').split(';')[0];
});

after(() => server.close());

test('GET /api/trends serves the pool, carry-overs included', async () => {
  const res = await fetch(`${base}/trends`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const { platforms } = await res.json();

  assert.deepEqual(platforms.map(({ name }) => name), ['Instagram Reels', 'TikTok']);
  const tiktok = platforms.find(({ id }) => id === TIKTOK);
  assert.equal(tiktok.run.run_date, '2026-12-11');
  assert.deepEqual(tiktok.hashtag.map(({ value }) => value), ['#adobo', '#merienda']);
  assert.equal(tiktok.hashtag[0].status, 'Growing');
  assert.equal(tiktok.hashtag[0].isCarriedOver, false);

  const carried = tiktok.hashtag[1];
  assert.equal(carried.status, 'New');
  assert.equal(carried.isCarriedOver, true);
  assert.equal(carried.lastSeenOn, '2026-12-09');
  // Its own run sampled 50 posts, not the 100 of the run in the header.
  assert.equal(carried.sampleSize, 50);

  // A platform with no pooled rows still comes back with empty groups.
  const instagram = platforms.find(({ id }) => id === 'ig-platform-id');
  assert.deepEqual([instagram.audio, instagram.hashtag, instagram.keyword], [[], [], []]);
});

test('GET /api/trends needs a session', async () => {
  const res = await fetch(`${base}/trends`);
  assert.equal(res.status, 401);
});
