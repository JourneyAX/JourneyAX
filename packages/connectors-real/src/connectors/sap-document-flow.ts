import { ToolError,type Env,type Rec,type ToolSpec } from '../types';
import { boundedInt } from '../http';
import { SapODataClient,sapService } from './sap-odata';
import { commerceMinorAmount } from '@journeyax/shared-types';

const id=(value:unknown,label:string)=>{if(typeof value!=='string'||!value.trim()||value.length>10||/[\x00-\x1f]/.test(value))throw new ToolError('invalid_arguments',`An exact ${label} is required.`);return value;};
const identifier={type:'string',minLength:1,maxLength:10};
const billingHeaderFields = ['BillingDocument', 'BillingDocumentType', 'BillingDocumentDate', 'SoldToParty', 'PayerParty', 'TransactionCurrency', 'TotalNetAmount', 'TaxAmount', 'TotalGrossAmount', 'AccountingDocument', 'CompanyCode', 'FiscalYear', 'AccountingPostingStatus', 'AccountingTransferStatus', 'BillingDocumentIsCancelled'];
const billingItemFields = ['BillingDocument', 'BillingDocumentItem', 'ReferenceSDDocument', 'ReferenceSDDocumentItem', 'ReferenceSDDocumentCategory', 'SalesDocument', 'SalesDocumentItem', 'Material', 'BillingQuantity', 'BillingQuantityUnit', 'NetAmount', 'TaxAmount', 'GrossAmount', 'TransactionCurrency'];
const moneyValue = (value: unknown) => typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)) ? Number(value) : undefined;
const billingHeader = (record: Rec): Rec => ({
  ...record,
  ...(record.TaxAmount === undefined ? {} : { TotalTaxAmount: record.TaxAmount }),
  netAmountValue: moneyValue(record.TotalNetAmount),
  taxAmountValue: moneyValue(record.TaxAmount),
  grossAmountValue: moneyValue(record.TotalGrossAmount),
});
const source = { source: 'sap-s4hana', sample: false } as const;

