import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ApiError,
  isUuid,
  optionalText,
  safeUser,
  validateEmail,
  validateFilename,
  validateName,
  validatePassword,
} from '../src/http.js';

test('validateEmail normalizes and rejects bad addresses', () => {
  assert.equal(validateEmail('  USER@Example.COM '), 'user@example.com');
  assert.throws(() => validateEmail('nope'), ApiError);
  assert.throws(() => validateEmail('a@b'), ApiError);
  assert.throws(() => validateEmail(''), ApiError);
});

test('validateName trims and enforces length', () => {
  assert.equal(validateName('  Juan  '), 'Juan');
  assert.throws(() => validateName('   '), ApiError);
  assert.throws(() => validateName('x'.repeat(101)), ApiError);
});

test('validatePassword enforces the documented policy', () => {
  assert.equal(validatePassword('Secret123'), 'Secret123');
  assert.throws(() => validatePassword('short1A'), ApiError); // 7 chars
  assert.throws(() => validatePassword('alllowercase1'), ApiError);
  assert.throws(() => validatePassword('ALLUPPERCASE1'), ApiError);
  assert.throws(() => validatePassword('NoDigitsHere'), ApiError);
});

test('validateFilename rejects paths and empties', () => {
  assert.equal(validateFilename('clip.mp4'), 'clip.mp4');
  assert.throws(() => validateFilename('../etc/passwd'), ApiError);
  assert.throws(() => validateFilename('folder/clip.mp4'), ApiError);
  assert.throws(() => validateFilename(''), ApiError);
});

test('optionalText trims, nulls empties, and enforces caps', () => {
  assert.equal(optionalText('  hi  ', 10, 'Text'), 'hi');
  assert.equal(optionalText('', 10, 'Text'), null);
  assert.equal(optionalText(undefined, 10, 'Text'), null);
  assert.throws(() => optionalText('x'.repeat(11), 10, 'Text'), ApiError);
});

test('isUuid accepts uuids only', () => {
  assert.equal(isUuid('6f9619ff-8b86-d011-b42d-00c04fc964ff'), true);
  assert.equal(isUuid('not-a-uuid'), false);
  assert.equal(isUuid(undefined), false);
});

test('safeUser never includes password_hash or token_hash', () => {
  const mapped = safeUser({
    user_id: 'u1',
    name: 'Juan',
    email: 'j@x.com',
    role: 'admin',
    status: 'active',
    consent_at: null,
    password_hash: '$2a$10$secret',
    token_hash: 'deadbeef',
  });
  assert.deepEqual(Object.keys(mapped).sort(), [
    'consent_at',
    'email',
    'name',
    'role',
    'status',
    'user_id',
  ]);
  assert.equal(safeUser(null), null);
});
