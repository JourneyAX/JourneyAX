import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { akeneoCatalogue, productCode } from './pim-channels';
import { salesforceSession } from '../../packages/connectors-real/src/connectors/salesforce';
const profile = parse(readFileSync('.env.development.local'));
const v = parse(readFileSync(profile.JOURNEYAX_CONNECTORS_ENV_FILE || '.env.connectors.local'));
if (
  profile.COMMERCE_ENVIRONMENT !== 'dev' ||
  profile.REAL_CONNECTORS_ENVIRONMENT !== 'dev' ||
  !profile.RUNTIME_TENANT_ID
)
  throw Error('DEV scope required');

async function inspect() {
  if (
    !/^https:\/\/[a-z0-9-]+-dev-ed\.develop\.my\.salesforce\.com\/?$/.test(v.SALESFORCE_INSTANCE_URL) ||
    new URL(v.SALESFORCE_INSTANCE_URL).origin !== profile.DEV_SYNC_SF_ORIGIN
  )
    throw Error('Pin DEV Salesforce');
  const { api, query } = salesforceSession(v, { fetchImpl: fetch, now: Date.now });
  const obj = await api('GET', '/sobjects/Product2/describe');
  const needed = ['Name', 'ProductCode', 'Description', 'IsActive'];
  if (
    !obj.queryable ||
    !obj.createable ||
    !needed.every((code) => obj.fields.some((f: any) => f.name === code && f.createable))
  )
    throw Error('Product permission needed');
  const prefix = productCode(profile.RUNTIME_TENANT_ID, {
    sku: 'check',
    name: '',
    description: '',
    material: '',
    category: '',
  }).slice(0, -5);
  const count = await query("SELECT COUNT() FROM Product2 WHERE ProductCode LIKE '" + prefix + "%'");
  console.log('Salesforce Product2', {
    read: obj.queryable,
    create: obj.createable,
    edit: obj.updateable,
    existing: count.totalSize,
  });
  if (!v.AKENEO_BASE_URL) {
    console.log('Akeneo: dedicated DEV tenant not configured.');
    process.exitCode = 2;
    return;
  }
  if (new URL(v.AKENEO_BASE_URL).origin !== profile.PIM_AKENEO_ORIGIN) throw Error('Pin DEV Akeneo');
  const akeneo = akeneoCatalogue(v);
  await akeneo.checkConnection();
  console.log('Akeneo: family, attributes and category validated');
}
inspect().catch(() => {
  console.error('PIM preflight failed. Check the pinned DEV origin, permissions and field mapping.');
  process.exitCode = 1;
});
