import './setup/no-world';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createSuite } from '@journeyax/test-support';
import { buildFreshnessLimits, callFreshnessLimit, freshnessSettingKey, isWithinLimit, judgeFreshness, retrievalAgeMs } from '../src/freshness';
import type { JaxOntologyRelease, SettingDef } from '../src/model';
import { accountFixtureDictionary } from './fixtures/account.fixture.dictionary';
import { minimalDictionary } from './fixtures/minimal.dictionary';

/** Release-configured freshness limits and handling of previously read source values. */
const suite = createSuite('jax-iq: source freshness limits');

const golden: JaxOntologyRelease = JSON.parse(readFileSync(path.join(__dirname, 'fixtures/golden-v1.block.json'), 'utf8'));

/** TEST FIXTURE ONLY: a freshness setting with a made-up value. */
const fixtureSetting = (kind: string, value: number | null, unit: SettingDef['unit'] = 'seconds'): SettingDef => ({
  key: freshnessSettingKey(kind), label: 'TEST FIXTURE ONLY', kind: 'freshness', unit, ownerRole: 'test', value,
});

const T0 = new Date('2026-10-29T09:00:00.000Z');
const after = (milliseconds: number) => new Date(T0.getTime() + milliseconds);

async function main() {
  await suite.test('a kind of freshness maps to the setting freshness.<kind>, in the unit the setting is declared in', () => {
    assert.equal(freshnessSettingKey('credit'), 'freshness.credit');
    const limits = buildFreshnessLimits([
      fixtureSetting('credit', 30), fixtureSetting('price', 1500, 'milliseconds'), fixtureSetting('reference', 2, 'days'), fixtureSetting('order', null),
      { key: 'credit.useWatch', label: 'not a freshness setting', kind: 'threshold', unit: 'ratio', ownerRole: 'test', value: 0.5 },
    ]);
    assert.equal(limits.millisecondsFor('credit'), 30_000);
    assert.equal(limits.millisecondsFor('price'), 1500);
    assert.equal(limits.millisecondsFor('reference'), 172_800_000);
    assert.equal(limits.millisecondsFor('order'), null, 'a setting with no value is no limit');
    assert.equal(limits.millisecondsFor('ticket'), null, 'a kind with no setting is no limit');
    assert.equal(limits.millisecondsFor('useWatch'), null, 'only freshness.* settings are read');
    assert.deepEqual(limits.unusable, []);
  });

  await suite.test('no shipped dictionary sets a limit: every kind that a fact or a binding uses reads as no limit', () => {
    for (const block of [minimalDictionary, accountFixtureDictionary, golden]) {
      const limits = buildFreshnessLimits(block.settings);
      assert.deepEqual(limits.unusable, [], block.ontologyId);
      const kinds = new Set([...block.facts.map((fact) => fact.freshnessKind), ...block.bindings.map((binding) => binding.freshnessKind)]);
      assert.ok(kinds.size > 0);
      for (const kind of kinds) {
        assert.ok(block.settings.some((setting) => setting.key === freshnessSettingKey(kind)), `${block.ontologyId}: freshness.${kind} is declared`);
        assert.equal(limits.millisecondsFor(kind), null, `${block.ontologyId}: freshness.${kind} has no value`);
      }
    }
  });

  await suite.test('zero is a limit; a unit that is not a time, a negative number and a key declared twice are unusable and read as no limit', () => {
    const limits = buildFreshnessLimits([
      fixtureSetting('stock', 0),
      fixtureSetting('tier', 5, 'ratio'),
      fixtureSetting('ticket', -1),
      fixtureSetting('deal', 10), fixtureSetting('deal', 20),
    ]);
    assert.equal(limits.millisecondsFor('stock'), 0, 'zero is a value, not unset');
    assert.equal(limits.millisecondsFor('tier'), null);
    assert.equal(limits.millisecondsFor('ticket'), null);
    assert.equal(limits.millisecondsFor('deal'), null, 'which of two values would be right is not guessed');
    assert.deepEqual([...limits.unusable].sort(), ['freshness.deal', 'freshness.ticket', 'freshness.tier']);
  });

  await suite.test('one call that fills several facts has the shortest of their limits, and none when any fact has none', () => {
    assert.equal(callFreshnessLimit([30_000, 5000, 60_000]), 5000);
    assert.equal(callFreshnessLimit([30_000]), 30_000);
    assert.equal(callFreshnessLimit([0, 30_000]), 0);
    assert.equal(callFreshnessLimit([30_000, null, 5000]), null, 'the fact with no limit must always be read again, and the one call serves them all');
    assert.equal(callFreshnessLimit([null]), null);
    assert.equal(callFreshnessLimit([]), null);
  });

  await suite.test('age and the limit: within at the limit, past one millisecond later, and an unreadable or future read is not within', () => {
    const read = T0.toISOString();
    assert.equal(retrievalAgeMs(read, after(2500)), 2500);
    assert.equal(retrievalAgeMs('not a time', T0), null);
    assert.equal(isWithinLimit(read, 30_000, after(30_000)), true);
    assert.equal(isWithinLimit(read, 30_000, after(30_001)), false);
    assert.equal(isWithinLimit(read, 0, T0), true);
    assert.equal(isWithinLimit(read, 0, after(1)), false);
    assert.equal(isWithinLimit(read, null, T0), false, 'no limit: never within');
    assert.equal(isWithinLimit('not a time', 30_000, T0), false);
    assert.equal(isWithinLimit(after(1000).toISOString(), 30_000, T0), false, 'a read dated after now is not trusted');
  });

  await suite.test('past the limit the value is read again; if that fails the fact is refused unless it allows stale', () => {
    const base = { fromCache: true, retrievedAt: T0.toISOString(), limitMs: 30_000, now: after(31_000) };
    assert.equal(judgeFreshness({ ...base, allowStale: false, refetchFailed: true }), 'refused', 'a fact that does not allow stale is not available');
    assert.equal(judgeFreshness({ ...base, allowStale: true, refetchFailed: true }), 'stale', 'a fact that allows stale shows it marked stale');
    assert.equal(judgeFreshness({ ...base, allowStale: true, refetchFailed: false }), 'refused', 'nobody tried to read it again: an old value is not shown as current');
    assert.equal(judgeFreshness({ ...base, allowStale: false, refetchFailed: false }), 'refused');
    assert.equal(judgeFreshness({ ...base, now: after(30_000), allowStale: false, refetchFailed: false }), 'current', 'at the limit it is still current');
    assert.equal(judgeFreshness({ ...base, limitMs: null, now: T0, allowStale: false, refetchFailed: false }), 'refused', 'a stored copy with no limit is never current');
    assert.equal(judgeFreshness({ ...base, fromCache: false, allowStale: false, refetchFailed: false }), 'current', 'a value read in this query is current, whatever the limit');
    assert.equal(judgeFreshness({ ...base, fromCache: false, limitMs: null, allowStale: false, refetchFailed: false }), 'current');
  });

  suite.finish();
}

main().catch((error) => { console.error(error); process.exit(1); });
