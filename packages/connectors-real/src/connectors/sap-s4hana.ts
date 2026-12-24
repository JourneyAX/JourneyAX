import { ToolError, type Deps, type Env, type RealConnector, type Rec, type ToolSpec } from '../types';
import { boundedInt, compact, setting } from '../http';
import { SapODataClient, sapService } from './sap-odata';
import { sapCommandTools } from './sap-commands';
import { sapBomCommandTool } from './sap-bom';
import { sapCustomerTools } from './sap-customer';
import { sapProductOrganisationTools } from './sap-product-organisations';
import { sapDocumentFlowTools } from './sap-document-flow';

const identifier = { type: 'string', minLength: 1, maxLength: 40, pattern: '^[^\\u0000-\\u001f]+$' };
const id = (value: unknown, name: string, max = 40) => { if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) throw new ToolError('invalid_arguments', `A valid ${name} is required.`); return value; };
const rows = (records: Rec[], more: boolean) => ({ records, returned: records.length, more, source: 'sap-s4hana', sample: false });

/** Native SAP API facts. No merchant, plant, sales area, tax or customer mappings
 * are invented here; those belong to verified source keys and release settings. */
export function sapS4hana(env: Env, deps: Deps): RealConnector {
  const client = new SapODataClient(env, deps);
  const read = async (service: string, entity: string, fields: string[], predicates: Array<{field:string;value:string}>, limit: number) => client.list(sapService(env, service), entity, { fields, predicates, limit });
  const one = async (service: string, entity: string, fields: string[], predicates: Array<{field:string;value:string}>) => {
    const result = await read(service, entity, fields, predicates, 2);
    if (!result.records.length) throw new ToolError('not_found', 'SAP has no record for this exact reference.');
    if (result.records.length !== 1 || result.more) throw new ToolError('ambiguous', 'SAP returned several records; resolve the source identity before continuing.');
    return result.records[0];
  };
  const orderFields = ['SalesOrder', 'SalesOrderType', 'SalesOrganization', 'DistributionChannel', 'OrganizationDivision', 'SoldToParty', 'PurchaseOrderByCustomer', 'TransactionCurrency', 'TotalNetAmount', 'OverallSDProcessStatus', 'OverallTotalDeliveryStatus', 'OverallOrdReltdBillgStatus'];
  const order = (row: Rec) => compact({ orderId: row.SalesOrder, orderNumber: row.SalesOrder, customerReference: row.PurchaseOrderByCustomer, customerId: row.SoldToParty,
    salesOrganization: row.SalesOrganization, distributionChannel: row.DistributionChannel, division: row.OrganizationDivision,
    currency: row.TransactionCurrency, netAmount: row.TotalNetAmount,
    netAmountValue: typeof row.TotalNetAmount === 'string' && /^-?\d+(?:\.\d+)?$/.test(row.TotalNetAmount) && Number.isFinite(Number(row.TotalNetAmount)) ? Number(row.TotalNetAmount) : undefined,
    processStatus: row.OverallSDProcessStatus, deliveryStatus: row.OverallTotalDeliveryStatus, billingStatus: row.OverallOrdReltdBillgStatus });
  const tools: ToolSpec[] = [
    { name: 'get_product', readOnly: true, staffOnly: true, description: 'Read one exact SAP material/product master. SAP product IDs are resolved by verified mappings; a commerce SKU is not assumed to be an SAP material.', inputSchema: { type: 'object', additionalProperties: false, required: ['productId'], properties: { productId: identifier } },
      async run(args) { const row = await one('PRODUCT', 'A_Product', ['Product', 'ProductType', 'ProductGroup', 'BaseUnit', 'IsMarkedForDeletion'], [{ field: 'Product', value: id(args.productId, 'SAP product ID') }]); return { record: { productId: row.Product, productType: row.ProductType, productGroup: row.ProductGroup, baseUnit: row.BaseUnit, markedForDeletion: row.IsMarkedForDeletion }, source: 'sap-s4hana', sample: false }; } },
    { name: 'get_order', readOnly: true, staffOnly: true, description: 'Read an exact SAP sales order, its own currency/net amount and source status codes. An absent shipment/payment fact stays absent.', inputSchema: { type: 'object', additionalProperties: false, required: ['orderId'], properties: { orderId: identifier } },
      async run(args) { return { record: order(await one('ORDER', 'A_SalesOrder', orderFields, [{ field: 'SalesOrder', value: id(args.orderId, 'SAP order ID', 20) }])), source: 'sap-s4hana', sample: false }; } },
    { name: 'find_orders', readOnly: true, staffOnly: true, description: 'Find SAP sales orders by exact commerce/customer reference or verified SAP sold-to ID. Returns candidates, never selects the first look-alike customer.', inputSchema: { type: 'object', additionalProperties: false, properties: { customerReference: { ...identifier, maxLength: 35 }, customerId: identifier, limit: { type: 'integer', minimum: 1, maximum: 25 } }, anyOf: [{ required: ['customerReference'] }, { required: ['customerId'] }] },
      async run(args) {
        const predicates = [
          ...(args.customerReference ? [{ field: 'PurchaseOrderByCustomer', value: id(args.customerReference, 'customer reference', 35) }] : []),
          ...(args.customerId ? [{ field: 'SoldToParty', value: id(args.customerId, 'SAP sold-to ID') }] : []),
        ];
        if (!predicates.length) throw new ToolError('invalid_arguments', 'An exact customer or order reference is required.');
        // SAP can honour $top without emitting a next link. Read one extra ID
        // so the IQ customer relation never certifies a clipped list as complete.
        const limit = boundedInt(args.limit, 25, 1, 25);
        const result = await read('ORDER', 'A_SalesOrder', orderFields, predicates, limit + 1);
        return rows(result.records.slice(0, limit).map(order), result.more || result.records.length > limit);
      } },
    { name: 'get_order_items', readOnly: true, staffOnly: true, description: 'Read a bounded page of line items for the exact SAP order, with native units and amounts.', inputSchema: { type: 'object', additionalProperties: false, required: ['orderId'], properties: { orderId: identifier } },
      async run(args) {
        const orderId = id(args.orderId, 'SAP order ID', 20);
        const result = await read('ORDER', 'A_SalesOrderItem', ['SalesOrder', 'SalesOrderItem', 'Material', 'RequestedQuantity', 'RequestedQuantityUnit', 'NetAmount', 'TransactionCurrency'], [{ field: 'SalesOrder', value: orderId }], 50);
        const parentId = result.records[0]?.SalesOrder ?? (await one('ORDER', 'A_SalesOrder', ['SalesOrder'], [{ field: 'SalesOrder', value: orderId }])).SalesOrder;
        return { ...rows(result.records.map(row => ({ orderId: row.SalesOrder, itemId: row.SalesOrderItem, productId: row.Material, quantity: row.RequestedQuantity, unit: row.RequestedQuantityUnit, netAmount: row.NetAmount, currency: row.TransactionCurrency })), result.more), orderId: parentId };
      } },
    { name: 'get_stock', readOnly: true, staffOnly: true, description: 'Read stock quantities for one exact SAP material and optional plant. Preserve stock type, plant, storage location and unit; this is not an availability-to-promise or reservation.', inputSchema: { type: 'object', additionalProperties: false, required: ['productId'], properties: { productId: identifier, plant: identifier } },
      async run(args) { const result = await read('STOCK', 'A_MatlStkInAcctMod', ['Material', 'Plant', 'StorageLocation', 'InventoryStockType', 'MaterialBaseUnit', 'MatlWrhsStkQtyInMatlBaseUnit'], [{ field: 'Material', value: id(args.productId, 'SAP material ID') }, ...(args.plant ? [{ field: 'Plant', value: id(args.plant, 'plant', 4) }] : [])], 50); return rows(result.records.map(row => ({ productId: row.Material, plant: row.Plant, storageLocation: row.StorageLocation, stockType: row.InventoryStockType, unit: row.MaterialBaseUnit, quantity: row.MatlWrhsStkQtyInMatlBaseUnit })), result.more); } },
    { name: 'get_bills_of_material', readOnly: true, staffOnly: true, description: 'Read source BOM headers for an exact material and plant. BOM alternatives remain distinct and are not product-compatibility claims.', inputSchema: { type: 'object', additionalProperties: false, required: ['productId', 'plant'], properties: { productId: identifier, plant: identifier } },
      async run(args) { const result = await read('BOM', 'MaterialBOM', ['BillOfMaterial', 'BillOfMaterialCategory', 'BillOfMaterialVariant', 'Material', 'Plant', 'BillOfMaterialVariantUsage', 'BOMHeaderQuantityInBaseUnit', 'BOMHeaderBaseUnit'], [{ field: 'Material', value: id(args.productId, 'SAP material ID') }, { field: 'Plant', value: id(args.plant, 'plant', 4) }], 25); return rows(result.records, result.more); } },
    { name: 'get_journal_items', readOnly: true, staffOnly: true, description: 'Read bounded journal lines by exact company, fiscal year and accounting document. No journal posting, clearing, refund or automatic currency conversion.', inputSchema: { type: 'object', additionalProperties: false, required: ['companyCode', 'fiscalYear', 'accountingDocument'], properties: { companyCode: identifier, fiscalYear: { type: 'string', pattern: '^\\d{4}$' }, accountingDocument: identifier } },
      async run(args) { const result = await read('JOURNAL', 'A_JournalEntryItemBasic', ['CompanyCode', 'FiscalYear', 'AccountingDocument', 'AccountingDocumentItem', 'GLAccount', 'Customer', 'TransactionCurrency', 'AmountInTransactionCurrency', 'CompanyCodeCurrency', 'AmountInCompanyCodeCurrency'], [{ field: 'CompanyCode', value: id(args.companyCode, 'company code', 4) }, { field: 'FiscalYear', value: id(args.fiscalYear, 'fiscal year', 4) }, { field: 'AccountingDocument', value: id(args.accountingDocument, 'accounting document', 10) }], 50); return rows(result.records, result.more); } },
    { name: 'get_accounting_items', readOnly: true, staffOnly: true, description: 'Read operational accounting lines through the SAP_COM_0303 API, scoped to the exact company, fiscal year and accounting document. Returns source currency, clearing, billing and sales references. This is distinct from the basic journal API; no posting or payment is performed.', inputSchema: { type: 'object', additionalProperties: false, required: ['companyCode', 'fiscalYear', 'accountingDocument'], properties: { companyCode: identifier, fiscalYear: { type: 'string', pattern: '^\\d{4}$' }, accountingDocument: identifier } },
      async run(args) { const result = await read('ACCOUNTING', 'A_OperationalAcctgDocItemCube', ['CompanyCode', 'FiscalYear', 'AccountingDocument', 'AccountingDocumentItem', 'GLAccount', 'Customer', 'TransactionCurrency', 'AmountInTransactionCurrency', 'CompanyCodeCurrency', 'AmountInCompanyCodeCurrency', 'IsCleared', 'ClearingAccountingDocument', 'BillingDocument', 'SalesDocument'], [{ field: 'CompanyCode', value: id(args.companyCode, 'company code', 4) }, { field: 'FiscalYear', value: id(args.fiscalYear, 'fiscal year', 4) }, { field: 'AccountingDocument', value: id(args.accountingDocument, 'accounting document', 10) }], 50); return rows(result.records, result.more); } },
    ...sapCommandTools(env, client),
    sapBomCommandTool(env, client),
    ...sapCustomerTools(env,client),
    ...sapProductOrganisationTools(env,client),
    ...sapDocumentFlowTools(env,client),
  ];
  return { connectorId: 'sap-s4hana', title: 'SAP S/4HANA', description: 'Real SAP ERP product, order, stock, BOM and finance APIs. Source identifiers and status codes stay explicit; writes require exact governed approval.', required: ['SAP_S4HANA_API_URL', 'SAP_S4HANA_USERNAME', 'SAP_S4HANA_PASSWORD'],
    missing: () => [...(!setting(env, 'SAP_S4HANA_API_URL') ? ['SAP_S4HANA_API_URL'] : []), ...(!setting(env, 'SAP_S4HANA_ACCESS_TOKEN') ? ['SAP_S4HANA_USERNAME', 'SAP_S4HANA_PASSWORD'].filter(name => !setting(env, name)) : [])], tools };
}
