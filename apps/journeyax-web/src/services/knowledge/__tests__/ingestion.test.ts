import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Db } from 'mongodb';
import { runPipeline } from '../pipeline';
import { chunkContent } from '../chunker';
import { indexPage } from '../mongo';

test('catalogue joins prices and warehouse stock, replay is scoped to project + SKU', async t => {
  const storageDir = mkdtempSync(path.join(tmpdir(), 'catalogue-'));
  t.after(() => rmSync(storageDir, { recursive: true, force: true }));
  const files = new Map<string, string>();
  const feed = (name: string, rows: string) => {
    const url = 'https://example.invalid/products.csv?source=' + name;
    files.set(url, rows);
    return url;
  };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.ok(files.has(url));
    return new Response(files.get(url));
  });
  const header = 'Parent_SKU,Item_SKU,Item_Name,Color,Size,MSRP\n';
  const sources = [
    { id: 'us', type: 'csv-feed', url: feed('us.csv', header + 'A,A1,"Top, blue",Blue,S,10\nA,A2,Top,Blue,M,15') },
    { id: 'ca', type: 'csv-feed', currency: 'CAD', url: feed('ca.csv', header + 'A,A1,Top,Blue,S,20') },
    { id: 'stock', type: 'csv-feed', role: 'inventory', url: feed('stock.csv', 'Item_SKU,Item_Qty\nA1,2\nA1,3\nA2,0') },
    { id: 'disabled', type: 'csv-feed', enabled: false, url: 'https://example.invalid/disabled' },
  ] as const;
  const writes: Array<{ updateOne: { filter: Record<string, unknown>; update: { $set: any }; upsert: boolean } }> = [];
  const db = { collection(name: string) {
    assert.equal(name, 'products');
    return { createIndex: async () => {}, bulkWrite: async (ops: typeof writes) => writes.push(...ops) };
  } } as unknown as Db;
  const ctx = { projectId: 'merchant-a', storageDir, db, sources: [...sources], ingestModel: '', only: ['csv-feed'], log() {}, progress() {} };
  assert.deepEqual(await runPipeline(ctx), { products: 1 });
  const { filter, update, upsert } = writes[0].updateOne;
  assert.deepEqual(filter, { projectId: 'merchant-a', parentSku: 'A' });
  assert.equal(upsert, true);
  const product = update.$set;
  assert.equal(product.name, 'Top, blue');
  assert.equal(product.priceUSD.min, 10);
  assert.equal(product.priceUSD.max, 15);
  assert.equal(product.variants[0].msrpCAD, 20);
  assert.deepEqual(product.variants.map((v: { stock: number }) => v.stock), [5, 0]);
  assert.equal(product.totalStock, 5);
  feed('stock.csv', 'Item_SKU,Item_Qty\nA1,0\nA2,0\n');
  await runPipeline(ctx);
  assert.deepEqual(writes[1].updateOne.filter, filter);
  assert.equal(writes[1].updateOne.update.$set.totalStock, 0);
  await assert.rejects(runPipeline({ ...ctx, only: ['csv-feed', 'missing'] }), /Unknown ingestion stage/);
  await assert.rejects(runPipeline({ ...ctx, sources: [{ id: 'invalid', type: 'csv-feed' }] }), /requires a URL/);
  assert.equal(writes.length, 2);
  await assert.rejects(runPipeline({ ...ctx, only: [] }), /Unknown ingestion stage/);
});

