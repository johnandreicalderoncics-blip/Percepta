import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../src/auth/passwords.js';

test('hashPassword produces a bcrypt hash that verifies', async () => {
  const hash = await hashPassword('Secret123');
  assert.match(hash, /^\$2[aby]\$/);
  assert.equal(await verifyPassword('Secret123', hash), true);
});

test('wrong password is rejected', async () => {
  const hash = await hashPassword('Secret123');
  assert.equal(await verifyPassword('wrongpass', hash), false);
});

test('hashes are salted per call', async () => {
  const [a, b] = await Promise.all([hashPassword('Secret123'), hashPassword('Secret123')]);
  assert.notEqual(a, b);
});
