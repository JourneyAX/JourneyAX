import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import childProcess from 'node:child_process';
import { ObjectId } from 'mongodb';
import { ProductService } from '../src/product.service';

test('invalid page limits and mixed requests cannot enqueue the full catalogue worker', async () => {
  const service = new ProductService(undefined as never);
  for (const limit of [0, 0.5, -1, 2001, NaN]) {
    assert.equal((await service.startIngest('merchant', undefined, true, limit)).ok, false);
  }
  assert.equal((await service.startIngest('merchant', ['pdf'], true, 5)).ok, false);
  assert.equal((await service.startIngest('merchant', undefined, false, 5)).ok, false);
  assert.equal((await service.startIngest('merchant', [])).ok, false);
});

test('polling by id and latest always filters by project before reading a job', async () => {
  const service = new ProductService(undefined as never);
  const id = new ObjectId();
  const jobs = {
    async findOne(filter: { projectId: string; _id?: ObjectId }, options?: { sort: unknown }) {
      if (filter._id) assert.ok(filter._id.equals(id));
      else assert.deepEqual(options?.sort, { createdAt: -1, _id: -1 });
      return filter.projectId === 'merchant' ? { projectId: 'merchant', _id: id, status: 'running' } : null;
    },
  };
  Object.assign(service, { getDb: async () => ({ collection: () => jobs }) });
  for (const job of ['latest', String(id)]) {
    assert.equal((await service.getIngestJob('merchant', job)).jobId, String(id));
    assert.deepEqual(await service.getIngestJob('other', job), { found: false });
  }
  assert.deepEqual(await service.getIngestJob('merchant', 'invalid'), { found: false });
});

test('five-page previews and selected catalogue stages launch separate workers', async t => {
  const previous = process.env.INGEST_PAGE_ORIGINS;
  process.env.INGEST_PAGE_ORIGINS = 'https://merchant.invalid';
  t.after(() => {
    if (previous === undefined) delete process.env.INGEST_PAGE_ORIGINS;
    else process.env.INGEST_PAGE_ORIGINS = previous;
  });
  const calls: string[][] = [];
  t.mock.method(childProcess, 'spawn', (_command: string, args: string[]) => {
    calls.push(args);
    return Object.assign(new EventEmitter(), { unref() {} });
  });
  const service = new ProductService(undefined as never);
  const jobs = { findOne: async () => null, insertOne: async () => ({ insertedId: new ObjectId() }) };
  Object.assign(service, { getDb: async () => ({ collection: () => jobs }) });
  const preview = await service.startIngest('merchant', undefined, true, 5);
  const catalogue = await service.startIngest('merchant', ['pdf']);
  assert.deepEqual(calls.map(args => args.slice(2)), [
    ['src/scripts/ingest-project.ts', '--project', 'merchant', '--job', preview.jobId, '--limit', '5'],
    ['src/scripts/run-ingest.ts', '--project', 'merchant', '--job', catalogue.jobId, '--only', 'pdf'],
  ]);
});
