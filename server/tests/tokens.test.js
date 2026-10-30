import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOtp, hashToken, safeEqual } from '../src/auth/tokens.js';

test('hashToken is deterministic sha256 hex', () => {
  assert.equal(hashToken('abc'), hashToken('abc'));
  assert.match(hashToken('abc'), /^[0-9a-f]{64}$/);
  assert.notEqual(hashToken('abc'), hashToken('abd'));
});

test('OTPs are 6-digit numeric strings', () => {
  for (let i = 0; i < 20; i += 1) {
    assert.match(generateOtp(), /^\d{6}$/);
  }
});

test('safeEqual matches identical values and rejects differing ones', () => {
  assert.equal(safeEqual('aaaa', 'aaaa'), true);
  assert.equal(safeEqual('aaaa', 'aaab'), false);
  assert.equal(safeEqual('aaaa', 'aaa'), false);
});
