import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hold, OrderQueue } from './dev-order-queue';
import { salesRequest } from './dev-sync-ledger';
import { erpReference, type DevPaidOrder } from './dev-paid-order';
import { MongoClient } from 'mongodb';
import { randomUUID } from 'node:crypto';
test('Every new order requires full native tax parity and a distinct SAP reference', () => {
  const receipt = {
    currency: 'NZD',
    orderNumber: 'ord_' + 'a'.repeat(32),
    erpCustomer: '10',
    lines: [{ sku: 'X', quantity: 3 }],
    materials: ['MAT'],
    netMinor: 1000,
    taxMinor: 150,
    grossMinor: 1150,
  } as DevPaidOrder;
  const request = salesRequest(receipt, ['PC'], {
    orderType: 'OR',
    salesOrganization: '1710',
    distributionChannel: '10',
    division: '00',
  });
  assert.equal(request.expectedTaxAmount, 1.5);
  assert.equal(request.expectedNetAmount, 10);
  assert.equal(request.customerReference, erpReference(receipt.orderNumber));
  assert.throws(() => salesRequest({ ...receipt, taxMinor: 0 }, ['PC'], {}), Hold);
  assert.throws(() => salesRequest(receipt, [], {}), Hold);
  assert.throws(() => salesRequest({ ...receipt, currency: 'USD' }, ['PC'], {}), Hold);
});
test(
  'One lease per order, lost response blocks another write, replay and concurrent discovery are safe',
  { skip: !process.env.JAX_QUEUE_TEST_URI },
  async () => {
    const uri = process.env.JAX_QUEUE_TEST_URI!;
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d{2,5}$/);
    const mc = new MongoClient(uri);
    const db = mc.db('queue_test_' + randomUUID());
    const scope = { tenantId: 'queue-check-' + randomUUID(), environmentId: 'dev' } as const;
    const q = new OrderQueue(db, scope);
    try {
      const claims = db.collection('orders');
      await claims.insertMany(
        ['paid', 'pending_payment', 'failed'].map((state) => ({
          ...scope,
          orderId: randomUUID(),
          paymentMode: 'test',
          status: state,
          commerceSync: { status: 'ready' },
          paymentReceipt: { transactionId: randomUUID() },
        }))
      );
      await Promise.all([q.discover(db), q.discover(db)]);
      assert.equal(await q.jobs.countDocuments(scope), 1);
      const workers = await Promise.all([q.claim(), q.claim()]);
      assert.equal(workers.filter(Boolean).length, 1);
      const first = workers.find(Boolean)!;
      await first.reserve('opportunity');
      await first.save({ due: new Date(0) });
      const second = await q.claim();
      assert.ok(second);
      await assert.rejects(first.save({ state: 'verified' }));
      await assert.rejects(second.reserve('opportunity'), Hold);
      await second.save({ state: 'verified' });
      await q.discover(db);
      assert.equal(await q.claim(), undefined);
      assert.equal(await q.jobs.countDocuments(scope), 1);
    } finally {
      await db.dropDatabase();
      await mc.close();
    }
  }
);
