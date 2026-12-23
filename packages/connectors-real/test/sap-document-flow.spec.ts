import '../../jax-iq/test/setup/no-world';
import assert from 'node:assert/strict';
import test from 'node:test';
import { sapS4hana } from '../src/connectors/sap-s4hana';
const env={SAP_S4HANA_API_URL:'https://fixture-api.s4hana.cloud.sap',SAP_S4HANA_USERNAME:'fixture',SAP_S4HANA_PASSWORD:'fixture-secret',SAP_S4HANA_ORDER_SERVICE:'/sap/opu/odata/sap/API_SALES_ORDER_SRV',SAP_S4HANA_DELIVERY_SERVICE:'/sap/opu/odata/sap/API_OUTBOUND_DELIVERY_SRV;v=0002'};
test('delivery and subsequent-document reads preserve exact native references/status without fabricated outcomes',async()=>{
  const adapter=sapS4hana(env,{now:Date.now,fetchImpl:(async(url:any)=>{
    const target=new URL(String(url));assert.equal(target.searchParams.get('$top'),target.pathname.endsWith('A_OutbDeliveryHeader')?'2':'50');
    if(target.pathname.endsWith('A_SalesOrderSubsqntProcFlow'))return Response.json({d:{results:[]}});
    assert.equal(target.searchParams.get('$filter'),"DeliveryDocument eq '80000001'");
    return Response.json({d:{results:[{DeliveryDocument:'80000001',OverallGoodsMovementStatus:'A',BillOfLading:''}]}});
  })as typeof fetch});
  const flow=await adapter.tools.find(tool=>tool.name==='get_order_document_flow')!.run({orderId:'123'});assert.deepEqual(flow.records,[]);assert.equal(flow.returned,0);
  const delivery=await adapter.tools.find(tool=>tool.name==='get_delivery')!.run({deliveryId:'80000001'});assert.equal(delivery.record.OverallGoodsMovementStatus,'A');assert.equal(delivery.record.delivered,undefined);assert.equal(delivery.record.paymentStatus,undefined);
});
test('another delivery or an unbounded/missing identifier is withheld',async()=>{
  let calls=0;const adapter=sapS4hana(env,{now:Date.now,fetchImpl:(async()=>{calls++;return Response.json({d:{results:[{DeliveryDocument:'other'}]}});})as typeof fetch});
  await assert.rejects(()=>adapter.tools.find(tool=>tool.name==='get_delivery_items')!.run({deliveryId:'80000001'}),/outside the exact/);
  await assert.rejects(()=>adapter.tools.find(tool=>tool.name==='get_delivery')!.run({deliveryId:'x'.repeat(11)}),/exact SAP delivery ID/);assert.equal(calls,1);
});

test('billing reads preserve SAP sales and delivery references without inferring payment', async () => {
  const adapter = sapS4hana({ ...env, SAP_S4HANA_BILLING_SERVICE: '/sap/opu/odata/sap/API_BILLING_DOCUMENT_SRV' }, {
    now: Date.now,
    fetchImpl: async input => {
      const url = new URL(String(input));
      const fields = url.searchParams.get('$select')!.split(',');
      if (url.pathname.endsWith('A_BillingDocumentItem')) {
        assert.equal(url.searchParams.get('$filter'), "BillingDocument eq '90000123'");
        assert.ok(fields.includes('ReferenceSDDocument') && fields.includes('SalesDocument'));
        return Response.json({ d: { results: [{ BillingDocument: '90000123', BillingDocumentItem: '10', ReferenceSDDocument: '80001234', SalesDocument: '10000023', Material: 'MAT-1' }] } });
      }
      assert.ok(fields.includes('TaxAmount') && fields.includes('AccountingPostingStatus'));
      assert.ok(!fields.includes('TotalTaxAmount') && fields.includes('AccountingDocument') && fields.includes('AccountingTransferStatus'));
      assert.ok(["BillingDocument eq '90000123'", "SoldToParty eq '0001000001'"].includes(url.searchParams.get('$filter')!));
      return Response.json({ d: { results: [{ BillingDocument: '90000123', SoldToParty: '0001000001', AccountingPostingStatus: 'A', TaxAmount: '10.00', AccountingDocument: '' }] } });
    },
  });
  const read = (name: string, args: Record<string, unknown>) => adapter.tools.find(tool => tool.name === name)!.run(args);
  const header = await read('get_billing_document', { billingDocumentId: '90000123' });
  assert.equal(header.record.AccountingPostingStatus, 'A');
  assert.equal(header.record.TotalTaxAmount, '10.00');
  assert.equal(header.record.AccountingDocument, '');
  assert.equal(header.record.paymentStatus, undefined);
  const lines = await read('get_billing_document_items', { billingDocumentId: '90000123' });
  assert.equal(lines.billingDocumentId, '90000123');
  assert.equal(lines.records[0].SalesDocument, '10000023');
  assert.equal(lines.records[0].ReferenceSDDocument, '80001234');
  const customer = await read('get_billing_documents', { customerId: '0001000001', limit: 1 });
  assert.equal(customer.records[0].BillingDocument, '90000123');
});

