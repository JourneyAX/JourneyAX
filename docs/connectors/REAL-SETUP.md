# Connecting real systems in V7

The canonical JourneyAX runtime and JAX IQ call authorized native connector tools using the scoped, published tenant configuration. The real connector service supports commercetools, Salesforce, Zendesk, SAP S/4HANA, Google Analytics and Power BI. Unconfigured sources return an explicit unavailable result.

## Local development

Use the root `npm run dev` and the private settings described in [Local development](../local-development.md). Vendor credentials belong in the ignored `.env.connectors.local`. The connector process reads them and the gateway, Go and models receive only the authorized results. No import or publication runs during startup.

For a controlled source check, use `node --env-file=.env.connectors.local --import tsx packages/connectors-real/scripts/live-check.ts <connector>` with the intended DEV settings. The diagnostic only performs reads. Vendor changes run through the approved JourneyAX workflow. Configure production credentials and access through the normal deployment and Studio authoring controls.

## Current source setup

- commercetools uses the native project and OAuth API client, with scopes for products, customer accounts, business units, orders and the approved payment/order operations.
- Salesforce uses the dedicated API integration user and the configured organization. For historical relationship recovery, follow the [V6 source checkpoint](../sap-v6-integration-checkpoint.md).
- Zendesk uses an OAuth client or an existing authorized API credential. Customer ticket reads check exact requester ownership. Staff mutations require human approval.
- SAP S/4HANA uses the tenant's dedicated communication arrangements and API user. Review native document flow, product, sales, pricing and remaining authorization evidence in the checkpoint.
- Google Analytics and Power BI use the configured properties and permitted report definitions. Their SDK and API settings are documented in the connector adapter source.

Studio manages which tools are visible and what each role is permitted to do. JAX IQ resolves the registered native relationships and combines source facts with provenance. A disconnected integration remains unavailable until its native connection is restored. The retired trial-data loaders and simulated ERP service are absent from V7. Older test-only pack definitions remain in the repository as regression fixtures and are not publication inputs.
