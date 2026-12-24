import type { Job } from './dev-order-queue';
import { Hold } from './dev-order-queue';
import { erpReference, type DevPaidOrder } from './dev-paid-order';
import { sapS4hana } from '../../packages/connectors-real/src/connectors/sap-s4hana';
import { SapODataClient, sapService } from '../../packages/connectors-real/src/connectors/sap-odata';
import { salesforceSession } from '../../packages/connectors-real/src/connectors/salesforce';
import type { Env, ToolExecutionContext } from '../../packages/connectors-real/src/types';

export function syncDeal(env: Env) {
  const { api, query } = salesforceSession(env, { fetchImpl: fetch, now: Date.now });
  return async (job: Job, o: any, account: string, priorId?: string) => {
    if (!/^ord_[0-9a-f]{32}$/.test(o.orderId) || !/^001[a-zA-Z0-9]{15}$/.test(account))
      throw new Hold('invalid_reference');
    const name = 'JourneyAX DEV | ' + o.orderId;
    const ref = erpReference(o.orderId);
    const sku = o.lines.map((l: any) => l.sku + ' x ' + l.quantity).join(', ');
    const description = [
      'JourneyAX DEV | Stripe test mode | paid',
      'Commerce order: ' + o.orderId,
      'commercetools ID: ' + o.externalOrder.orderId,
      'SKU ' + sku,
      o.currency +
        ' net ' +
        o.subtotal.toFixed(2) +
        ' | GST ' +
        o.tax.toFixed(2) +
        ' | paid ' +
        o.total.toFixed(2),
      'Stripe test payment: ' + o.paymentReceipt.transactionId,
      'SAP customer reference: ' + ref,
    ].join('\n');
    const lookup = async () => {
      const result = await query(
        "SELECT Id,Name,Description,IsWon,AccountId FROM Opportunity WHERE Name = '" + name + "' LIMIT 2"
      );
      if (!result.totalSize && !result.records.length) return;
      const row = result.records[0];
      if (
        result.totalSize !== 1 ||
        result.records.length !== 1 ||
        !/^006[a-zA-Z0-9]{15}$/.test(row?.Id) ||
        row.Name !== name ||
        row.AccountId !== account ||
        !row.IsWon ||
        ![o.orderId, o.externalOrder.orderId, o.paymentReceipt.transactionId].every((x) =>
          row.Description?.includes(x)
        )
      )
        throw new Hold('crm_conflict');
      return row.Id as string;
    };
    let id = await lookup();
    if (!id) {
      if (job.row.opportunity || priorId) throw new Hold('crm_missing');
      await job.reserve('opportunity');
      const saved = await api('POST', '/sobjects/Opportunity', {
        body: {
          AccountId: account,
          Name: name,
          Description: description,
          StageName: 'Closed Won',
          CloseDate: new Date(o.paidAt).toISOString().slice(0, 10),
        },
      });
      id = await lookup();
      if (!id || !saved.success || saved.id !== id) throw new Hold('crm_receipt');
    }
    if ((priorId && priorId !== id) || (job.row.opportunity && job.row.opportunity !== id))
      throw new Hold('crm_identity');
    await job.save({ opportunity: id });
    return id;
  };
}

// Only the DEV export sales area. Tax always comes from checkout and SAP simulation.
export function salesRequest(r: DevPaidOrder, unit: string[], terms: any) {
  if (
    r.currency !== 'NZD' ||
    !r.lines.length ||
    r.lines.length !== unit.length ||
    r.netMinor + r.taxMinor !== r.grossMinor
  )
    throw new Hold('quote');
  return {
    customerReference: erpReference(r.orderNumber),
    customerId: r.erpCustomer,
    orderType: terms.orderType,
    salesOrganization: terms.salesOrganization,
    distributionChannel: terms.distributionChannel,
    division: terms.division,
    salesTerms: terms.salesTerms,
    currency: r.currency,
    expectedNetAmount: r.netMinor / 100,
    expectedTaxAmount: r.taxMinor / 100,
    items: r.lines.map((line, i) => ({
      productId: r.materials[i],
      quantity: String(line.quantity),
      unit: unit[i],
    })),
  };
}

