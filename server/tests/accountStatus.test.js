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
      { user_id: ADMIN, name: 'Admin', email: 'admin@test.ph', password_hash: hash, role: 'admin', status: 'active', consent_at: null },
      { user_id: USER, name: 'Creator', email: 'user@test.ph', password_hash: hash, role: 'user', status: 'active', consent_at: null },
    ],
    auth_token: [],
  };
  setDbForTests(createFakeDb(tables));
  server = createApp(getConfig()).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => server.close());

const setStatus = (id, status) => {
  tables.user_account.find((u) => u.user_id === id).status = status;
};

const login = (email) =>
  fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });

const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0];

for (const status of ['pending', 'disabled', 'rejected']) {
  test(`login is refused with 403 for a ${status} account`, async () => {
    setStatus(USER, status);
    const res = await login('user@test.ph');
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('set-cookie'), null);
    setStatus(USER, 'active');
  });
}

test('an open session is blocked as soon as the account is disabled', async () => {
  const cookie = cookieOf(await login('user@test.ph'));
  assert.equal((await fetch(`${base}/auth/me`, { headers: { cookie } })).status, 200);
  setStatus(USER, 'disabled');
  assert.equal((await fetch(`${base}/auth/me`, { headers: { cookie } })).status, 403);
  setStatus(USER, 'active');
});

test('PATCH /admin/users/:id updates status for admins only', async () => {
  const adminCookie = cookieOf(await login('admin@test.ph'));
  const userCookie = cookieOf(await login('user@test.ph'));
  const patch = (cookie, id, body) =>
    fetch(`${base}/admin/users/${id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const forbidden = await patch(userCookie, ADMIN, { status: 'disabled' });
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).error, 'Admin access required');

  const bad = await patch(adminCookie, USER, { status: 'banned' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /pending, active, disabled, rejected/);

  const self = await patch(adminCookie, ADMIN, { status: 'disabled' });
  assert.equal(self.status, 400);

  const ok = await patch(adminCookie, USER, { status: 'disabled' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).user.status, 'disabled');
  setStatus(USER, 'active');
});

test('register requires privacy consent', async () => {
  const res = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'New', email: 'new@test.ph', password: PASSWORD }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /privacy notice/);
});

test('a creator can delete their own account; admins cannot', async () => {
  tables.video = [];
  const adminCookie = cookieOf(await login('admin@test.ph'));
  const adminRes = await fetch(`${base}/auth/account`, { method: 'DELETE', headers: { cookie: adminCookie } });
  assert.equal(adminRes.status, 400);

  const cookie = cookieOf(await login('user@test.ph'));
  const res = await fetch(`${base}/auth/account`, { method: 'DELETE', headers: { cookie } });
  assert.equal(res.status, 200);
  assert.equal(tables.user_account.some((u) => u.user_id === USER), false);
});
