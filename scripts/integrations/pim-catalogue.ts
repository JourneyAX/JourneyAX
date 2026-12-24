import { MongoClient } from 'mongodb';
import { parse } from 'dotenv';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { SapODataClient, sapService } from '../../packages/connectors-real/src/connectors/sap-odata';
import { akeneoCatalogue, crmCatalogue, productCode } from './pim-channels';
import { cleanCopy, missing, type Product } from '../../apps/backoffice-admin/src/lib/pim';

const profile = parse(readFileSync('.env.development.local'));
const env = parse(readFileSync(profile.JOURNEYAX_CONNECTORS_ENV_FILE || '.env.connectors.local'));
const tenantId = profile.RUNTIME_TENANT_ID;
const scope = { tenantId, environmentId: 'dev' };
const command = process.argv[2],
  limit = Number(process.argv[3] || 10);
if (
  profile.COMMERCE_ENVIRONMENT !== 'dev' ||
  profile.REAL_CONNECTORS_ENVIRONMENT !== 'dev' ||
  !tenantId ||
  !Number.isInteger(limit) ||
  limit < 1 ||
  limit > 100 ||
  !['preview', 'stage', 'salesforce', 'akeneo'].includes(command)
)
  throw Error('Expected a scoped DEV profile and preview, stage, salesforce or akeneo with 1–100 items');
const mc = new MongoClient(profile.MONGODB_URI);
const db = mc.db(profile.MONGODB_DB_NAME);
const rows = db.collection<Product & typeof scope>('jax_pim_products');
const keys = mc.db(profile.JAX_IQ_MONGODB_DB).collection('jax_iq_keys');
const source = {
  ...scope,
  thing: 'Product',
  system: 'sap-s4hana',
  keyKind: 'sap_material_id',
  status: 'matched',
  role: 'primary',
};
const compact = (s: unknown) => (typeof s === 'string' ? s.trim() : '');

async function stage() {
  if (!profile.DEV_SYNC_SAP_ORIGIN || new URL(env.SAP_S4HANA_API_URL).origin !== profile.DEV_SYNC_SAP_ORIGIN)
    throw Error('Check DEV ERP pin');
  const sap = new SapODataClient(env, { fetchImpl: fetch, now: Date.now });
  const service = sapService(env, 'PRODUCT');
  const cursor = await db.collection('jax_pim_imports').findOne(scope);
  const links = await keys
    .find({ ...source, ...(cursor ? { canonicalId: { $gt: cursor.sku } } : {}) })
    .sort({ canonicalId: 1 })
    .limit(limit)
    .toArray();
  let added = 0;
  const advance = async (sku: string, held: boolean) => {
    if (command === 'stage')
      await db
        .collection('jax_pim_imports')
        .updateOne(scope, { $max: { sku }, ...(held ? { $addToSet: { held: sku } } : {}) }, { upsert: true });
  };
  for (const link of links) {
    const sku = link.canonicalId,
      material = link.systemKey;
    const match = await db
      .collection('products')
      .find(
        { projectId: tenantId, parentSku: sku },
        { projection: { name: 1, category: 1, description: 1, specs: 1, categoryPath: 1, discontinued: 1 } }
      )
      .limit(2)
      .toArray();
    const list = async (entity: string, fields: string[], lang = false) =>
      sap.list(service, entity, {
        fields,
        limit: 2,
        predicates: [
          { field: 'Product', value: material },
          ...(lang ? [{ field: 'Language', value: profile.PIM_LANGUAGE || 'EN' }] : []),
        ],
      });
    const master = await list('A_Product', [
      'Product',
      'ProductType',
      'BaseUnit',
      'ProductGroup',
      'IsMarkedForDeletion',
    ]);
    const row = master.records[0];
    if (
      master.more ||
      master.records.length !== 1 ||
      row.Product !== material ||
      row.IsMarkedForDeletion !== false ||
      !row.BaseUnit ||
      match.length !== 1 ||
      match[0].discontinued
    ) {
      await advance(sku, true);
      console.log('Held for source review', sku);
      continue;
    }
    const titles = await list('A_ProductDescription', ['Product', 'Language', 'ProductDescription'], true);
    const sourceName =
      titles.records.length === 1 && !titles.more ? compact(titles.records[0].ProductDescription) : '';
    const p = match[0];
    const copy = cleanCopy({
      name: compact(p.name) || sourceName,
      category: compact(p.category),
      description: compact(p.description).slice(0, 4000),
    });
    const entry = {
      ...scope,
      source: 'SAP',
      sku,
      material,
      unit: row.BaseUnit,
      sourceName,
      productType: row.ProductType,
      group: row.ProductGroup,
      path: Array.isArray(p.categoryPath) ? p.categoryPath.filter((v: unknown) => typeof v === 'string') : [],
      specs: Object.entries(p.specs || {})
        .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
        .slice(0, 80)
        .map(([name, value]) => ({ name, value: String(value) })),
      ...copy,
      status: 'draft' as const,
      revision: 1,
      editor: 'erp-import',
      channels: {},
      history: [{ actor: 'erp-import', action: 'import', at: new Date().toISOString() }],
    };
    productCode(tenantId, entry);
    if (command === 'stage') {
      const result = await rows.updateOne({ ...scope, sku }, { $setOnInsert: entry }, { upsert: true });
      added += result.upsertedCount;
      await advance(sku, false);
    }
    console.log(command, sku, missing(copy).length ? 'needs content' : 'ready to review');
  }
  console.log({ mapped: await keys.countDocuments(source), read: links.length, added });
}

