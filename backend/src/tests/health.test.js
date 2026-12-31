import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDependencies } from '../shared/operations/health.js';

function database({ allowed = true, failure, commitFailure } = {}) {
  let query = 0;
  const tx = {
    $executeRaw: async () => undefined,
    $queryRaw: async () => {
      query++;
      if (query === 2) return [{ permitted: allowed }];
      if (query === 3 && failure) throw failure;
      return [{ '?column?': 1 }];
    }
  };
  return {
    async $transaction(work, options) {
      assert.equal(options.maxWait, 750);
      assert.equal(options.timeout, 1800);
      const result = await work(tx);
      if (commitFailure) throw new Error('Connection lost before completion');
      return result;
    }
  };
}

test('readiness distinguishes known quota failures and connection loss after the database probe', async () => {
  const available = await checkDependencies(database());
  assert.deepEqual(available, { database: 'available', quotaStore: 'available' });
  for (const options of [{ allowed: false }, { failure: { meta: { code: '57014' } } }]) {
    assert.deepEqual(await checkDependencies(database(options)), { database: 'available', quotaStore: 'unavailable' });
  }
  for (const options of [{ failure: { code: 'P1017' } }, { commitFailure: true }]) {
    assert.deepEqual(await checkDependencies(database(options)), { database: 'unavailable', quotaStore: 'unknown' });
  }
  assert.deepEqual(await checkDependencies(database(), { quota: false }), { database: 'available', quotaStore: 'unknown' });
});
