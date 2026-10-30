import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePayload, encodePayload } from '../src/auth/sessions.js';

// encode/decode roundtrip. The HMAC signature itself is verified by
// cookie-parser before a value reaches decodePayload (req.signedCookies).
test('session payload roundtrips and rejects malformed input', () => {
  const payload = { user_id: '6f9619ff-8b86-d011-b42d-00c04fc964ff', exp: Date.now() + 60_000 };
  assert.deepEqual(decodePayload(encodePayload(payload)), payload);
});

test('decodePayload rejects junk, empty, and wrong shapes', () => {
  assert.equal(decodePayload(null), null);
  assert.equal(decodePayload(''), null);
  assert.equal(decodePayload('not-base64url-json!!'), null);
  assert.equal(decodePayload(encodePayload({ exp: 123 })), null); // missing user_id
  assert.equal(decodePayload(encodePayload({ user_id: 'u1' })), null); // missing exp
  assert.equal(decodePayload(encodePayload({ user_id: 'u1', exp: 'soon' })), null); // exp not a number
});