async function publish() {
  const channel = command;
  if (!profile.PIM_PUBLISH_TARGETS?.split(',').includes(channel) || profile.PIM_PUBLISH_TENANT !== tenantId)
    throw Error('Channel uploads are on hold. Require an explicit DEV tenant and channel release.');
  if (
    channel === 'salesforce' &&
    !/^https:\/\/[a-z0-9-]+-dev-ed\.develop\.my\.salesforce\.com\/?$/.test(env.SALESFORCE_INSTANCE_URL)
  )
    throw Error('Developer Edition required');
  if (
    channel === 'salesforce' &&
    new URL(env.SALESFORCE_INSTANCE_URL).origin !== profile.PIM_SALESFORCE_ORIGIN
  )
    throw Error('Check DEV org pin');
  if (channel === 'akeneo' && new URL(env.AKENEO_BASE_URL).origin !== profile.PIM_AKENEO_ORIGIN)
    throw Error('Check DEV PIM pin');
  const send = channel === 'salesforce' ? crmCatalogue(env) : akeneoCatalogue(env);
  const status = 'channels.' + channel + '.status',
    path = 'channels.' + channel;
  const filter = {
    ...scope,
    status: 'approved' as const,
    [status]: { $nin: ['verified', 'running', 'uncertain'] },
  };
  for (const item of await rows.find(filter).sort({ sku: 1 }).limit(limit).toArray()) {
    if (missing(item).length || !item.history.some((e) => e.action === 'approve' && e.actor !== item.editor))
      continue;
    if ((await keys.countDocuments({ ...source, canonicalId: item.sku, systemKey: item.material })) !== 1)
      continue;
    const job = randomUUID();
    const current = await rows.findOneAndUpdate(
      { ...filter, _id: item._id, revision: item.revision },
      { $set: { [path]: { status: 'running', job, at: new Date().toISOString() } } },
      { returnDocument: 'after' }
    );
    if (!current) continue;
    const owned = { ...scope, _id: item._id, revision: item.revision, [path + '.job']: job };
    let attempted = false;
    try {
      const reference = await send(tenantId, current, async () => {
        if (attempted) throw Error('Duplicate submission');
        const lock = await rows.updateOne(
          { ...owned, [status]: 'running' },
          { $set: { [status]: 'uncertain' } }
        );
        if (!lock.modifiedCount) throw Error('Lock lost');
        attempted = true;
      });
      await rows.updateOne(owned, {
        $set: { [path]: { status: 'verified', reference, at: new Date().toISOString() } },
        $push: {
          history: { actor: 'publisher', action: 'verified ' + channel, at: new Date().toISOString() },
        },
      });
      console.log(channel, item.sku, 'verified');
    } catch {
      await rows.updateOne(owned, { $set: { [status]: attempted ? 'uncertain' : 'blocked' } });
      console.log(
        channel,
        item.sku,
        attempted ? 'reconcile before retry' : 'check connection or existing product'
      );
      process.exitCode = 1;
    }
  }
}
async function main() {
  if (command === 'preview') return stage();
  await db.collection('jax_pim_imports').createIndex({ tenantId: 1, environmentId: 1 }, { unique: true });
  await rows.createIndex({ tenantId: 1, environmentId: 1, sku: 1 }, { unique: true });
  await rows.createIndex({ tenantId: 1, environmentId: 1, material: 1 }, { unique: true });
  return command === 'stage' ? stage() : publish();
}
main()
  .catch((e) => {
    console.error('PIM operation failed', e.code || e.name);
    process.exitCode = 1;
  })
  .finally(() => mc.close());
