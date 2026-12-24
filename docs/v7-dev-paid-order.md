# V7 DEV checkout verification

Two separate orders were used to avoid duplicating the original sale.

* **Recovery check** — The test browser closed before the storefront received the Stripe return. The server recovered the payment in 19 seconds. Stripe test mode showed one charge, the paid event appeared once, and commercetools linked the payment. This check did not create another SAP or Salesforce sale.
* **Original paid order** — Stripe test mode and commercetools recorded NZ$2,356.35, including NZ$307.35 GST. SAP sales order **182** and its linked F5 pro forma **90000011** use the approved zero-tax DEV export route for NZ$2,049. The accounting transfer status was D and the accounting document was empty.

Salesforce recorded the sale as a Closed Won opportunity on the linked account. The integration login lacked access to native orders and invoices and could not edit the opportunity after creation. The NZD totals are in the description because the org uses USD. An internal note on the opportunity records the SAP references and GST difference. The note was checked directly in Salesforce.

## Recheck through JAX IQ

Call `verifyDevPaidOrder` from [the read-only verifier](../scripts/integrations/dev-paid-order.ts) with an authenticated DEV staff client, the pinned release context and the independently verified receipt. Keep IDs and approvals outside source control. The verifier checks the customer, CRM opportunity, linked paid commerce order, SAP customer reference, materials and unposted F5. It rejects incomplete pages, including customer order lists beyond the current 25-order limit.

The default check requires equal totals. The approved exception must match the exact commerce order, opportunity, SAP order, F5, currency and tax difference. The original check returned `tax_exception` with a difference of 30,735 NZ cents. This result is computed on read. The Salesforce note persists separately. This was a one-time DEV sync.

## Automatic DEV reconciliation

Set DEV_SYNC_ENABLED=1 only in the ignored local development profile. The root dev launcher starts a separate worker. Require DEV_SYNC_SF_ORIGIN, DEV_SYNC_SAP_ORIGIN, DEV_SYNC_COMMERCE_PROJECT and reviewed DEV_SYNC_SALES_AREA. Use the existing Stripe test, commerce, SAP, CRM and local IQ credentials. Never put vendor secrets in web configuration. Use the repository root for all commands.

- `node --import tsx scripts/integrations/dev-sync.ts --once` discovers committed paid test orders with ready commerce receipts. The watcher also catches receipts settled while the browser or worker was closed.
- `node --import tsx scripts/integrations/dev-sync.ts --reconcile-only` reads existing links and vendor records. It reports CRM-only verification separately from complete verification.
- Inspect dev_order_sync with tenant and environment filters. Retryable failures use backoff. Review jobs require the underlying mapping, tax or validation issue to be resolved. Before requeueing check the exact Salesforce opportunity, SAP customer reference and linked F5. Never clear a write reservation just to retry. A timeout after reservation may have created a real document.
- Unique transaction/order keys, conditional leases and a persisted reservation before each create guard against duplicate events, worker races and lost replies. The original export exception is scoped to one reviewed receipt and existing documents. New sales require matching taxes and totals. No accounting transfer or posting is requested.

Salesforce uses the linked Account and a Closed Won Opportunity. Require API access, Account/Contact reads, Opportunity read/create, sharing visibility, the Closed Won stage and access to Name, AccountId, Description, StageName, CloseDate and IsWon (read). The special prior exception also reads its Note. For vendor-enforced uniqueness an admin can add a unique external ID on Opportunity, backfill the existing keys and grant edit and field access before switching to upsert. This worker performs lookup and create, with no native Salesforce Order or invoice writes.