export function nativeDocuments(env: Env) {
  const deps = { fetchImpl: fetch, now: Date.now };
  const sap = sapS4hana(env, deps);
  const client = new SapODataClient(env, deps);
  const run = async (name: string, args: any, grant?: ToolExecutionContext) => {
    const tool = sap.tools.find((t) => t.name === name);
    if (!tool || (!tool.readOnly && !grant)) throw new Hold('missing_grant');
    return tool.run(args, grant);
  };
  return async (job: Job, r: DevPaidOrder, grant: ToolExecutionContext, terms: any) => {
    const units = [];
    for (const material of r.materials) {
      const result = await client.list(sapService(env, 'PRODUCT'), 'A_Product', {
        fields: ['Product', 'BaseUnit', 'IsMarkedForDeletion'],
        predicates: [{ field: 'Product', value: material }],
        limit: 2,
      });
      const row = result.records[0];
      if (result.more || result.records.length !== 1 || row.IsMarkedForDeletion !== false || !row.BaseUnit)
        throw new Hold('material_inactive');
      units.push(row.BaseUnit);
    }
    const args = salesRequest(r, units, terms);
    const prior = await run('find_orders', { customerReference: args.customerReference, limit: 2 });
    if (prior.more || prior.records.length > 1) throw new Hold('ambiguous_reference');
    if (!prior.records.length) {
      if (job.row.erpOrder || job.row.document) throw new Hold('erp_missing');
      await job.reserve('salesOrder');
    }
    // The exact existing-order case is read-only reconciliation. Do not use a
    // second create-capable call on a replay if that record disappears.
    let orderId = prior.records[0]?.orderId;
    if (!orderId) {
      const result = await run('create_sales_order', args, grant);
      if (!result.quoteParity?.matches) throw new Hold('native_totals');
      orderId = result.record.orderId;
    }
    if (!/^\d{1,10}$/.test(orderId) || (job.row.erpOrder && job.row.erpOrder !== orderId))
      throw new Hold('erp_order_identity');
    const source = await client.list(sapService(env, 'ORDER'), 'A_SalesOrder', {
      fields: [
        'SalesOrder',
        'SoldToParty',
        'PurchaseOrderByCustomer',
        'TransactionCurrency',
        'TotalNetAmount',
        'SalesOrganization',
        'DistributionChannel',
        'OrganizationDivision',
        'SalesOrderType',
      ],
      predicates: [{ field: 'SalesOrder', value: orderId }],
      limit: 2,
    });
    const parent = source.records[0];
    if (
      source.more ||
      source.records.length !== 1 ||
      parent.SoldToParty !== r.erpCustomer ||
      parent.PurchaseOrderByCustomer !== args.customerReference ||
      parent.TransactionCurrency !== r.currency ||
      Number(parent.TotalNetAmount) !== args.expectedNetAmount ||
      parent.SalesOrganization !== args.salesOrganization ||
      parent.DistributionChannel !== args.distributionChannel ||
      parent.OrganizationDivision !== args.division ||
      parent.SalesOrderType !== args.orderType
    )
      throw new Hold('erp_header');
    const items = await client.list(sapService(env, 'ORDER'), 'A_SalesOrderItem', {
      fields: [
        'Material',
        'RequestedQuantity',
        'RequestedQuantityUnit',
        'TransactionCurrency',
        'TaxAmount',
        'NetAmount',
      ],
      predicates: [{ field: 'SalesOrder', value: orderId }],
      limit: 50,
    });
    if (
      items.more ||
      items.records.length !== args.items.length ||
      !args.items.every((line) =>
        items.records.some(
          (item) =>
            item.Material === line.productId &&
            item.RequestedQuantityUnit === line.unit &&
            Number(item.RequestedQuantity) === Number(line.quantity) &&
            item.TransactionCurrency === r.currency
        )
      )
    )
      throw new Hold('erp_lines');
    if (
      items.records.some(
        (item) => typeof item.TaxAmount !== 'string' || !/^\d+(?:\.\d+)?$/.test(item.TaxAmount)
      ) ||
      items.records.reduce((n, l) => n + Math.round(Number(l.NetAmount) * 100), 0) !== r.netMinor
    )
      throw new Hold('native_lines');
    const tax = items.records.reduce((sum, line) => sum + Math.round(Number(line.TaxAmount) * 100), 0);
    const links = await run('get_order_billing_references', { orderId });
    if (links.more || links.records.length > 1) throw new Hold('billing_conflict');
    if (tax !== r.taxMinor && !links.records.length) throw new Hold('tax_parity');
    if (!links.records.length) {
      if (job.row.document) throw new Hold('billing_missing');
      await job.reserve('proForma');
      await run(
        'create_order_pro_forma',
        {
          orderId,
          customerId: r.erpCustomer,
          salesOrganization: args.salesOrganization,
          destinationCountry: terms.destinationCountry,
          currency: r.currency,
          expectedNetAmount: r.netMinor / 100,
          expectedTaxAmount: r.taxMinor / 100,
        },
        grant
      );
    }
    const references = await run('get_order_billing_references', { orderId });
    const document = references.records[0]?.billingDocumentId;
    if (
      references.more ||
      references.records.length !== 1 ||
      !/^\d{1,10}$/.test(document) ||
      (job.row.document && job.row.document !== document)
    )
      throw new Hold('billing_reference');
    const bill = await client.list(sapService(env, 'BILLING'), 'A_BillingDocument', {
      fields: [
        'BillingDocument',
        'BillingDocumentType',
        'SoldToParty',
        'TransactionCurrency',
        'AccountingDocument',
        'AccountingTransferStatus',
        'BillingDocumentIsCancelled',
        'TotalNetAmount',
        'TaxAmount',
        'TotalGrossAmount',
      ],
      predicates: [{ field: 'BillingDocument', value: document }],
      limit: 2,
    });
    const b = bill.records[0];
    if (
      bill.more ||
      bill.records.length !== 1 ||
      b.BillingDocumentType !== 'F5' ||
      b.AccountingDocument !== '' ||
      b.AccountingTransferStatus !== 'D' ||
      b.BillingDocumentIsCancelled !== false ||
      b.SoldToParty !== r.erpCustomer ||
      b.TransactionCurrency !== r.currency ||
      Number(b.TotalNetAmount) !== r.netMinor / 100 ||
      Number(b.TaxAmount) !== tax / 100 ||
      Number(b.TotalGrossAmount) !== (r.netMinor + tax) / 100
    )
      throw new Hold('billing_conflict');
    await job.save({ erpOrder: orderId, document, posting: false });
    return { orderId, document, tax };
  };
}
