import { salesforceSession } from '../../packages/connectors-real/src/connectors/salesforce';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { MongoClient } from 'mongodb';
import Stripe from 'stripe';
import { PackRepository, getVerifiedBusinessPackMetadata } from '@journeyax/business-pack';
import { HttpIqClient, provisionIqKeys, type IqContext, type KeyRow } from '@journeyax/jax-iq';
import { commercetools, salesforce } from '@journeyax/connectors-real';

import { erpReference, verifyDevPaidOrder, type DevPaidOrder } from './dev-paid-order';
import { OrderQueue, Hold, type Job } from './dev-order-queue';
import { nativeDocuments, syncDeal } from './dev-sync-ledger';

const env: Record<string, string> = parse(readFileSync('.env.development.local'));
const v = parse(readFileSync(env.JOURNEYAX_CONNECTORS_ENV_FILE || '.env.connectors.local'));
Object.assign(
  env,
  Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('DEV_SYNC_')))
);
const scope = { tenantId: env.RUNTIME_TENANT_ID, environmentId: 'dev' } as const;
const url = new URL(env.JAX_IQ_SERVICE_URL);
if (
  env.COMMERCE_ENVIRONMENT !== 'dev' ||
  env.REAL_CONNECTORS_ENVIRONMENT !== 'dev' ||
  !scope.tenantId ||
  !env.STRIPE_SECRET_KEY?.startsWith('sk_test_') ||
  !env.JAX_IQ_SIGNING_SECRET ||
  !['localhost', '127.0.0.1'].includes(url.hostname) ||
  url.protocol !== 'http:' ||
  !/^https:\/\/[a-z0-9-]+-dev-ed\.develop\.my\.salesforce\.com\/?$/.test(v.SALESFORCE_INSTANCE_URL) ||
  new URL(v.SALESFORCE_INSTANCE_URL).origin !== env.DEV_SYNC_SF_ORIGIN ||
  new URL(v.SAP_S4HANA_API_URL).origin !== env.DEV_SYNC_SAP_ORIGIN ||
  !env.DEV_SYNC_SAP_ORIGIN ||
  !v.CTP_PROJECT_KEY ||
  v.CTP_PROJECT_KEY !== env.DEV_SYNC_COMMERCE_PROJECT
)
  throw Error('DEV profile and vendor pins required');
const salesArea = JSON.parse(env.DEV_SYNC_SALES_AREA);
if (
  !salesArea?.salesOrganization ||
  !salesArea.salesTerms ||
  salesArea.destinationCountry !== 'NZ' ||
  !salesArea.distributionChannel ||
  !salesArea.division ||
  !salesArea.orderType
)
  throw Error('Reviewed sales terms required');
const mc = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 6000 });
const db = mc.db(env.MONGODB_DB_NAME),
  idb = mc.db(env.JAX_IQ_MONGODB_DB),
  keys = idb.collection('jax_iq_keys');
const queue = new OrderQueue(db, scope);
const client = new HttpIqClient({
  baseUrl: () => env.JAX_IQ_SERVICE_URL,
  secret: () => env.JAX_IQ_SIGNING_SECRET,
});
const stripe = new Stripe(env.STRIPE_SECRET_KEY, { timeout: 12000, maxNetworkRetries: 1 });
const deps = { fetchImpl: fetch, now: Date.now };
const ct = commercetools(v, deps),
  sf = salesforce(v, deps);
const sales = syncDeal(v),
  native = nativeDocuments(v);