export function sapDocumentFlowTools(env:Env,client:SapODataClient):ToolSpec[]{
  const readBilling = (field: string, value: string, limit: number) => client.list(sapService(env, 'BILLING'), 'A_BillingDocument', {
    fields: billingHeaderFields, predicates: [{ field, value }], limit,
  });
  return[
    {
      name: 'create_order_pro_forma', staffOnly: true, readOnly: false,
      description: 'Create or reconcile one native F5 pro forma billing document against an exact approved SAP sales order. Automatic accounting posting is always disabled. Requires exact sold-to, sales organization, destination, currency and approved totals. Existing conflicting or multiple documents block creation.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['orderId', 'customerId', 'salesOrganization', 'destinationCountry', 'currency', 'expectedNetAmount', 'expectedTaxAmount'], properties: {
        orderId: identifier, customerId: identifier, salesOrganization: { type: 'string', pattern: '^[A-Z0-9]{4}$' }, destinationCountry: { type: 'string', pattern: '^[A-Z]{2,3}$' },
        currency: { type: 'string', pattern: '^[A-Z]{3}$' }, expectedNetAmount: { type: 'number', minimum: 0 }, expectedTaxAmount: { type: 'number', minimum: 0 },
      } },
      async run(args, execution) {
        if (!execution?.actionId || !execution.tenantId || !execution.environmentId || !execution.principalId || !execution.releaseChecksum) {
          throw new ToolError('not_authorised', 'An exact approved SAP pro forma command is required.');
        }
        const orderId = id(args.orderId, 'SAP order ID');
        const customerId = id(args.customerId, 'SAP customer ID');
        if (!/^[0-9]{1,10}$/.test(orderId) || typeof args.salesOrganization !== 'string' || !/^[A-Z0-9]{4}$/.test(args.salesOrganization) ||
            typeof args.destinationCountry !== 'string' || !/^[A-Z]{2,3}$/.test(args.destinationCountry) ||
            typeof args.currency !== 'string' || !/^[A-Z]{3}$/.test(args.currency) ||
            !Number.isFinite(args.expectedNetAmount) || args.expectedNetAmount < 0 || !Number.isFinite(args.expectedTaxAmount) || args.expectedTaxAmount < 0) {
          throw new ToolError('invalid_arguments', 'Explicit valid billing identity and totals are required.');
        }
        const minor = (value: unknown) => {
          const amount = moneyValue(value);
          if (amount === undefined || amount < 0) throw new ToolError('receipt_unavailable', 'SAP did not provide a verified native billing amount.');
          return commerceMinorAmount(amount, args.currency);
        };
        const expectedNet = commerceMinorAmount(args.expectedNetAmount, args.currency);
        const expectedTax = commerceMinorAmount(args.expectedTaxAmount, args.currency);
        const orderService = sapService(env, 'ORDER');
        const parent = await client.list(orderService, 'A_SalesOrder', {
          fields: ['SalesOrder', 'SoldToParty', 'SalesOrganization', 'TransactionCurrency', 'TotalNetAmount'],
          predicates: [{ field: 'SalesOrder', value: orderId }], limit: 2,
        });
        const order = parent.records[0];
        if (parent.more || parent.records.length !== 1 || order.SoldToParty !== customerId || order.SalesOrganization !== args.salesOrganization ||
            order.TransactionCurrency !== args.currency || minor(order.TotalNetAmount) !== expectedNet) {
          throw new ToolError('conflict', 'SAP order does not match the approved billing identity and amount.');
        }
        const orderItems = await client.list(orderService, 'A_SalesOrderItem', {
          fields: ['SalesOrder', 'SalesOrderItem', 'Material', 'RequestedQuantity', 'RequestedQuantityUnit', 'TransactionCurrency', 'TaxAmount'],
          predicates: [{ field: 'SalesOrder', value: orderId }], limit: 50,
        });
        if (orderItems.more || !orderItems.records.length || orderItems.records.some(line => line.TransactionCurrency !== args.currency) ||
            orderItems.records.reduce((sum, line) => sum + minor(line.TaxAmount), 0) !== expectedTax) {
          throw new ToolError('conflict', 'SAP order lines or tax differ from the approved billing request.');
        }
        const billingService = sapService(env, 'BILLING');
        const reconcile = async () => {
          const linked = await client.list(billingService, 'A_BillingDocumentItem', {
            fields: ['BillingDocument', 'SalesDocument'], predicates: [{ field: 'SalesDocument', value: orderId }], limit: 50,
          });
          const ids = [...new Set(linked.records.map(row => id(row.BillingDocument, 'SAP billing document ID')))];
          if (linked.more || ids.length > 1) throw new ToolError('conflict', 'SAP has multiple or truncated billing references; review before creating another document.');
          if (!ids.length) return undefined;
          const header = await readBilling('BillingDocument', ids[0], 2);
          const bill = header.records[0];
          if (header.more || header.records.length !== 1 || bill.BillingDocumentType !== 'F5' || bill.SoldToParty !== customerId ||
              bill.TransactionCurrency !== args.currency || bill.AccountingDocument !== '' || bill.AccountingTransferStatus !== 'D' ||
              bill.BillingDocumentIsCancelled !== false || minor(bill.TotalNetAmount) !== expectedNet ||
              minor(bill.TaxAmount) !== expectedTax || minor(bill.TotalGrossAmount) !== expectedNet + expectedTax) {
            throw new ToolError('conflict', 'Existing SAP billing header differs from the approved unposted F5 document.');
          }
          const items = await client.list(billingService, 'A_BillingDocumentItem', {
            fields: billingItemFields, predicates: [{ field: 'BillingDocument', value: ids[0] }], limit: 50,
          });
          if (items.more || items.records.length !== orderItems.records.length || !orderItems.records.every(line => items.records.some(item =>
            item.SalesDocument === orderId && item.ReferenceSDDocument === orderId && item.SalesDocumentItem === line.SalesOrderItem &&
            item.Material === line.Material && Number(item.BillingQuantity) === Number(line.RequestedQuantity) &&
            item.BillingQuantityUnit === line.RequestedQuantityUnit && item.TransactionCurrency === args.currency))) {
            throw new ToolError('conflict', 'Existing SAP billing items do not match the exact source order lines.');
          }
          return { ...source, record: billingHeader(bill), orderId, sourceReadbackVerified: true };
        };
        const existing = await reconcile();
        if (existing) return { ...existing, created: false, reconciled: true };
        let response: Rec;
        try {
          response = await client.createOrderProForma(orderId, args.salesOrganization, args.destinationCountry);
        } catch (error) {
          const recovered = await reconcile();
          if (recovered) return { ...recovered, created: true, reconciled: true };
          throw error;
        }
        const saved = await reconcile();
        if (!saved) throw new ToolError('receipt_unavailable', 'SAP billing has no verified native receipt. Reconcile before retrying.');
        if (!Array.isArray(response.value) || response.value.length !== 1 || response.value[0].BillingDocument !== saved.record.BillingDocument) {
          throw new ToolError('receipt_unavailable', 'SAP billing action response did not match its verified native document.');
        }
        return { ...saved, created: true };
      },
    },
    {
      name: 'get_order_billing_references', staffOnly: true, readOnly: true,
      description: 'Read native billing item references for one exact SAP sales order. Includes order-linked pro forma invoices even when the general document-flow endpoint omits them. Billing document IDs are deduplicated. No payment or posting operation.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['orderId'], properties: { orderId: identifier } },
      async run(args) {
        const orderId = id(args.orderId, 'SAP order ID');
        const parent = await client.list(sapService(env, 'ORDER'), 'A_SalesOrder', {
          fields: ['SalesOrder'], predicates: [{ field: 'SalesOrder', value: orderId }], limit: 2,
        });
        if (parent.more || parent.records.length !== 1) throw new ToolError('not_found', 'The exact SAP sales order could not be verified.');
        const found = await client.list(sapService(env, 'BILLING'), 'A_BillingDocumentItem', {
          fields: ['BillingDocument', 'SalesDocument'], predicates: [{ field: 'SalesDocument', value: orderId }], limit: 50,
        });
        const billingIds = [...new Set(found.records.map(row => id(row.BillingDocument, 'SAP billing document ID')))];
        return { ...source, orderId: parent.records[0].SalesOrder, records: billingIds.map(billingDocumentId => ({ billingDocumentId })), returned: billingIds.length, more: found.more };
      },
    },
    {name:'get_order_document_flow',staffOnly:true,readOnly:true,
      description:'Read bounded native subsequent-document relationships for one exact SAP sales order. Preserves document IDs/categories and source process status. An empty result means no exposed source relationship; never invents invoice, delivery, payment or finance status.',
      inputSchema:{type:'object',additionalProperties:false,required:['orderId'],properties:{orderId:identifier}},
      async run(args){const found=await client.list(sapService(env,'ORDER'),'A_SalesOrderSubsqntProcFlow',{fields:['SalesOrder','DocRelationshipUUID','SubsequentDocument','SubsequentDocumentCategory','ProcessFlowLevel','OverallSDProcessStatus','CreationDate','LastChangeDate'],predicates:[{field:'SalesOrder',value:id(args.orderId,'SAP order ID')}],limit:50});return{records:found.records,returned:found.records.length,more:found.more,source:'sap-s4hana',sample:false};}},
    {name:'get_delivery',staffOnly:true,readOnly:true,
      description:'Read one exact native SAP outbound delivery and source status codes, dates and bill-of-lading reference. Does not turn missing/empty status into delivered, payment, consignment tracking or invoice success. No goods issue/posting operation exists in this tool.',
      inputSchema:{type:'object',additionalProperties:false,required:['deliveryId'],properties:{deliveryId:identifier}},
      async run(args){
        const found=await client.list(sapService(env,'DELIVERY'),'A_OutbDeliveryHeader',{fields:['DeliveryDocument','SoldToParty','ShipToParty','SalesOrganization','ShippingPoint','DeliveryDate','PlannedGoodsIssueDate','ActualGoodsMovementDate','OverallSDProcessStatus','OverallGoodsMovementStatus','OverallPickingStatus','OverallProofOfDeliveryStatus','OverallDelivReltdBillgStatus','BillOfLading'],predicates:[{field:'DeliveryDocument',value:id(args.deliveryId,'SAP delivery ID')}],limit:2});
        if(!found.records.length)throw new ToolError('not_found','No exact SAP outbound delivery exists.');
        if(found.more||found.records.length!==1)throw new ToolError('ambiguous','SAP returned an ambiguous delivery reference.');
        return{record:found.records[0],source:'sap-s4hana',sample:false};
      }},
    {name:'get_delivery_items',staffOnly:true,readOnly:true,
      description:'Read bounded native lines for one exact SAP outbound delivery, retaining source reference order/item, material, quantity, unit and movement/picking/proof status. No simulated consignment or installation facts.',
      inputSchema:{type:'object',additionalProperties:false,required:['deliveryId'],properties:{deliveryId:identifier}},
      async run(args){const found=await client.list(sapService(env,'DELIVERY'),'A_OutbDeliveryItem',{fields:['DeliveryDocument','DeliveryDocumentItem','ReferenceSDDocument','ReferenceSDDocumentItem','Material','Plant','ActualDeliveryQuantity','DeliveryQuantityUnit','GoodsMovementStatus','PickingStatus','ProofOfDeliveryStatus'],predicates:[{field:'DeliveryDocument',value:id(args.deliveryId,'SAP delivery ID')}],limit:50});return{records:found.records,returned:found.records.length,more:found.more,source:'sap-s4hana',sample:false};}},
    {
      name: 'get_billing_documents', staffOnly: true, readOnly: true,
      description: 'Read SAP billing headers for one verified sold-to party. Preserves source currency, posting and cancellation status.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['customerId'], properties: { customerId: identifier, limit: { type: 'integer', minimum: 1, maximum: 25 } } },
      async run(args) {
        const found = await readBilling('SoldToParty', id(args.customerId, 'SAP sold-to ID'), boundedInt(args.limit, 10, 1, 25));
        return { ...source, records: found.records.map(billingHeader), returned: found.records.length, more: found.more };
      },
    },
    {
      name: 'get_billing_document', staffOnly: true, readOnly: true,
      description: 'Read one exact SAP billing header from a verified document-flow reference. Posting status alone does not confirm payment.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['billingDocumentId'], properties: { billingDocumentId: identifier } },
      async run(args) {
        const found = await readBilling('BillingDocument', id(args.billingDocumentId, 'SAP billing document ID'), 2);
        if (!found.records.length) throw new ToolError('not_found', 'No exact SAP billing document exists.');
        if (found.more || found.records.length !== 1) throw new ToolError('ambiguous', 'SAP returned an ambiguous billing reference.');
        return { ...source, record: billingHeader(found.records[0]) };
      },
    },
    {
      name: 'get_billing_document_items', staffOnly: true, readOnly: true,
      description: 'Read lines for one exact SAP billing document, preserving native sales-order, delivery and material references, quantities and currency.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['billingDocumentId'], properties: { billingDocumentId: identifier } },
      async run(args) {
        const billingDocumentId = id(args.billingDocumentId, 'SAP billing document ID');
        const found = await client.list(sapService(env, 'BILLING'), 'A_BillingDocumentItem', {
          fields: billingItemFields, predicates: [{ field: 'BillingDocument', value: billingDocumentId }], limit: 50,
        });
        const identity = found.records[0]?.BillingDocument;
        if (identity !== undefined) return { ...source, billingDocumentId: identity, records: found.records, returned: found.records.length, more: found.more };
        const parent = await readBilling('BillingDocument', billingDocumentId, 2);
        if (parent.more || parent.records.length !== 1) throw new ToolError('not_found', 'The exact SAP billing document could not be verified.');
        return { ...source, billingDocumentId: parent.records[0].BillingDocument, records: found.records, returned: 0, more: found.more };
      },
    },
  ];
}