test('empty document lines need an exact native parent receipt', async () => {
  const adapter = sapS4hana({ ...env, SAP_S4HANA_BILLING_SERVICE: '/sap/opu/odata/sap/API_BILLING_DOCUMENT_SRV' }, {
    now: Date.now,
    fetchImpl: async input => {
      const url = new URL(String(input));
      const records = url.pathname.endsWith('A_SalesOrder') ? [{ SalesOrder: '123' }] : [];
      return Response.json({ d: { results: records } });
    },
  });
  const lines = await adapter.tools.find(tool => tool.name === 'get_order_items')!.run({ orderId: '123' });
  assert.equal(lines.orderId, '123');
  assert.deepEqual(lines.records, []);
  await assert.rejects(() => adapter.tools.find(tool => tool.name === 'get_billing_document_items')!.run({ billingDocumentId: '90000123' }), /exact SAP billing document/);
});

test('order-linked billing is verified from exact sales document references and deduplicated', async () => {
  let wrong = false;
  const adapter = sapS4hana({ ...env, SAP_S4HANA_BILLING_SERVICE: '/sap/opu/odata/sap/API_BILLING_DOCUMENT_SRV' }, {
    now: Date.now,
    fetchImpl: async input => {
      const url = new URL(String(input));
      assert.equal(url.searchParams.get('$filter'), url.pathname.endsWith('A_SalesOrder') ? "SalesOrder eq '123'" : "SalesDocument eq '123'");
      const records = url.pathname.endsWith('A_SalesOrder') ? [{ SalesOrder: '123' }] : [
        { SalesDocument: wrong ? '456' : '123', BillingDocument: '90000123' },
        { SalesDocument: '123', BillingDocument: '90000123' },
      ];
      return Response.json({ d: { results: records } });
    },
  });
  const tool = adapter.tools.find(entry => entry.name === 'get_order_billing_references')!;
  const result = await tool.run({ orderId: '123' });
  assert.equal(result.orderId, '123');
  assert.deepEqual(result.records, [{ billingDocumentId: '90000123' }]);
  wrong = true;
  await assert.rejects(() => tool.run({ orderId: '123' }), /outside the exact requested/);
});

test('F5 billing disables posting and reconciles a lost response once', async () => {
  let saved = false, posts = 0;
  const order = { SalesOrder: '123', SoldToParty: '1000001', SalesOrganization: '1710', TransactionCurrency: 'NZD', TotalNetAmount: '20.00' };
  const line = { SalesOrder: '123', SalesOrderItem: '10', Material: 'MAT-1', RequestedQuantity: '2', RequestedQuantityUnit: 'PC', TransactionCurrency: 'NZD', TaxAmount: '0.00' };
  const bill = { BillingDocument: '90000123', BillingDocumentType: 'F5', SoldToParty: '1000001', TransactionCurrency: 'NZD', TotalNetAmount: '20.00', TaxAmount: '0.00', TotalGrossAmount: '20.00', AccountingDocument: '', AccountingTransferStatus: 'D', BillingDocumentIsCancelled: false };
  const billLine = { BillingDocument: '90000123', SalesDocument: '123', SalesDocumentItem: '10', ReferenceSDDocument: '123', Material: 'MAT-1', BillingQuantity: '2', BillingQuantityUnit: 'PC', TransactionCurrency: 'NZD' };
  const adapter = sapS4hana({
    ...env, SAP_S4HANA_BILLING_SERVICE: '/sap/opu/odata/sap/API_BILLING_DOCUMENT_SRV',
    SAP_S4HANA_BILLING_V4_SERVICE: '/sap/opu/odata4/sap/api_billingdocument/srvd_a2x/sap/billingdocument/0001',
  }, {
    now: Date.now,
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/$metadata')) return new Response('<edmx:Edmx/>', { headers: { 'x-csrf-token': 'fixture', 'set-cookie': 'SAP_SESSIONID=fixture; Secure' } });
      if (init?.method === 'POST') {
        assert.ok(url.pathname.endsWith('/BillingDocument/SAP__self.CreateFromSDDocument'));
        assert.deepEqual(JSON.parse(String(init.body)), {
          _Control: { DefaultBillingDocumentType: 'F5', AutomPostingToAcctgIsDisabled: true },
          _Reference: [{ SDDocument: '123', SDDocumentCategory: 'C', BillingDocumentType: 'F5', DestinationCountry: 'NZ', SalesOrganization: '1710' }],
        });
        posts++; saved = true; throw new Error('Lost response after commit');
      }
      const records = url.pathname.endsWith('/A_SalesOrder') ? [order] :
        url.pathname.endsWith('/A_SalesOrderItem') ? [line] :
        url.pathname.endsWith('/A_BillingDocumentItem') ? (saved ? [billLine] : []) : (saved ? [bill] : []);
      return Response.json({ d: { results: records } });
    },
  });
  const tool = adapter.tools.find(entry => entry.name === 'create_order_pro_forma')!;
  const args = { orderId: '123', customerId: '1000001', salesOrganization: '1710', destinationCountry: 'NZ', currency: 'NZD', expectedNetAmount: 20, expectedTaxAmount: 0 };
  const grant = { actionId: 'action', tenantId: 'fixture', environmentId: 'test', principalId: 'staff', releaseChecksum: 'checksum' };
  await assert.rejects(() => tool.run(args), /approved SAP pro forma/);
  const receipt = await tool.run(args, grant);
  assert.equal(receipt.reconciled, true);
  assert.equal(receipt.record.BillingDocument, '90000123');
  assert.equal((await tool.run(args, grant)).created, false);
  await assert.rejects(() => tool.run({ ...args, expectedNetAmount: 21 }, grant), /does not match/);
  bill.AccountingDocument = '12345';
  await assert.rejects(() => tool.run(args, grant), /billing header differs/);
  assert.equal(posts, 1);
});