const runId = randomUUID();
const check = (yes: unknown, reason: string) => {
  if (!yes) throw new Hold(reason);
};
async function active() {
  const pack = await new PackRepository(idb).loadActivePack(scope.tenantId, 'dev');
  const meta = getVerifiedBusinessPackMetadata(pack);
  if (!meta || meta.tenantId !== scope.tenantId || meta.environmentId !== 'dev') throw new Hold('scope');
  return { version: meta.version, checksum: meta.checksum };
}
async function handle(job: Job) {
  const orderNumber = job.row.orderId;
  const o: any = await db
    .collection('orders')
    .findOne({
      ...scope,
      orderId: orderNumber,
      status: 'paid',
      paymentMode: 'test',
      'commerceSync.status': 'ready',
    });
  if (
    !o ||
    !o.paidAt ||
    !o.principalId ||
    !o.workspaceId ||
    !o.commerceSync.eventId ||
    !o.stripeSessionId?.startsWith('cs_test_') ||
    o.paymentReceipt?.provider !== 'stripe' ||
    o.paymentReceipt.mode !== 'test' ||
    o.paymentReceipt.transactionId !== job.row.transaction ||
    o.externalPayment?.transactionId !== job.row.transaction ||
    o.externalOrder?.system !== 'commercetools' ||
    o.externalOrder.orderNumber !== orderNumber ||
    !o.externalOrder.orderId ||
    !o.externalPayment.paymentId ||
    !o.customerProfile?.canonicalId ||
    !o.customerProfile.email
  )
    throw new Hold('receipt');
  if (!/^ord_[a-f0-9]{32}$/.test(orderNumber) || !/^pi_[A-Za-z0-9]+$/.test(job.row.transaction))
    throw new Hold('invalid_receipt_id');
  const quote = await db
    .collection('quotes')
    .findOne({
      ...scope,
      quoteId: o.quoteId,
      version: o.quoteVersion,
      principalId: o.principalId,
      status: 'ordered',
      checkoutOrderId: orderNumber,
    });
  const release = await active();
  check(
    quote &&
      o.release.version === quote.release.version &&
      o.release.checksum === quote.release.checksum &&
      o.total === quote.total &&
      o.currency === quote.currency &&
      o.tax === quote.tax &&
      o.subtotal === quote.subtotal &&
      o.lines.length === quote.lines.length &&
      o.lines.every(
        (l: any, i: number) =>
          l.sku === quote.lines[i].sku &&
          l.quantity === quote.lines[i].quantity &&
          l.lineTotal === quote.lines[i].lineTotal
      ),
    'quote'
  );
  const staff = (groups: string[]): IqContext => ({
    ...scope,
    release,
    queryId: randomUUID(),
    correlationId: randomUUID(),
    principal: { id: 'dev-paid-order-worker', audience: 'staff', groups, subjects: [] },
  });
  const call = async (connector: typeof ct, name: string, args: any) => {
    const tool = connector.tools.find((t) => t.name === name && t.readOnly);
    if (!tool) throw new Hold('missing_source');
    return (await tool.run(args)).record;
  };
  const customer = o.customerProfile.canonicalId;
  const customerFacts = [
    'Customer.commerceCustomerId',
    'Customer.erpCustomerId',
    'Customer.crmAccountId',
    'Customer.crmContactId',
  ];
  const [session, cm, pay, crm, identity] = await Promise.all([
    stripe.checkout.sessions.retrieve(o.stripeSessionId, { expand: ['payment_intent.latest_charge'] }),
    call(ct, 'get_order', { orderId: orderNumber }),
    call(ct, 'get_order_payment_receipt', { orderNumber, transactionId: job.row.transaction }),
    call(sf, 'find_customer_profile', { email: o.customerProfile.email }),
    client.query(
      { operation: 'get', subject: { thing: 'Customer', canonicalId: customer }, facts: customerFacts },
      staff(['customer-service'])
    ),
  ]);
  const pi = session.payment_intent as Stripe.PaymentIntent,
    charge = pi?.latest_charge as Stripe.Charge;
  const grossMinor = o.paymentReceipt.amountMinor,
    netMinor = Math.round(o.subtotal * 100),
    taxMinor = Math.round(o.tax * 100);
  const currency = o.currency;
  check(
    currency === 'NZD' &&
      Number.isSafeInteger(grossMinor) &&
      grossMinor > 0 &&
      netMinor + taxMinor === grossMinor &&
      o.total === grossMinor / 100 &&
      o.paymentReceipt.currency === currency &&
      !session.livemode &&
      session.status === 'complete' &&
      session.payment_status === 'paid' &&
      session.metadata?.orderId === orderNumber &&
      session.currency?.toUpperCase() === currency &&
      session.amount_total === grossMinor &&
      pi.id === job.row.transaction &&
      pi.status === 'succeeded' &&
      pi.amount_received === grossMinor &&
      charge?.paid &&
      charge.captured &&
      !charge.disputed &&
      !charge.amount_refunded &&
      !charge.livemode,
    'provider'
  );
  check(
    cm?.orderId === o.externalOrder.orderId &&
      cm.orderNumber === orderNumber &&
      cm.customerId === o.customerProfile.references.commercetools.customerId &&
      cm.paymentState === 'Paid' &&
      cm.currency === currency &&
      cm.total === o.total &&
      cm.tax === o.tax &&
      cm.lines?.length === o.lines.length &&
      cm.lines.every(
        (l: any, i: number) =>
          l.sku === o.lines[i].sku && l.quantity === o.lines[i].quantity && l.total === o.lines[i].lineTotal
      ) &&
      pay?.orderId === cm.orderId &&
      pay.paymentId === o.externalPayment.paymentId &&
      pay.transactionId === job.row.transaction &&
      pay.linked &&
      pay.chargeSucceeded &&
      pay.amountMinor === grossMinor &&
      pay.currency === currency,
    'commerce'
  );
  if (
    !identity.ok ||
    identity.status !== 'complete' ||
    identity.records.length !== 1 ||
    identity.records[0].subject.canonicalId !== customer ||
    identity.sources.some((s) => s.sample || s.truncated)
  )
    throw new Hold('identity');
  const facts = identity.records[0].facts;
  const values = customerFacts.map((name) => {
    const matches = facts.filter((f) => f.fact === name),
      f = matches[0];
    if (
      matches.length !== 1 ||
      f.status !== 'ok' ||
      !f.source ||
      f.source.fromCache ||
      f.source.sample ||
      f.source.authority !== 'source_of_truth' ||
      typeof f.value !== 'string' ||
      !f.value
    )
      throw new Hold('identity');
    return f.value;
  });
  const [commerceCustomer, erpCustomer, crmAccount, crmContact] = values;
  check(
    !!cm.customerId &&
      commerceCustomer === cm.customerId &&
      crm?.accountId === crmAccount &&
      crm?.contactId === crmContact,
    'customer'
  );
  const previous = o.customerProfile.references.salesforce;
  if (previous.contactId !== crmContact || previous.accountId !== crmAccount) {
    check(
      (await keys.countDocuments({
        ...scope,
        thing: 'Customer',
        canonicalId: customer,
        keyKind: 'sf_contact_id',
        systemKey: previous.contactId,
        status: 'retired',
        evidence: 'real_field',
      })) === 1,
      'old_contact'
    );
  }
  const now = new Date().toISOString();
  const builtBy = { runId, releaseVersion: release.version, releaseChecksum: release.checksum };
  const bind = async (
    thing: KeyRow['thing'],
    canonicalId: string,
    system: KeyRow['system'],
    keyKind: KeyRow['keyKind'],
    systemKey: string
  ) => {
    const key = { ...scope, thing, system, keyKind, systemKey };
    const existing = await keys.findOne(key);
    if (existing) {
      check(
        existing.canonicalId === canonicalId && existing.status === 'matched' && existing.role === 'primary',
        'identity_conflict'
      );
      return;
    }
    if (process.argv.includes('--reconcile-only')) throw new Hold('read_only');
    await provisionIqKeys(
      idb,
      [
        {
          ...key,
          canonicalId,
          evidence: 'real_field',
          role: 'primary',
          status: 'matched',
          builtBy,
          firstSeenAt: now,
          lastVerifiedAt: now,
        },
      ],
      { ...scope, releaseVersion: release.version, releaseChecksum: release.checksum }
    );
  };
  if (process.argv.includes('--preflight')) return 'preflight';
  if (
    process.argv.includes('--reconcile-only') &&
    !(await keys.findOne({
      ...scope,
      thing: 'Opportunity',
      systemKey: cm.orderId,
      keyKind: 'ct_linked_order_id',
      status: 'matched',
    }))
  )
    throw new Hold('unlinked');
  const existingLink = await keys.findOne({
    ...scope,
    thing: 'Opportunity',
    system: 'commercetools',
    systemKey: cm.orderId,
    keyKind: 'ct_linked_order_id',
  });
  if (existingLink && (existingLink.status !== 'matched' || existingLink.role !== 'primary'))
    throw new Hold('identity_conflict');
  const opportunity = await sales(job, o, crmAccount, existingLink?.canonicalId);
  await bind('Opportunity', opportunity, 'salesforce', 'sf_opportunity_id', opportunity);
  await bind('Opportunity', opportunity, 'commercetools', 'ct_linked_order_id', cm.orderId);
  const lines = o.lines.map(({ sku, quantity }: any) => ({ sku, quantity }));
  const input: DevPaidOrder = {
    orderNumber,
    currency,
    netMinor,
    taxMinor,
    grossMinor,
    lines,
    commerceCustomer,
    crmAccount,
    crmContact,
    customer,
    opportunity,
    erpCustomer,
    materials: [],
  };
  const deal = await client.query(
    {
      operation: 'related',
      subject: { thing: 'Opportunity', canonicalId: opportunity },
      link: 'Opportunity.commerceOrder',
      facts: ['Order.number', 'Order.paymentState', 'Order.total'],
    },
    staff(['sales', 'customer-service'])
  );
  if (
    !deal.ok ||
    deal.status !== 'complete' ||
    deal.records.length !== 1 ||
    deal.records[0].subject.canonicalId !== orderNumber ||
    deal.records[0].facts.length !== 3 ||
    !deal.records[0].facts.every(
      (f) =>
        f.status === 'ok' &&
        f.source &&
        !f.source.sample &&
        !f.source.fromCache &&
        f.value ===
          (
            { 'Order.number': orderNumber, 'Order.paymentState': 'Paid', 'Order.total': o.total } as Record<
              string,
              unknown
            >
          )[f.fact]
    )
  )
    throw Error('CRM lookup');
  await job.save({ crmVerified: true, verifiedAt: now, grossMinor, taxMinor, currency });
  if (process.argv.includes('--reconcile-only') && !job.row.erpOrder) return 'crm_verified';
  const missing = [];
  for (const { sku } of lines) {
    const mapping = await keys
      .find({
        ...scope,
        thing: 'Product',
        system: 'sap-s4hana',
        canonicalId: sku,
        keyKind: 'sap_material_id',
        role: 'primary',
        status: 'matched',
        evidence: 'real_field',
      })
      .limit(2)
      .toArray();
    if (mapping.length !== 1) missing.push(sku);
    else input.materials.push(mapping[0].systemKey);
  }
  if (missing.length) throw new Hold('material_mapping');
  if (
    !lines.length ||
    lines.length > 50 ||
    new Set(input.materials).size !== lines.length ||
    o.shipping.address.country !== 'NZ' ||
    o.discount !== 0
  )
    throw new Hold('sales_scope');
  const grant = {
    ...scope,
    actionId: job.row.eventId || o.commerceSync.eventId,
    principalId: 'dev-paid-order-worker',
    releaseChecksum: release.checksum,
  };
  const terms = salesArea;
  if (terms.destinationCountry !== o.shipping.address.country) throw new Hold('destination');
  if (orderNumber === env.DEV_SYNC_REVIEWED_EXPORT) {
    if (
      !env.DEV_SYNC_REVIEWED_ORDER ||
      !env.DEV_SYNC_REVIEWED_F5 ||
      !(await keys.findOne({
        ...scope,
        thing: 'ErpSalesOrder',
        system: 'sap-s4hana',
        keyKind: 'sap_sales_order_id',
        canonicalId: env.DEV_SYNC_REVIEWED_ORDER,
        status: 'matched',
      }))
    )
      throw new Hold('reviewed_document_missing');
    job.row.erpOrder = env.DEV_SYNC_REVIEWED_ORDER;
    job.row.document = env.DEV_SYNC_REVIEWED_F5;
  }
  let nativeReceipt;
  try {
    nativeReceipt = await native(job, input, grant, terms);
  } catch (e: any) {
    if (e instanceof Hold) throw e;
    if (e.message?.includes('simulated tax amount differs')) throw new Hold('tax_parity');
    if (e.message?.includes('simulated net amount differs')) throw new Hold('price_parity');
    if (e.message?.includes('blocking diagnostics')) throw new Hold('simulation_incomplete');
    if (['conflict', 'rejected', 'invalid_arguments'].includes(e.code)) throw new Hold('sap_' + e.code);
    throw e;
  }
  const { orderId, document, tax } = nativeReceipt;
  await bind('ErpSalesOrder', orderId, 'sap-s4hana', 'sap_sales_order_id', orderId);
  await bind('ErpBillingDocument', document, 'sap-s4hana', 'sap_billing_doc_id', document);
  input.erpOrder = orderId;
  // A pre-existing, separately reviewed export can only be read, never recreated or inherited.
  if (tax !== taxMinor) {
    if (
      !env.DEV_SYNC_REVIEWED_EXPORT ||
      orderNumber !== env.DEV_SYNC_REVIEWED_EXPORT ||
      orderId !== env.DEV_SYNC_REVIEWED_ORDER ||
      document !== env.DEV_SYNC_REVIEWED_F5 ||
      taxMinor !== Number(env.DEV_SYNC_REVIEWED_TAX_MINOR)
    )
      throw new Hold('tax_parity');
    const prior = await keys.findOne({
      ...scope,
      thing: 'Opportunity',
      system: 'commercetools',
      keyKind: 'ct_linked_order_id',
      systemKey: cm.orderId,
      status: 'matched',
    });
    if (!prior || prior.canonicalId !== opportunity || !/^006[a-zA-Z0-9]{15}$/.test(opportunity))
      throw new Hold('tax_parity');
    const { query } = salesforceSession(v, deps);
    const note = await query(
      "SELECT Title,Body FROM Note WHERE ParentId='" +
        opportunity +
        "' AND Title='DEV tax exception: SAP " +
        orderId +
        ' / F5 ' +
        document +
        ' / GST ' +
        currency +
        ' ' +
        o.tax.toFixed(2) +
        "' LIMIT 2"
    );
    if (
      note.totalSize !== 1 ||
      !note.records[0].Body?.split('\n').some((s: string) => s.endsWith(' ' + orderNumber)) ||
      tax !== 0 ||
      taxMinor <= 0
    )
      throw new Hold('tax_parity');
    input.exportException = {
      orderNumber,
      erpOrder: orderId,
      document,
      opportunity,
      currency,
      taxDifferenceMinor: taxMinor,
    };
  }
  const report = await verifyDevPaidOrder(client, staff(['sales', 'customer-service']), input);
  await job.save({ iqVerified: true, posting: report.posting });
  return report.status || 'verified';
}

