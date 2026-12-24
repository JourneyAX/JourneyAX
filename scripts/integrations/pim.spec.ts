import assert from 'node:assert/strict';
import test from 'node:test';
import { transition, missing, type Product } from '../../apps/backoffice-admin/src/lib/pim';
import { productCode, crmCatalogue, akeneoCatalogue } from './pim-channels';
import { can } from '../../packages/shared-types/src/rbac';
const copy = { name: 'A', category: 'Tools', description: 'Description' };
const entry = { ...copy, sku: 'SKU-41', material: 'A1', status: 'draft', editor: 'import' } as Product;
test('PIM permissions require staff and an independent review', () => {
  assert(!can('buyer', 'pim.read'));
  assert(can('product-manager','pim.edit'));
  assert(!can('product-manager','pim.approve'));
  assert(!can('product-manager','config.publish'));
  assert(!can('product-manager','order.manage'));
  assert(can('manager', 'pim.edit'));
  assert(!can('manager', 'pim.approve'));
  assert(can('admin', 'pim.approve'));
  const review = { ...entry, ...transition(entry, 'editor', 'submit', copy, '', false) };
  assert.throws(() => transition(review, 'editor', 'approve', copy, '', true));
  assert.throws(() => transition(review, 'other', 'approve', copy, '', false));
  assert.equal(transition(review, 'other', 'approve', copy, '', true).status, 'approved');
  const returned = { ...review, ...transition(review, 'other', 'return', copy, 'Check size', true) };
  assert.equal(returned.reason, 'Check size');
  assert.equal(transition(returned, 'editor', 'save', copy, '', false).status, 'draft');
  assert.throws(() => transition({ ...entry, status: 'approved' }, 'editor', 'save', copy, '', false));
});
test('empty and oversized fields do not clear review', () => {
  const partial = { ...copy, name: ' ' };
  assert.deepEqual(missing(partial), ['name']);
  assert.throws(() => transition(entry, 'editor', 'submit', partial, '', false));
  assert.throws(() =>
    transition(entry, 'editor', 'submit', { ...copy, description: 'x'.repeat(4001) }, '', false)
  );
});
test('channel identifiers are scoped, bounded and safe for exact lookup', () => {
  assert.notEqual(productCode('a', entry), productCode('b', entry));
  assert.throws(() => productCode('a', { ...entry, sku: "' OR 1=1" }));
  assert.throws(() => akeneoCatalogue({ AKENEO_BASE_URL: 'https://untrusted.example.com' }));
  assert.throws(() => akeneoCatalogue({ AKENEO_BASE_URL: 'https://demo.cloud.akeneo.com@invalid.tld' }));
  assert.equal(typeof crmCatalogue({}), 'function');
});

test('Akeneo reuses an exact inactive SKU and blocks conflicting content without reserving another create', async (t) => {
  const host = 'dedicated.cloud.akeneo.com';
  const send = akeneoCatalogue({
    AKENEO_BASE_URL: 'https://' + host,
    AKENEO_TENANT_HOST: host,
    AKENEO_ENVIRONMENT: 'dev',
    AKENEO_CLIENT_ID: 'id',
    AKENEO_CLIENT_SECRET: 'fixture',
    AKENEO_USERNAME: 'test',
    AKENEO_PASSWORD: 'fixture',
    AKENEO_NAME_ATTRIBUTE: 'name',
    AKENEO_DESCRIPTION_ATTRIBUTE: 'description',
    AKENEO_FAMILY: 'tools',
    AKENEO_CATALOGUE_CODE: 'items',
  });
  let creates = 0,
    locks = 0,
    stored: any;
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.hostname, host);
    const path = url.pathname;
    if (path.endsWith('/token')) return Response.json({ access_token: 'fixture' });
    if (path.includes('/attributes/'))
      return Response.json({ type: 'pim_catalog_text', localizable: false, scopable: false });
    if (path.includes('/families/'))
      return Response.json({ code: 'tools', attributes: ['name', 'description'] });
    if (path.includes('/categories/')) return Response.json({ code: 'jax_demo_items' });
    if (path.endsWith('/products') && init.method === 'POST') {
      creates++;
      stored = JSON.parse(String(init.body));
      return new Response(null, { status: 201 });
    }
    assert.equal(path, '/api/rest/v1/products/' + productCode('demo', entry));
    return stored ? Response.json(stored) : new Response(null, { status: 404 });
  });
  const reserve = async () => {
    locks++;
  };
  assert.equal(await send('demo', entry, reserve), productCode('demo', entry));
  assert.equal(stored.enabled, false);
  await send('demo', entry, reserve);
  await assert.rejects(send('demo', { ...entry, name: 'Changed' }, reserve));
  assert.deepEqual([creates, locks], [1, 1]);
});

test('Salesforce confirms one inactive product, rejects conflicts and stops on an incomplete lookup', async t => {
  let created = 0, reserved = 0;
  let saved: any;
  let incomplete = true;
  t.mock.method(globalThis, 'fetch', async (url: URL | string, init: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/query')) {
      if (incomplete) return Response.json({});
      return Response.json({ totalSize: saved ? 1 : 0, records: saved ? [saved] : [] });
    }
    assert.equal(init.method, 'POST');
    assert(path.endsWith('/sobjects/Product2'));
    created++;
    saved = {...JSON.parse(String(init.body)), Id: '01t000000000000AAA'};
    return Response.json({ success: true, id: saved.Id });
  });
  const send = crmCatalogue({
    SALESFORCE_INSTANCE_URL: 'https://jax-dev-ed.develop.my.salesforce.com',
    SALESFORCE_ACCESS_TOKEN: 'fixture'
  });
  const reserve = async () => { reserved++ };
  await assert.rejects(send('demo', entry, reserve));
  assert.equal(reserved, 0);
  incomplete = false;
  const id = await send('demo', entry, reserve);
  assert.equal(saved.IsActive, false);
  assert.equal(await send('demo', entry, reserve), id);
  await assert.rejects(send('demo', {...entry, name: 'Other'}, reserve));
  assert.deepEqual([created, reserved], [1, 1]);
});
