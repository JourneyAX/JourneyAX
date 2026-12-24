import { type IqClient, type IqContext, type IqQuery, type IqRecord } from '@journeyax/jax-iq';
import { randomUUID } from 'node:crypto';

type Checkout = {
  orderNumber: string;
  currency: string;
  netMinor: number;
  taxMinor: number;
  grossMinor: number;
  lines: { sku: string; quantity: number }[];
  commerceCustomer: string;
  crmAccount: string;
  crmContact: string;
  customer: string;
  opportunity: string;
};

export type DevPaidOrder = Checkout & {
  erpCustomer: string;
  erpOrder?: string;
  /** A single, independently reviewed demo export. Cannot waive another order or discrepancy. */
  exportException?: {
    orderNumber: string; erpOrder: string; document: string; opportunity: string;
    currency: string; taxDifferenceMinor: number;
  };
  /** Material IDs verified against the native order lines, in the same order as the receipt. */
  materials: string[];
};

/** Read back a single approved DEV receipt. Context comes from the authenticated harness,
 * never a chat argument. This has no write, publication or retry authority. */
export async function verifyDevPaidOrder(client: IqClient, context: IqContext, receipt: DevPaidOrder) {
  if (context.environmentId !== 'dev' || context.principal.audience !== 'staff') throw Error('DEV staff scope required');
  const get = async (thing: string, canonicalId: string, fields: string[], link?: string) => {
    const subject = { thing, canonicalId };
    const query: IqQuery = link ? { operation: 'related', subject, link, facts: fields } : { operation: 'get', subject, facts: fields };
    const queryId = randomUUID();
    const reply = await client.query(query, { ...context, queryId });
    if (!reply.ok || reply.queryId !== queryId || !reply.sources.length || !reply.untrustedText || reply.status !== 'complete' || !reply.records.length ||
        reply.sources.some(s => s.sample || s.truncated) || reply.pages?.some(p => p.more) ||
        reply.release.version !== context.release.version || reply.release.checksum !== context.release.checksum) {
      throw Error('Incomplete DEV source read: ' + (link || thing));
    }
    return reply.records;
  };
  const check = (row: IqRecord, field: string, system: string, expected: unknown) => {
    const found = row.facts.filter(f => f.fact === field);
    const fact = found[0];
    if (expected === undefined || found.length !== 1 || fact.status !== 'ok' || !fact.source || fact.source.system !== system ||
        fact.source.authority !== 'source_of_truth' || fact.source.sample || fact.source.fromCache ||
        fact.value !== expected) throw Error('Source discrepancy: ' + field);
    return fact;
  };
  const exact = (rows: IqRecord[], thing: string, id: string) => {
    if (rows.length !== 1 || rows[0].subject.thing !== thing || rows[0].subject.canonicalId !== id) throw Error('Ambiguous or wrong ' + thing);
    return rows[0];
  };

  const { orderNumber, currency, netMinor, taxMinor, grossMinor } = receipt;
  const reference = erpReference(orderNumber);
  if (!/^[A-Z]{3}$/.test(currency) || !orderNumber || !receipt.customer || !receipt.opportunity || !receipt.erpCustomer ||
      !receipt.crmAccount || !receipt.crmContact || !receipt.commerceCustomer ||
      ![netMinor, taxMinor, grossMinor].every(n => Number.isSafeInteger(n) && n >= 0) ||
      netMinor + taxMinor !== grossMinor || grossMinor === 0 || !receipt.lines.length ||
      new Set(receipt.lines.map(l => l.sku)).size !== receipt.lines.length ||
      new Set(receipt.materials).size !== receipt.lines.length || receipt.materials.length !== receipt.lines.length || receipt.materials.some(id => !id) ||
      receipt.lines.some(line => !line.sku || !Number.isSafeInteger(line.quantity) || line.quantity < 1)) throw Error('Invalid paid receipt');

  const crm = 'salesforce', commerce = 'commercetools', erp = 'sap-s4hana';
  const customer = exact(await get('Customer', receipt.customer, ['Customer.crmAccountId', 'Customer.crmContactId',
    'Customer.erpCustomerId', 'Customer.commerceCustomerId']), 'Customer', receipt.customer);
  check(customer, 'Customer.crmAccountId', crm, receipt.crmAccount);
  check(customer, 'Customer.crmContactId', crm, receipt.crmContact);
  check(customer, 'Customer.erpCustomerId', erp, receipt.erpCustomer);
  check(customer, 'Customer.commerceCustomerId', commerce, receipt.commerceCustomer);

  const deal = exact(await get('Opportunity', receipt.opportunity, ['Opportunity.id', 'Opportunity.name', 'Opportunity.accountId', 'Opportunity.won']), 'Opportunity', receipt.opportunity);
  check(deal, 'Opportunity.id', crm, receipt.opportunity);
  check(deal, 'Opportunity.accountId', crm, receipt.crmAccount);
  check(deal, 'Opportunity.won', crm, true);
  const name = deal.facts.find(f => f.fact === 'Opportunity.name')?.value;
  if (typeof name !== 'string' || !name.split(/\s+/).includes(orderNumber)) throw Error('Missing exact CRM order reference');
  check(deal, 'Opportunity.name', crm, name);

  const orderFields = ['Order.number', 'Order.paymentState', 'Order.total'];
  const linked = exact(await get('Opportunity', receipt.opportunity, orderFields, 'Opportunity.commerceOrder'), 'Order', orderNumber);
  const order = exact(await get('Order', orderNumber, [...orderFields, 'Order.lines']), 'Order', orderNumber);
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  if (digits === undefined) throw Error('Unknown currency scale');
  const scale = 10 ** digits;
  for (const row of [linked, order]) {
    check(row, 'Order.number', commerce, orderNumber);
    check(row, 'Order.paymentState', commerce, 'Paid');
    if (check(row, 'Order.total', commerce, grossMinor / scale).contract?.currency !== currency) throw Error('Commerce currency mismatch');
  }
  const lines = order.facts.find(f => f.fact === 'Order.lines')?.value;
  check(order, 'Order.lines', commerce, lines);
  if (!Array.isArray(lines) || lines.length !== receipt.lines.length ||
      !receipt.lines.every(item => lines.some(row => row?.sku === item.sku && row.quantity === item.quantity)) ||
      lines.some(row => {
        const minor = row?.total * scale;
        return !Number.isFinite(row?.total) || minor < 0 || !Number.isSafeInteger(Math.round(minor)) || Math.abs(minor - Math.round(minor)) > 1e-6;
      }) ||
      lines.reduce((sum, row) => sum + Math.round(row.total * scale), 0) !== netMinor) throw Error('Commerce lines differ');

  const headers = ['ErpSalesOrder.orderNumber', 'ErpSalesOrder.customerReference', 'ErpSalesOrder.soldTo', 'ErpSalesOrder.currency', 'ErpSalesOrder.netAmount'];
  // Use the complete customer relation, not a first-page match or the customer's most recent order.
  const sales = await get('Customer', receipt.customer, headers, 'Customer.erpOrders');
  const matching = sales.filter(row => row.facts.some(f => f.fact === 'ErpSalesOrder.customerReference' && f.value === reference));
  if (matching.length !== 1) throw Error('Missing or ambiguous ERP customer reference');
  const orderId = matching[0].subject.canonicalId;
  if (!/^\d{1,10}$/.test(orderId) || (receipt.erpOrder && receipt.erpOrder !== orderId)) throw Error('Wrong ERP identity');
  const native = exact(matching, 'ErpSalesOrder', orderId);
  check(native, 'ErpSalesOrder.orderNumber', erp, orderId);
  check(native, 'ErpSalesOrder.customerReference', erp, reference);
  check(native, 'ErpSalesOrder.soldTo', erp, receipt.erpCustomer);
  check(native, 'ErpSalesOrder.currency', erp, currency);
  if (check(native, 'ErpSalesOrder.netAmount', erp, netMinor / scale).contract?.currency !== currency) throw Error('ERP currency mismatch');
  const products = await get('ErpSalesOrder', orderId, ['Product.erpMaterialId'], 'ErpSalesOrder.products');
  if (products.length !== receipt.lines.length) throw Error('ERP product count differs');
  receipt.lines.forEach((line, i) => {
    const product = exact(products.filter(p => p.subject.canonicalId === line.sku), 'Product', line.sku);
    check(product, 'Product.erpMaterialId', erp, receipt.materials[i]);
  });
  const bills = await get('ErpSalesOrder', orderId, ['ErpBillingDocument.documentNumber', 'ErpBillingDocument.billingType',
    'ErpBillingDocument.soldTo', 'ErpBillingDocument.currency', 'ErpBillingDocument.netAmount', 'ErpBillingDocument.taxAmount',
    'ErpBillingDocument.grossAmount', 'ErpBillingDocument.accountingDocument', 'ErpBillingDocument.accountingTransferStatus',
    'ErpBillingDocument.cancelled'], 'ErpSalesOrder.billingDocuments');
  const document = bills[0].subject.canonicalId;
  const bill = exact(bills, 'ErpBillingDocument', document);
  if (!/^\d{1,10}$/.test(document)) throw Error('Invalid billing identity');
  check(bill, 'ErpBillingDocument.documentNumber', erp, document);
  check(bill, 'ErpBillingDocument.billingType', erp, 'F5');
  check(bill, 'ErpBillingDocument.soldTo', erp, receipt.erpCustomer);
  check(bill, 'ErpBillingDocument.currency', erp, currency);
  check(bill, 'ErpBillingDocument.cancelled', erp, false);
  check(bill, 'ErpBillingDocument.accountingDocument', erp, '');
  check(bill, 'ErpBillingDocument.accountingTransferStatus', erp, 'D');
  const amount = (field: string) => {
    const path = 'ErpBillingDocument.' + field;
    const value = bill.facts.find(f => f.fact === path)?.value;
    if (typeof value !== 'number' || check(bill, path, erp, value).contract?.currency !== currency) throw Error('Billing currency mismatch');
    const minor = Math.round(value * scale);
    if (!Number.isSafeInteger(minor) || minor < 0 || value !== minor / scale) throw Error('Invalid ' + path);
    return minor;
  };
  const net = amount('netAmount'), tax = amount('taxAmount'), gross = amount('grossAmount');
  if (net !== netMinor) throw Error('Source discrepancy: ErpBillingDocument.netAmount');
  const approval = receipt.exportException;
  if (approval) {
    if (approval.orderNumber !== orderNumber || approval.erpOrder !== orderId || approval.document !== document ||
        approval.opportunity !== receipt.opportunity || approval.currency !== currency ||
        taxMinor <= 0 || tax !== 0 || gross !== net || approval.taxDifferenceMinor !== taxMinor || grossMinor - gross !== taxMinor) {
      throw Error('Unapproved export difference');
    }
    return { orderId, document, posting: false, type: 'F5', status: 'tax_exception',
      currency, paidMinor: grossMinor, proFormaMinor: gross, differenceMinor: taxMinor } as const;
  }
  if (tax !== taxMinor) throw Error('Source discrepancy: ErpBillingDocument.taxAmount');
  if (gross !== grossMinor) throw Error('Source discrepancy: ErpBillingDocument.grossAmount');
  return { orderId, document, posting: false, type: 'F5' } as const;
}

/** The native reference has 35 characters. Only the precise generated format has a reversible prefix. */
export function erpReference(orderNumber: string): string {
  if (typeof orderNumber !== 'string') throw Error('Invalid SAP reference');
  if (/^ord_[0-9a-f]{32}$/.test(orderNumber)) return orderNumber.slice(4);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,34}$/.test(orderNumber) || /^[0-9a-f]{32}$/i.test(orderNumber)) throw Error('Ambiguous SAP reference');
  return orderNumber;
}
