import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://fake.local';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
process.env.SESSION_SECRET = 'test-session-secret-'.padEnd(64, 'x');
process.env.BCRYPT_ROUNDS = '4';
process.env.TREND_SCORER_URL = 'http://127.0.0.1:8000';

const { createApp } = await import('../src/app.js');
const { getConfig } = await import('../src/env.js');
const { setDbForTests } = await import('../src/db.js');
const { hashPassword } = await import('../src/auth/passwords.js');
const { createFakeDb } = await import('./helpers/fakeDb.js');

const ADMIN = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const PASSWORD = 'Secret123';
let server;
let base;
let tables;

before(async () => {
  const hash = await hashPassword(PASSWORD);
  tables = {
    user_account: [
      { user_id: ADMIN, name: 'Admin', email: 'admin@test.ph', password_hash: hash, role: 'admin', status: 'active' },
      { user_id: USER, name: 'Creator', email: 'user@test.ph', password_hash: hash, role: 'user', status: 'active' },
    ],
    platform: [
      { platform_id: 'platform-tt', name: 'TikTok' },
      { platform_id: 'platform-ig', name: 'Instagram Reels' },
    ],
    collection_run: [
      { run_id: 'run-new', platform_id: 'platform-tt', run_date: '2026-12-23', status: 'successful', sample_size: 100 },
      { run_id: 'run-old', platform_id: 'platform-ig', run_date: '2026-12-22', status: 'incomplete', sample_size: 73 },
    ],
    trend_engine_run_details: [
      { run_id: 'run-new', run_status: 'complete', started_at: '2026-12-23T01:00:00Z', completed_at: '2026-12-23T01:03:00Z' },
      { run_id: 'run-old', run_status: 'incomplete', started_at: '2026-12-22T01:00:00Z', completed_at: '2026-12-22T01:02:00Z' },
    ],
    admin_audit_log: [
      { audit_id: 'audit-old', actor_user_id: ADMIN, action: 'user.created', target_type: 'user', target_id: USER, metadata: {}, created_at: '2026-12-22T00:00:00Z' },
      { audit_id: 'audit-new', actor_user_id: ADMIN, action: 'user.updated', target_type: 'user', target_id: USER, metadata: { fields: ['status'] }, created_at: '2026-12-23T00:00:00Z' },
    ],
  };
  setDbForTests(createFakeDb(tables));
  server = createApp(getConfig()).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => server.close());

const login = async (email) => {
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  return response.headers.get('set-cookie').split(';')[0];
};

test('admin collection-runs endpoint maps platform and run detail data', async () => {
  const cookie = await login('admin@test.ph');
  const response = await fetch(`${base}/admin/collection-runs`, { headers: { cookie } });

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.runs[0].platform_name, 'TikTok');
  assert.equal(body.runs[0].run_status, 'complete');
  assert.equal(body.runs[0].sample_size, 100);
  assert.equal(body.runs[1].platform_name, 'Instagram Reels');
});

test('admin activity is newest-first, paginated, and resolves the actor', async () => {
  const cookie = await login('admin@test.ph');
  const response = await fetch(`${base}/admin/activity?page=1&limit=1`, { headers: { cookie } });

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.activities.length, 1);
  assert.equal(body.activities[0].audit_id, 'audit-new');
  assert.equal(body.activities[0].actor.name, 'Admin');
  assert.equal(body.hasMore, true);
});

test('non-admins cannot read the activity log', async () => {
  const cookie = await login('user@test.ph');
  const response = await fetch(`${base}/admin/activity`, { headers: { cookie } });
  assert.equal(response.status, 403);
});

test('successful admin account updates are recorded without field values', async () => {
  const cookie = await login('admin@test.ph');
  const response = await fetch(`${base}/admin/users/${USER}`, {
    method: 'PATCH',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'disabled' }),
  });

  assert.equal(response.status, 200);
  const entry = tables.admin_audit_log.at(-1);
  assert.equal(entry.actor_user_id, ADMIN);
  assert.equal(entry.action, 'user.updated');
  assert.equal(entry.target_id, USER);
  assert.deepEqual(entry.metadata, { fields: ['status'] });
  assert.equal(Object.hasOwn(entry.metadata, 'password'), false);
});

test('activity pagination rejects invalid limits', async () => {
  const cookie = await login('admin@test.ph');
  const response = await fetch(`${base}/admin/activity?limit=500`, { headers: { cookie } });
  assert.equal(response.status, 400);
});
