# JourneyAX V7 cleanup

23 December 2026. Branch `JourneyAX-Dev-V7` starts at V6 commit `c392280`.

## Removed

- Retired corporate-site prototype, marketing assets and generated historical evaluation results. The V6 baseline contains their original files.
- Public catalogue CSV copies and the crawl sitemap. The actual catalogue, documents and tenant releases are served from the existing data stores. Standalone offline catalogue transforms now require explicit private input paths.
- Standalone synthetic connector workspace and ERP service, trial fixture loaders, preview runtime and obsolete one-off publication and theme scripts. The existing Studio publication lifecycle is the operational entry point.
- Duplicate product, clarification, guide, warranty, fitment, plan, quote and order panels. Removed unused browser pricing, fixed product and accessory definitions, synthetic product identifiers and fake validation progress. The existing configured card renderer and source-owned commerce canvases are used.
- Unused legacy commerce model client, configuration fields, duplicate helpers, unused UI imports and styles, and the obsolete sample-customer picker.
- The old destructive development command and shared-database test-cleanup script. Normal development uses root `npm run dev`.

## Retained

| Component | Purpose |
|---|---|
| Go and Studio | Authenticated customer and staff workspaces, card rendering and merchant controls |
| Gateway, auth, project, product, organization and analytics | Scoped access, configuration, catalogue, ingestion and operational reporting |
| Journey runtime and commerce | LLM tool loop, knowledge and memory, durable turn execution, real cart, payment and Care |
| JAX IQ and real connectors | Source identity, relationship traversal and native vendor operations |
| Activepieces piece and dispatch | Existing configured external workflow integration |
| Cache, shared types, database, knowledge, ingestion, Business Pack, journey core and capability SDK | Shared runtime contracts and implementation |
| UI cards | Merchant-configured templates and real specialized experiences, including 3D, roster and space planning |
| Canary, Pack Eval and Test Support | Release evaluation and regression verification. The publication evaluator uses an isolated in-memory store of bounded public source values. |
| Test fixtures | Regression-only connector contracts and historical authoring input under tests/fixtures; no runnable synthetic connector service |
| Merchant card editor | Explicit example data for editing and previewing templates. Runtime product, stock, payment and order data use configured sources. |

The source import review identified the privileged admin bootstrap, ingestion modules invoked by the ingestion command, and the tested real customer-profile provisioner as remaining operator or integration code. They have been preserved with the pending source integration work. The import analysis is conservative because dynamic invocation, routes and published tenant capabilities can select code without a static import.

## Verified

- 68 of 68 regression, boundary, type-check and hardcoding suites passed in a cleared test environment. All 26 build targets passed, including Go and Studio.
- Tracked content decreased from 1,640 files (70.25 MB) to approximately 1,526 files (22.31 MB), including retained regression fixtures. Git records 117 deleted files and 44 relocations.

- Root startup uses the existing private DEV configuration, with 12 local listeners and Stripe test mode.
- Real Go staff lookup of OPP-0001 returned two purchased SKU lines and a source total of NZD 1,849.50.
- Real shopper Go lookup and details canvas returned Mako SKU 7853935, NZD 2,049, catalogue dimensions and a stated five-year catalogue warranty. The answer's component warranty terms require clearer distinction between coverage periods; broader applicable document coverage remains open.
- Studio card gallery loads for PlaceMakers. The gateway now binds project detail and analytics queries to a verified target tenant. Regression checks cover cross-tenant rejection. Studio publication and rollback default to the configured environment and the history display filters by that environment.
- Source-card regression checks prevent invented product identifiers, unsupported stock and compatibility badges, and recalculated quote money.

V7 retains the V6 native integration evidence. No new vendor data, accounting postings or production release activation were performed for this cleanup. Remaining SAP and Salesforce dependencies are documented in [the V6 integration checkpoint](sap-v6-integration-checkpoint.md). The [current enterprise map](journeyax-enterprise-map-v7.html) carries all G1–G17 statuses forward.
