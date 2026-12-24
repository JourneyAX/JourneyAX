import './setup/no-world';
import assert from 'node:assert/strict';
import test from 'node:test';
import { erpReference, verifyDevPaidOrder, type DevPaidOrder } from '../../../scripts/integrations/dev-paid-order';
import type { IqClient, IqContext, IqQuery } from '../src';

const order = 'ord_' + '12345678'.repeat(4);
const receipt: DevPaidOrder = {
  orderNumber: order, currency: 'NZD', netMinor: 1000, taxMinor: 150, grossMinor: 1150,
  customer: 'buyer', crmAccount: 'account', crmContact: 'contact', commerceCustomer: 'shopper',
  opportunity: 'deal', erpCustomer: 'sold-to', erpOrder: '37',
  lines: [{ sku: 'A', quantity: 1 }], materials: ['material-a'],
};
const scope: IqContext = { tenantId: 'merchant', environmentId: 'dev', queryId: 'test', correlationId: 'check',
  release: { version: '1', checksum: 'digest' }, principal: { id: 'reviewer', audience: 'staff', groups: ['sales'], subjects: [] } };

// Replay only a bounded IQ read. The expected totals come from the receipt, never from the billing reply.
function source(change?: (reply: any, query: IqQuery) => void): IqClient {
  const data: Record<string, [string, string, Record<string, unknown>]> = {
    Customer: ['salesforce', 'buyer', { crmAccountId: 'account', crmContactId: 'contact', erpCustomerId: 'sold-to', commerceCustomerId: 'shopper' }],
    Opportunity: ['salesforce', 'deal', { id: 'deal', name: 'Sale ' + order, accountId: 'account', won: true }],
    Order: ['commercetools', order, { number: order, paymentState: 'Paid', total: 11.5, lines: [{ sku: 'A', quantity: 1, total: 10 }] }],
    ErpSalesOrder: ['sap-s4hana', '37', { orderNumber: '37', customerReference: order.slice(4), soldTo: 'sold-to', currency: 'NZD', netAmount: 10 }],
    Product: ['sap-s4hana', 'A', { erpMaterialId: 'material-a' }],
    ErpBillingDocument: ['sap-s4hana', '981', { documentNumber: '981', billingType: 'F5', cancelled: false,
      accountingDocument: '', accountingTransferStatus: 'D', soldTo: 'sold-to', currency: 'NZD', netAmount: 10, taxAmount: 1.5, grossAmount: 11.5 }],
  };
  return { async query(request, ctx) {
    if (request.operation !== 'get' && request.operation !== 'related') throw Error('Unexpected operation');
    const thing = request.facts![0].split('.')[0];
    const [system, canonicalId, values] = data[thing];
    const facts = request.facts!.map(fact => ({
      fact, status: 'ok', value: values[fact.split('.')[1]], contract: { currency: 'NZD' },
      source: { system: fact === 'Customer.erpCustomerId' ? 'sap-s4hana' : fact === 'Customer.commerceCustomerId' ? 'commercetools' : system,
        authority: 'source_of_truth', sample: false, fromCache: false },
    }));
    const reply: any = { ok: true, queryId: ctx.queryId, release: ctx.release, status: 'complete',
      untrustedText: true, sources: [{ system, sample: false, truncated: false }], records: [{ subject: { thing, canonicalId }, facts }] };
    change?.(reply, request);
    return reply;
  } };
}

test('exact receipt and unposted pro forma reconcile without a shortened reference', async () => {
  assert.equal(erpReference(order), order.slice(4));
  assert.throws(() => erpReference(order.slice(4)));
  assert.throws(() => erpReference('ord_' + 'z'.repeat(32)));
  assert.throws(() => erpReference('x'.repeat(36)));
  assert.deepEqual(await verifyDevPaidOrder(source(), scope, { ...receipt, erpOrder: undefined }), { orderId: '37', document: '981', type: 'F5', posting: false });
});

test('a prior order for the same customer and product cannot stand in for the sale', async () => {
  await assert.rejects(verifyDevPaidOrder(source((r, q) => {
    if (q.operation === 'related' && q.link === 'Customer.erpOrders') r.records[0].facts[1].value = 'old-order';
  }), scope, receipt), /ERP customer reference/);
  await assert.rejects(verifyDevPaidOrder(source(), scope, { ...receipt, lines: [{ sku: 'A', quantity: 2 }] }), /Commerce lines/);
  await assert.rejects(verifyDevPaidOrder(source(), scope, { ...receipt, erpOrder: '99' }), /ERP identity/);
  await assert.rejects(verifyDevPaidOrder(source(), scope, { ...receipt, crmAccount: 'other' }), /crmAccountId/);
});

test('rejects wrong tax, duplicate links, cancelled, posted or non-pro-forma invoices', async () => {
  for (const [field, value] of Object.entries({ taxAmount: 0, accountingDocument: '1', accountingTransferStatus: 'C', cancelled: true, billingType: 'F2', grossAmount: 10 })) {
    await assert.rejects(verifyDevPaidOrder(source(r => {
      const fact = r.records[0].facts.find((f: any) => f.fact === 'ErpBillingDocument.' + field);
      if (fact) fact.value = value;
    }), scope, receipt), new RegExp('ErpBillingDocument.' + field));
  }
  await assert.rejects(verifyDevPaidOrder(source((r,q) => {
    if (q.operation === 'related' && q.link === 'ErpSalesOrder.billingDocuments') r.records.push(r.records[0]);
  }), scope, receipt), /ErpBillingDocument/);
});

test('rejects non-DEV scopes, stale or incomplete reads and untrusted bindings', async () => {
  await assert.rejects(verifyDevPaidOrder(source(), { ...scope, environmentId: 'production' }, receipt), /DEV staff/);
  for (const modify of [
    (r: any) => { r.status = 'partial'; },
    (r: any) => { r.sources[0].truncated = true; },
    (r: any) => { r.release = { ...r.release, version: 'old' }; },
    (r: any) => { r.records[0].facts[0].source.fromCache = true; },
    (r: any) => { r.records[0].facts[0].source.sample = true; },
  ]) await assert.rejects(verifyDevPaidOrder(source(modify), scope, receipt));
});

test('zero-tax DEV exports are reported as exceptions only on the exact approved native documents', async () => {
  const exportException = { orderNumber: order, erpOrder: '37', document: '981', opportunity: 'deal', currency: 'NZD', taxDifferenceMinor: 150 };
  const zero = source(r => {
    for (const f of r.records[0].facts) {
      if (f.fact === 'ErpBillingDocument.taxAmount') f.value = 0;
      if (f.fact === 'ErpBillingDocument.grossAmount') f.value = 10;
    }
  });
  await assert.rejects(verifyDevPaidOrder(zero, scope, receipt), /taxAmount/);
  assert.deepEqual(await verifyDevPaidOrder(zero, scope, { ...receipt, exportException }),
    { orderId: '37', document: '981', posting: false, type: 'F5', status: 'tax_exception',
      currency: 'NZD', paidMinor: 1150, proFormaMinor: 1000, differenceMinor: 150 });
  for (const mismatch of [{ taxDifferenceMinor: 149 }, { orderNumber: 'other' }, { erpOrder: '38' }, { document: '982' },
    { currency: 'USD' }, { opportunity: 'different' }]) {
    await assert.rejects(verifyDevPaidOrder(zero, scope, { ...receipt, exportException: { ...exportException, ...mismatch } }), /Unapproved export/);
  }
  await assert.rejects(verifyDevPaidOrder(source(), scope, { ...receipt, exportException }), /Unapproved export/);
});
