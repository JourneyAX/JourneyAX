import type { Db } from 'mongodb';
import { randomUUID } from 'node:crypto';

export type Scope = { tenantId: string; environmentId: 'dev' };
export class Hold extends Error {}
export class OrderQueue {
  readonly jobs;
  constructor(db: Db, readonly scope: Scope) {
    if (scope.environmentId !== 'dev' || !scope.tenantId) throw Error('DEV required');
    this.jobs = db.collection('dev_order_sync');
  }
  async discover(db: Db) {
    const filter = { ...this.scope, status: 'paid', paymentMode: 'test', 'commerceSync.status': 'ready' };
    await this.jobs.createIndex({ tenantId: 1, environmentId: 1, orderId: 1 }, { unique: true });
    await this.jobs.createIndex({ tenantId: 1, environmentId: 1, transaction: 1 }, { unique: true });
    // Scan committed receipts on restart, including payments settled while this worker was offline.
    for await (const order of db
      .collection('orders')
      .find(filter, { projection: { orderId: 1, paidAt: 1, 'paymentReceipt.transactionId': 1 } })) {
      if (typeof order.orderId !== 'string' || typeof order.paymentReceipt?.transactionId !== 'string')
        continue;
      try {
        await this.jobs.updateOne(
          { ...this.scope, orderId: order.orderId, transaction: order.paymentReceipt.transactionId },
          { $setOnInsert: { paidAt: order.paidAt, state: 'pending', attempts: 0, due: new Date(0) } },
          { upsert: true }
        );
      } catch (e: any) {
        if (e.code !== 11000) throw e;
        if (
          !(await this.jobs.findOne({
            ...this.scope,
            orderId: order.orderId,
            transaction: order.paymentReceipt.transactionId,
          }))
        )
          throw Error('Transaction linked to another receipt');
      }
    }
  }
  async claim() {
    const lease = randomUUID(),
      now = new Date();
    const row = await this.jobs.findOneAndUpdate(
      { ...this.scope, state: { $in: ['pending', 'working', 'retry'] }, due: { $lte: now } },
      { $set: { lease, state: 'working', due: new Date(Date.now() + 300000) }, $inc: { attempts: 1 } },
      { sort: { due: 1, paidAt: 1 }, returnDocument: 'after' }
    );
    if (!row) return;
    const filter = { ...this.scope, _id: row._id, lease, state: 'working' };
    const save = async (values: Record<string, unknown>) => {
      if (!(await this.jobs.updateOne(filter, { $set: { ...values, updatedAt: new Date() } })).matchedCount)
        throw Error('Lease expired');
    };
    const jobs = this.jobs;
    return {
      row,
      save,
      async reserve(step: string) {
        // Persist BEFORE the remote request. A lost response permits lookup only.
        const result = await jobs.updateOne(
          { ...filter, ['attempted.' + step]: { $exists: false }, due: { $gt: new Date() } },
          { $set: { ['attempted.' + step]: new Date() } }
        );
        if (!result.modifiedCount) throw new Hold('reconcile_' + step);
      },
    };
  }
  async drain(run: (job: Job) => Promise<string>, limit = 20) {
    for (let i = 0; i < limit; i++) {
      const job = await this.claim();
      if (!job) break;
      try {
        const state = await run(job);
        await job.save({ state, reason: null });
      } catch (e) {
        const reason = e instanceof Hold ? e.message : 'readback_required';
        if (process.argv.includes('--once'))
          console.info(
            'DEV sync stage',
            reason,
            e instanceof Error && e.message.startsWith('SAP simulated') ? 'Simulation held' : ''
          );
        const state = e instanceof Hold ? 'review' : 'retry';
        await job.save({
          state,
          reason,
          due: new Date(Date.now() + Math.min(3600, 30 * 2 ** Math.min(job.row.attempts, 7)) * 1000),
        });
      }
    }
  }
}
export type Job = NonNullable<Awaited<ReturnType<OrderQueue['claim']>>>;