async function start() {
  let stop = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      stop = true;
    });
  const watch = process.argv.includes('--watch');
  if ((watch || process.argv.includes('--once')) && env.DEV_SYNC_ENABLED !== '1')
    throw Error('DEV automation disabled');
  if (
    process.argv.length !== 3 ||
    !['--once', '--watch', '--preflight', '--reconcile-only'].includes(process.argv[2])
  )
    throw Error('Choose a worker mode');
  do {
    try {
      if (process.argv.includes('--preflight') || process.argv.includes('--reconcile-only')) {
        const orders = db
          .collection('orders')
          .find({ ...scope, status: 'paid', paymentMode: 'test', 'commerceSync.status': 'ready' })
          .sort({ paidAt: -1 });
        for await (const record of orders) {
          const saved = await queue.jobs.findOne({ ...scope, orderId: record.orderId });
          const job = {
            row: {
              ...saved,
              _id: record._id,
              orderId: record.orderId,
              transaction: record.paymentReceipt.transactionId,
            },
            save: async () => {},
            reserve: async () => {
              throw new Hold('lookup_only');
            },
          };
          try {
            console.log('Readback', await handle(job));
          } catch (e) {
            console.log('Readback', e instanceof Hold ? e.message : 'unavailable');
            process.exitCode = 1;
          }
        }
        return;
      }
      await queue.discover(db);
      await queue.drain(handle);
      const summary = await queue.jobs
        .aggregate([
          { $match: scope },
          {
            $group: {
              _id: { state: '$state', reason: '$reason', crm: '$crmVerified', iq: '$iqVerified' },
              count: { $sum: 1 },
            },
          },
        ])
        .toArray();
      console.log('Paid order sync', JSON.stringify(summary));
    } catch (e) {
      if (!watch) throw e;
      console.error('DEV order sync unavailable. Retrying.');
    }
    if (!stop && watch) await new Promise((done) => setTimeout(done, 30000));
  } while (!stop && watch);
}
start()
  .catch((e) => {
    console.error('DEV sync stopped', e.code || e.name);
    process.exitCode = 1;
  })
  .finally(() => mc.close());
