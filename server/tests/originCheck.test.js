import test from 'node:test';
import assert from 'node:assert/strict';
import { originCheck } from '../src/middleware/originCheck.js';

const checkOrigin = (headers, method = 'POST') => {
  let error;
  originCheck({ method, headers }, {}, (nextError) => {
    error = nextError;
  });
  return error;
};

test('originCheck accepts an allowed origin with a trailing slash', () => {
  const previous = process.env.ALLOWED_ORIGIN;
  process.env.ALLOWED_ORIGIN = 'http://localhost:5173/';

  try {
    assert.equal(
      checkOrigin({ origin: 'http://localhost:5173', host: 'localhost:3001' }),
      undefined
    );
  } finally {
    if (previous === undefined) delete process.env.ALLOWED_ORIGIN;
    else process.env.ALLOWED_ORIGIN = previous;
  }
});

test('originCheck uses the request host when no allowed origin is configured', () => {
  const previous = process.env.ALLOWED_ORIGIN;
  delete process.env.ALLOWED_ORIGIN;

  try {
    assert.equal(
      checkOrigin({ origin: 'http://localhost:5173', host: 'localhost:5173' }),
      undefined
    );
    assert.equal(
      checkOrigin({ origin: 'http://localhost:5173', host: 'localhost:3001' }).message,
      'Cross-origin request rejected.'
    );
  } finally {
    if (previous !== undefined) process.env.ALLOWED_ORIGIN = previous;
  }
});

test('originCheck allows safe methods regardless of origin', () => {
  assert.equal(
    checkOrigin({ origin: 'http://evil.example', host: 'localhost:3001' }, 'GET'),
    undefined
  );
});
