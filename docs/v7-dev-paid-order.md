# V7 DEV checkout verification

Two separate orders were used to avoid duplicating the original sale.

* **Recovery check** — The test browser closed before the storefront received the Stripe return. The server recovered the payment in 19 seconds. Stripe test mode showed one charge, the paid event appeared once, and commercetools linked the payment. This check did not create another SAP or Salesforce sale.
* **Original paid order** — Stripe test mode and commercetools recorded NZ$2,356.35, including NZ$307.35 GST. SAP sales order **182** and its linked F5 pro forma **90000011** use the approved zero-tax DEV export route for NZ$2,049. The accounting transfer status was D and the accounting document was empty.

Salesforce recorded the sale as a Closed Won opportunity on the linked account. The integration login lacked access to native orders and invoices and could not edit the opportunity after creation. The NZD totals are in the description because the org uses USD. An internal note on the opportunity records the SAP references and GST difference. The note was checked directly in Salesforce.

## Recheck through JAX IQ

Call `verifyDevPaidOrder` from [the read-only verifier](../scripts/integrations/dev-paid-order.ts) with an authenticated DEV staff client, the pinned release context and the independently verified receipt. Keep IDs and approvals outside source control. The verifier checks the customer, CRM opportunity, linked paid commerce order, SAP customer reference, materials and unposted F5. It rejects incomplete pages, including customer order lists beyond the current 25-order limit.

The default check requires equal totals. The approved exception must match the exact commerce order, opportunity, SAP order, F5, currency and tax difference. The original check returned `tax_exception` with a difference of 30,735 NZ cents. This result is computed on read. The Salesforce note persists separately. This was a one-time DEV sync.