test('product, manual and FAQ retrieval text retains titles, section order and overlap', () => {
  const section = '## First\n' + 'a'.repeat(90) + '\n## Second\n' + 'b'.repeat(90);
  assert.equal(chunkContent(section, 'SKU', 'product').length, 1);
  for (const type of ['design', 'collection', 'troubleshooting'] as const) {
    const chunks = chunkContent(section, 'Guide', type);
    assert.equal(chunks.length, 2);
    assert.match(chunks[1], /^Guide\n\n## Second/);
  }
  const faq = chunkContent('Q: ' + 'a'.repeat(55) + '\nQ: ' + 'b'.repeat(55), 'Help', 'faq');
  assert.equal(faq.length, 2);
  assert.match(faq[1], /FAQ/);
  const paragraphs = chunkContent('a'.repeat(1800) + '\n\n' + 'b'.repeat(1800), 'Manual', 'technical');
  assert.equal(paragraphs.length, 2);
  assert.ok(paragraphs[1].includes('a'.repeat(400)));
});

test('a page without a matching brand never reaches embedding or storage', async () => {
  await assert.rejects(indexPage({} as Db, 'merchant-a', 'https://example.invalid', 'Manual', 'Details',
    { type: 'general', brand: 'merchant-b' }), /project mismatch/);
});

// A local one-page source exercises pdf-parse, including page metadata and upserts.
function manualPdf() {
  const instructions = 'Keep the drain clear and inspect the filter before fitting the new panel. '.repeat(3);
  const body = 'BT /F1 12 Tf 30 730 Td (' + instructions + ') Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1800 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream',
  ];
  let pdf = '%PDF-1.4\n%' + ' '.repeat(600) + '\n';
  let offsets = '0000000000 65535 f \n';
  objects.forEach((object, i) => {
    offsets += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  return pdf + 'xref\n0 6\n' + offsets + 'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' + pdf.length + '\n%%EOF\n';
}

test('PDF text and HTML pages retain source, project, chunk order and embedding alignment', async t => {
  const storageDir = mkdtempSync(path.join(tmpdir(), 'documents-'));
  t.after(() => rmSync(storageDir, { recursive: true, force: true }));
  let pdf = manualPdf();
  const writes: Array<{ updateOne: { filter: Record<string, unknown>; update: { $set: any }; upsert: boolean } }> = [];
  const db = { collection(name: string) {
    assert.equal(name, 'documents');
    return { bulkWrite: async (ops: typeof writes) => writes.push(...ops) };
  } } as unknown as Db;
  const key = process.env.OPENAI_API_KEY;
  const base = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_API_KEY = 'offline-test';
  process.env.OPENAI_BASE_URL = 'https://example.invalid/v1';
  t.after(() => {
    if (key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = key;
    if (base === undefined) delete process.env.OPENAI_BASE_URL; else process.env.OPENAI_BASE_URL = base;
  });
  let empty = false;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (String(url) === 'https://example.invalid/guide.pdf') return new Response(pdf);
    if (empty) return Response.json({ data: [] });
    assert.equal(String(url), 'https://example.invalid/v1/embeddings');
    const inputs = JSON.parse(String(init.body)).input as string[];
    const data = inputs.map((text, index) => ({
      index, object: 'embedding', embedding: Buffer.from(Float32Array.of(text.length, index).buffer).toString('base64'),
    }));
    return Response.json({ data: data.reverse() });
  });
  const projectId = 'merchant-b';
  const url = 'https://example.invalid/guide.pdf';
  const logs: string[] = [];
  const ctx = { projectId, db, storageDir, sources: [{ id: 'manual', type: 'pdf' as const, url }],
    ingestModel: '', only: ['pdf'], log(msg: string) { logs.push(msg); }, progress() {} };
  const out = await runPipeline(ctx).catch(error => { throw new Error(String(error) + logs.join('\n')); });
  assert.equal(out.pdfChunks, 1);
  assert.equal(writes[0].updateOne.update.$set.metadata.page, 1);
  assert.match(writes[0].updateOne.update.$set.chunk, /inspect the filter/);
  const page = 'https://example.invalid/page';
  const guide = '## Part 1\n' + 'a'.repeat(90) + '\n## Part 2\n' + 'b'.repeat(90);
  assert.equal(await indexPage(db, projectId, page, 'Title', guide, { type: 'design', brand: projectId }), 2);
  for (const [i, { updateOne: op }] of writes.entries()) {
    assert.deepEqual(op.filter, { projectId, sourceUrl: i ? page : url, chunkIndex: i ? i - 1 : 0 });
    assert.equal(op.upsert, true);
    assert.deepEqual(op.update.$set.embedding, [op.update.$set.chunk.length, op.filter.chunkIndex]);
  }
  pdf = 'broken';
  await assert.rejects(runPipeline(ctx), /PDF sources failed/);
  assert.equal(writes.length, 3);
  empty = true;
  await assert.rejects(indexPage(db, projectId, page, 'Title', guide, { type: 'design', brand: projectId }), /embeddings/);
  assert.equal(writes.length, 3);
});
