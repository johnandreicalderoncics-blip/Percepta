import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://fake.local';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
process.env.SESSION_SECRET = 'test-session-secret-'.padEnd(64, 'x');
process.env.BCRYPT_ROUNDS = '4';
process.env.NODE_ENV = 'test';
process.env.DEV_EXPOSE_OTP = 'true';

const { createApp } = await import('../src/app.js');
const { getConfig } = await import('../src/env.js');
const { setDbForTests } = await import('../src/db.js');
const { hashPassword } = await import('../src/auth/passwords.js');
const { createFakeDb } = await import('./helpers/fakeDb.js');

const ADMIN = '11111111-1111-4111-8111-111111111111';
const EMPLOYEE = '22222222-2222-4222-8222-222222222222';
const PASSWORD = 'Secret123';
let server;
let base;
let tables;

before(async () => {
  const passwordHash = await hashPassword(PASSWORD);
  tables = {
    user_account: [
      { user_id: ADMIN, name: 'Admin', email: 'admin@test.ph', password_hash: passwordHash, role: 'admin', status: 'active' },
      { user_id: EMPLOYEE, name: 'Employee', email: 'employee@test.ph', password_hash: passwordHash, role: 'user', status: 'active' },
    ],
    auth_token: [],
    pending_registration: [],
    admin_audit_log: [],
  };
  setDbForTests(createFakeDb(tables));
  server = createApp(getConfig()).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => server.close());

const register = (email) =>
  fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'New Creator',
      email,
      password: PASSWORD,
      consent: true,
    }),
  });

test('registration rejects existing accounts without changing test accounts', async () => {
  const originalAccounts = structuredClone(tables.user_account);
  const response = await register(' ADMIN@test.ph ');

  assert.equal(response.status, 409);
  assert.deepEqual(tables.user_account, originalAccounts);
  assert.equal(tables.pending_registration.length, 0);
});

test('a new account is created pending admin approval only after email OTP verification', async () => {
  const email = 'new.creator@example.com';
  const response = await register(email);

  assert.equal(response.status, 201);
  const registration = await response.json();
  assert.equal(registration.email, email);
  assert.ok(Date.parse(registration.codeExpiresAt) > Date.now());
  assert.ok(Date.parse(registration.resendAvailableAt) > Date.now());
  assert.ok(Date.parse(registration.registrationExpiresAt) > Date.now());
  assert.equal(tables.user_account.length, 2);
  assert.equal(tables.pending_registration.length, 1);

  const wrongCode = String((Number(registration.devCode) + 1) % 1_000_000).padStart(6, '0');
  const incorrectVerification = await fetch(`${base}/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, token: wrongCode }),
  });
  assert.equal(incorrectVerification.status, 400);
  assert.equal(tables.user_account.length, 2);

  const tooSoonResponse = await fetch(`${base}/auth/resend-verification`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  assert.equal(tooSoonResponse.status, 429);
  assert.ok(Number(tooSoonResponse.headers.get('retry-after')) > 0);
  assert.equal((await tooSoonResponse.json()).details.resendAvailableAt, registration.resendAvailableAt);

  tables.pending_registration[0].resend_available_at = new Date(Date.now() - 1000).toISOString();
  const resendResponse = await fetch(`${base}/auth/resend-verification`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  assert.equal(resendResponse.status, 200);
  const resend = await resendResponse.json();
  assert.ok(Date.parse(resend.codeExpiresAt) > Date.now());
  assert.ok(Date.parse(resend.resendAvailableAt) > Date.now());

  const verifyResponse = await fetch(`${base}/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, token: resend.devCode }),
  });
  assert.equal(verifyResponse.status, 403);
  assert.match((await verifyResponse.json()).error, /pending administrator approval/i);

  const created = tables.user_account.find((account) => account.email === email);
  assert.equal(created?.status, 'pending');
  assert.equal(created?.role, 'user');
  assert.equal(tables.pending_registration.length, 0);
});
