import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ??= 'http://fake.local';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-key';
const { asList } = await import('../src/routes/insights.js');

test('asList turns the recommendation embed into an array whatever its shape', () => {
  assert.deepEqual(asList([{ a: 1 }]), [{ a: 1 }]);
  assert.deepEqual(asList({ a: 1 }), [{ a: 1 }]);
  assert.deepEqual(asList(null), []);
  assert.deepEqual(asList(undefined), []);
});
