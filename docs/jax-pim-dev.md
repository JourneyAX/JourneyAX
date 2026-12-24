# JAX PIM in V7 DEV

Select the scoped project in Back Office → Catalogue → JAX PIM. The workspace is separate from the storefront. A manager or product-manager can enrich drafts. An administrator other than the submitting editor may approve or return with a reason. Assign staff identities through the trusted login provider. A project invitation alone does not change the signed login role. Search by SKU, ERP material, title or category. The history records actors and actions. Revision checks reject stale saves. Approval leaves both channels on hold.

## Import and check

From the root, run `node --import tsx scripts/integrations/pim-catalogue.ts preview 10` to inspect the next batch without advancing the cursor. Replace preview with stage to store up to 100 DEV drafts per run. JAX IQ supplies the primary SKU to SAP mapping. SAP validates material, unit and description. The project catalogue contributes the initial product copy, taxonomy and specs. Held SKUs are recorded in jax_pim_imports. Inspect those before advancing beyond a bad source. The cursor is for initial import, not continuous ERP change capture. Replaying a page preserves existing edits.

Run `node --import tsx scripts/integrations/pim-preflight.ts` for read-only checks. Exit 2 means the dedicated Akeneo host is absent after the Salesforce check. Store the dedicated DEV connection only in the ignored connector profile. Set AKENEO_BASE_URL, AKENEO_TENANT_HOST, AKENEO_ENVIRONMENT=dev, AKENEO_CLIENT_ID, AKENEO_CLIENT_SECRET, AKENEO_USERNAME and AKENEO_PASSWORD. Map AKENEO_FAMILY, AKENEO_NAME_ATTRIBUTE, AKENEO_DESCRIPTION_ATTRIBUTE, AKENEO_CATALOGUE_CODE, AKENEO_LOCALE and AKENEO_CHANNEL as applicable. Pin PIM_AKENEO_ORIGIN and PIM_SALESFORCE_ORIGIN separately in the ignored DEV profile. Use a new connection for the intended catalogue.

## Release control

Keep PIM_PUBLISH_TARGETS and PIM_PUBLISH_TENANT absent while uploads are held. After explicit release, the server command takes one channel (akeneo or salesforce) and a batch limit. It requires the matching tenant and target, approval and current ERP mapping. Salesforce creates inactive Product2 records. Akeneo creates disabled products under a tenant root category. Neither channel activates prices. Read back the exact record before marking verified. Conflicts never overwrite vendor content. Inspect running or uncertain attempts against the target identifier before any manual recovery. No scheduled exports.
