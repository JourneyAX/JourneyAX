import '../../jax-iq/test/setup/no-world';
import assert from 'node:assert/strict';
import test from 'node:test';
import { cacheKey, getOrSet, invalidateProject } from '../src';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test('cache keys preserve tenant and parameter boundaries, independent of parameter order', () => {
  assert.equal(cacheKey('Tenant-A', 'search', { q: 'x', type: 'y' }), cacheKey('tenant-a', 'search', { type: 'y', q: 'x' }));
  assert.notEqual(cacheKey('tenant-a', 'search', { q: 'x&type=y' }), cacheKey('tenant-a', 'search', { q: 'x', type: 'y' }));
  assert.notEqual(cacheKey('tenant-a:b', 'search'), cacheKey('tenant-a', 'b:search'));
});

test('concurrent misses share the same load, and a failed load can be retried', async () => {
  const key = cacheKey('misses', 'catalogue');
  const started = deferred<void>();
  const first = deferred<number>();
  let loads = 0;
  const load = () => { loads++; started.resolve(); return first.promise; };
  const one = getOrSet(key, load);
  const two = getOrSet(key, load);
  await started.promise;
  first.resolve(42);
  assert.deepEqual(await Promise.all([one, two]), [42, 42]);
  assert.equal(loads, 1);

  const failingKey = cacheKey('misses', 'retry');
  await assert.rejects(() => getOrSet(failingKey, async () => { throw new Error('source unavailable'); }), /source unavailable/);
  assert.equal(await getOrSet(failingKey, async () => 7), 7);
});

test('invalidation clears one project and prevents a running load from restoring old data', async () => {
  const key = cacheKey('invalidated', 'catalogue');
  const unrelated = cacheKey('other-project', 'catalogue');
  const started = deferred<void>();
  const old = deferred<number>();
  await getOrSet(unrelated, async () => 9);
  const pending = getOrSet(key, () => { started.resolve(); return old.promise; });
  await started.promise;
  await invalidateProject('INVALIDATED');
  assert.equal(await getOrSet(key, async () => 2), 2);
  old.resolve(1);
  assert.equal(await pending, 1);
  assert.equal(await getOrSet(key, async () => 3), 2);
  assert.equal(await getOrSet(unrelated, async () => 4), 9);
});

test('an older load cannot evict or overwrite a newer forced refresh', async () => {
  const key = cacheKey('refresh', 'catalogue');
  const old = deferred<number>();
  const fresh = deferred<number>();
  const first = getOrSet(key, () => old.promise, { force: true });
  const refresh = getOrSet(key, () => fresh.promise, { force: true });
  old.resolve(1);
  assert.equal(await first, 1);
  const joined = getOrSet(key, async () => 99);
  fresh.resolve(2);
  assert.equal(await refresh, 2);
  assert.equal(await joined, 2);
  assert.equal(await getOrSet(key, async () => 3), 2);
});

test('an expired value reloads and an explicit refresh bypasses a valid value', async () => {
  const key = cacheKey('expiry', 'catalogue');
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    assert.equal(await getOrSet(key, async () => 1, { ttlSeconds: 1 }), 1);
    assert.equal(await getOrSet(key, async () => 2), 1);
    now += 1000;
    assert.equal(await getOrSet(key, async () => 2), 2);
    assert.equal(await getOrSet(key, async () => 3, { force: true }), 3);
  } finally {
    Date.now = realNow;
  }
});
