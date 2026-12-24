# JourneyAX V7 cleanup

23 December 2026, updated after the second dependency audit. Branch `JourneyAX-Dev-V7` starts at V6 commit `c392280`.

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
| External workflow compatibility | Historical signed callbacks and dispatch support for existing releases |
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

## Second dependency audit

The follow-up reviewed source imports, route and service entry points, package manifests, dynamic registrations, operator commands, and 4,318 named function, method and class declarations across the 11 applications and 15 packages. TypeScript unused-symbol checks and import tracing identified candidates for removal. The review retains framework entry points, connector operations selectable by published configuration, and supported operator and interchange APIs.

- Removed another 19 obsolete ingestion utilities, the unused knowledge classifier and Markdown loader, old catalogue lookups, duplicate demo-recording and benchmark clients, and direct historical account seeding scripts.
- Removed the unused duplicate room catalogue, accessory lists, image URLs and fixed prices. The 3D planner resolves room components and classifications from the active configuration and product information from the catalogue. Removed the synthetic custom benchtop quote line, unconnected installation selector and client-calculated tax total. The quote engine confirms prices and totals. Missing product prices display as price on request.
- Removed unused Studio card-editor controls and uncalled project/runtime methods. Retired the parallel ingestion converter and populator hierarchy, retaining the attribute extraction used by catalogue reindexing and evaluations.
- Consolidated the root `test` directory into `tests`, retaining the active tenant/persona checks and source fixtures. Replaced obsolete layout checks with executed tests of the actual configured planner, and removed the generated duplicate OKF draft. The original draft and earlier evidence are recoverable from V6.
- Removed shared demo provisioning passwords from current source. Existing DEV accounts and the ignored private connection files were preserved. The repository history predating this change is retained.

### Remaining packages (14)

| Package | Reason to keep |
|---|---|
| `business-pack` | Tenant release schemas, immutable publication, activation, permissions and configuration. |
| `cache` | Catalogue and Studio caching and invalidation. |
| `canary` | Automated public-path acceptance checker and operator CLI. |
| `capability-sdk` | Typed capability dispatch, connector calls and execution boundaries. |
| `connectors-real` | Native SAP, Salesforce, commercetools, Zendesk and other configured source adapters. |
| `database` | Shared MongoDB repositories, release pointers and durable execution storage. |
| `ingestion` | Configured attribute extraction for reindexing and evaluation. The duplicate feed converter was removed. |
| `jax-iq` | Ontology, source identity resolution and shared source query execution. |
| `journey-core` | Shared turn, state, event and public response contracts. |
| `knowledge` | OKF business knowledge ingestion, verification, retrieval, and interchange. |
| `pack-eval` | Studio publication evaluations. Its result gates release publication. |
| `shared-types` | Shared commerce, authentication, configuration and request contracts. |
| `test-support` | Test isolation and safety helpers. |
| `ui-cards` | Shared merchant-configured UI card schemas and templates. |

The sample connector, design system, standalone integration adapter and former pack tooling workspaces have already been retired. Directory-based source snapshots and fixtures in `tests` are for regression or explicit offline authoring. Active merchant knowledge and configuration come from the database.

### Remaining root folders

| Folder | Use |
|---|---|
| `apps` | 11 active applications and services: Go, Studio, gateway, authentication, project, product, organization, analytics, journey runtime, commerce and JAX IQ service. |
| `packages` | The 14 shared packages above. |
| `scripts/dev` | Root `npm run dev` startup, service supervision and startup checks. |
| `scripts/canary` | Authored public-path acceptance scenarios used by the storefront tests and the operator canary. |
| `scripts/integrations` | Offline candidate mapping of IQ identities and ticket references before authorised publication. |
| `scripts/inventory`, `scripts/migration`, `scripts/okf`, `scripts/placemakers` | Explicit catalogue ingestion, knowledge authoring, inventory and tenant migration operators. |
| `scripts` | Test runner, guard, index/reindex operators, deployment commands and the remaining evaluation helpers. |
| `tests` and application/package tests | Automated regression, API and isolation coverage. |
| `config`, `.github` and root build files | Deployment, tenant/service configuration and CI. |
| `docs`, `skills` | Architecture, operational guidance, source integration contracts and retained acceptance evidence. |

The V7 checkout contains no root `artifacts`, `scratch`, `data`, `demo-data`, `packs`, `marketing`, or singular `test` directory. Local dependency folders, compiled build output and test logs are ignored by Git.

### Latest verification

- Fresh production build from cleared generated output: **26/26 targets passed** (zero cached targets).
- Complete isolated regression suite: **68/68 suites passed**, run `2026-12-24T01-44-48-105Z`. This includes the public path, tenant isolation, real connector contracts, quote and payment authority, IQ, runtime, Studio, Go and the hardcoding guard.
- Persona generation check passed with existing authored source data. V6 remained clean at `c392280`.
- No live connector mutations, production database writes, financial postings or deployments were performed in this cleanup. The prior scoped live source evidence and remaining connector acceptance are recorded in the enterprise map. The static dependency audit cannot prove all dynamically selected functions are unused.

## Activepieces retirement

V7 removed the standalone plugin, deployment, executor, signed callbacks, subscription discovery, notification dispatch, analytics and Studio setup routes. Native and MCP connector execution use the existing authorization and action-receipt paths. Recording an approval makes the exact command eligible for one scoped use by the requesting principal. The release validator rejects the retired executor.

The PlaceMakers DEV release **1.3.74** loaded with a verified checksum and its configured connection reference matched the DEV ownership record. Signed JAX IQ reads passed against the real commercetools catalogue, Salesforce Campaign API, Zendesk ticket count and SAP product master. Stripe authenticated in test mode. The configured commercetools catalogue returned 100 products and did not contain SKU 7853935. This SKU was verified separately in the JourneyAX catalogue and its mapped SAP material was verified again in this pass. The checks were read-only. Existing vendor and production release data were preserved.

## Canary and Pack Eval

Canary runs the storefront release smoke checks in `npm run demo:e2e` and the full regression suite. Operators can run the same scenarios against a deployed storefront using the [canary command](okf-platform-implementation.md#evaluation-public-path-and-customer-wording-phase-7). The checks cover SSE, customer card schemas, leaked internals, currency and purchase signals. The duplicate October transcript generator was retired and its evidence remains in `docs/canary`.

Pack Eval runs inside Studio publication through `PublicationGateValidator`. Every blocking suite runs against the staged candidate with isolated storage and the configured evaluation runtime. Exact tenant, version and checksum matching, answer and SKU assertions, and the gate's rollback proof still apply. The unused standalone HTTP evaluator, ambient database loading and file-based suite override were removed.

## Knowledge and Business Pack

The audit traced 827 declarations in 79 TypeScript source files against the V7 applications, workspace packages, operator scripts and tests. Schema fields can be referenced through persisted merchant configuration, so the audit followed schema composition and configured entry points in addition to code imports.

| Source files | Where V7 uses them |
|---|---|
| Knowledge `contracts`, `validator`, `checksum`, `repository`, `limits` | Studio validates and publishes immutable OKF releases. Runtime loads pinned content and applies revocation. Business Pack publication verifies OKF references and any required export artifact. |
| Knowledge `gate`, `policy`, `claim-classes`, `basket-commerce`, `category-scope`, `card-answers` and platform defaults | Runtime resolves tenant business context, permissible claims, catalogue boundaries and answers. Studio uses the same gate for previews. |
| Knowledge `authoring`, `insight`, `acceptance`, `server-evaluation` | Studio hashes draft changes, surfaces verification work and coverage, and evaluates the draft before release. |
| Knowledge `interchange`, `okf-archive`, `artifact-store` | Studio imports and exports OKF ZIP bundles. The runtime worker writes and verifies required immutable GCS artifacts. |
| Knowledge `ingest/*`, `evaluation` and evaluation templates | The OKF source inventory and taxonomy commands build authoring drafts, provenance, verification worklists and coverage reports. |
| Business Pack `schemas/*`, `journey/*`, `validator`, `routing-policy` | Studio preview and server publication compile and validate configuration. The runtime and migration checks consume the published contracts. |
| Business Pack `publisher`, `release-verifier`, `checksum`, `loader`, `repository` | Studio publishes and rolls back with transactional pointer updates. Runtime and IQ read the active or explicitly pinned checksum-verified release. |
| Business Pack `catalog-mapping`, `catalog-mapping-check`, `catalog-scope`, `catalog-integrity`, `commerce-capabilities`, `commerce-settings`, `model-policy-compiler`, `space-planner-validator` and defaults | Studio compiles pricing, tools and model policy, checks catalogue mappings and validates planner references. Product, commerce and runtime services use the published settings. |
| Business Pack `access`, `skill-access`, `tool-states`, `plugins`, `connector-policy`, `welcome`, `dashboard`, `operational-desks`, `support-handoff`, `customer-profiles` | Runtime, IQ and Studio use these for persona permissions, tools, connector scope, and the customer and staff experience. |

Removed the uncalled OKF filesystem-directory reader, moved the in-memory artifact store into test fixtures, and reduced GCS verification to one download and checksum comparison. Removed the unused pointer-only probe, version-only release read, unused schemas and helpers, and the uncalled Studio graph-validation wrapper. Active reads use an authoritative pointer. Pinned reads require a version and checksum. Existing stored-release compatibility, ZIP validation, and regular Studio publication remain covered. The regular test run now also executes the existing GCS outbox, commerce compilation, historical-price and BSON round-trip tests.

## JAX IQ and Connectors Real

The audit traced 827 declarations across 78 source files with named declarations, then checked the package entry points and launch scripts. It followed callers in Go, Journey Runtime, IQ Service, Studio publication, the root dev runner, and operator tooling. For vendor methods it also followed the MCP tool registry and published configuration, which select tools by name.

| Source files | Where V7 uses them |
|---|---|
| IQ `model/*`, `dictionary/*` | Studio checks the ontology schema. Runtime and IQ Service read the model from the published Business Pack. The identity and ticket mapping scripts validate and merge candidate mappings. |
| IQ `keys/normalise`, `keys/repository`, `keys/resolve`, `keys/types`, `keys/mongo-provisioner` | IQ resolves canonical and source IDs, refusing ambiguous or invalid links. The scoped MongoDB writer and index setup support operator reconciliation of verified identity links. |
| IQ `query/*`, `plan/*`, `shape/*`, `ports/*` and `apps/jax-iq-service` | Customer and staff chat, dashboards and operational desks query IQ. The service pins the Business Pack release, traverses declared relationships, builds arguments from verified IDs and returns bounded, validated facts and source metadata. |
| IQ `rules/compile`, `rules/effective`, `scope/*`, `merge/facts`, `merge/crosscheck`, `merge/state-map`, `freshness/limits` | IQ enforces source rules and scoped reads. Fact assembly retains the authoritative source, time, cross-check and conflict information. |
| Connectors Real `cli`, `index`, `server`, `http`, `types` | Root startup registers the native adapters. The MCP server enforces the tenant, connection, input schema and caller scope. The transport authenticates and shapes vendor requests and errors. |
| `commercetools` and its `*-money`, `*-payment`, `*-order-contact` helpers | Catalogue and stock reads, customer and trade records, quote pricing, cart and order operations, and payment linkage. |
| `salesforce`, `account-contact`, `customer-profile` | CRM sales and marketing reads, customer and account lookup, and the explicitly approved identity updates to Salesforce and commercetools. |
| `zendesk` | Ticket intake, scoped history and counts, and approved ticket actions. |
| `sap-s4hana`, `sap-odata`, `sap-bom`, `sap-commands`, `sap-customer`, `sap-document-flow`, `sap-product-organisations` | Configured SAP product, stock, business partner, BOM, sales order and billing operations, including exact reference checks and pro forma controls. Availability depends on each SAP communication arrangement. |
| `google-analytics`, `power-bi`, `scripts/live-check` | Native reporting adapters are available when their configuration is supplied. The operator diagnostic remains available for bounded native source reads. |

Removed the unused IQ execution stub, response cache, parallel audit and error formatting, signal evaluator, list merger, and uncalled mapping and comparison reports. Historical ontology schema fields remain readable. The in-memory identity repository and historical mapping input now live in test fixtures. Removed the duplicate connector launcher, unused adapter helpers and the diagnostic's obsolete write flag. The regression runner now exercises the existing shopper identity, source field projection, account contact, and Zendesk command, count and IQ contracts.

The published PlaceMakers DEV release **1.3.74** verified by checksum. Signed IQ reads returned the expected result from commercetools product search, Salesforce campaign listing, Zendesk ticket counts and SAP material lookup. The IQ query engine also resolved the catalogue SKU to its SAP material and returned the unsolved Zendesk count for the customer-service desk, using the published ontology and verified source bindings. The DEV profile lacked configuration for Google Analytics and Power BI, so those adapters were covered by isolated contract tests. The live run performed reads only.

## Capability SDK and Journey Core

The audit traced 132 declarations in 18 TypeScript files, then checked package exports, the public projection data and indirect callers reached through configuration. The normal execution path is Go → Commerce → Journey Runtime. Journey Runtime uses the agent and tool policy from the verified release, then sends permitted work to native handlers or connector and IQ services.

| Source files | Where V7 uses them |
|---|---|
| SDK `index.ts`, `types.ts` | Runtime handlers, checkout and profile workflows, and the connector runtime share the capability request, execution context and result types. Tool definitions and bindings come from Business Pack. |
| SDK `dispatcher.ts`, `policy-gate.ts` | The runtime dispatches native tools and approved MCP calls. This code enforces permissions, approval and action identity, checks connection ownership and returns execution receipts. |
| SDK `action-ledger.ts` | Scoped write identities and receipt contracts support the durable MongoDB implementation. The in-memory implementation also runs during isolated publication evaluations. |
| SDK `tool-arguments.ts` | The runtime checks proposed tool inputs. The native connector server uses the same validator at the execution boundary. |
| SDK `mcp/index.ts`, `mcp/types.ts`, `mcp/client.ts`, `mcp/transport.ts` | Journey Runtime and IQ Service use the shared client for tool discovery and execution. It manages the MCP handshake, paging, cache expiry, timeouts and scope headers over HTTP. |
| SDK `mcp/directory.ts`, `mcp/pool.ts`, `mcp/secrets.ts`, `mcp/service-auth.ts` | The deployed client obtains the configured service address, scopes clients by tenant and connection, resolves secret references, and applies hosted service authentication. Commerce also uses the scoped secret resolver for payment configuration. |
| SDK `mcp/result.ts` | The client redacts credential echoes and limits structured and text responses before returning them to the model or caller. |
| Core `index.ts`, `types.ts` | Commerce, Journey Runtime, Database and Pack Eval share turn, workspace, pin, fact, result and card contracts. Duplicate turn errors are handled by the runtime API. |
| Core `canary-routing.ts` | Commerce and Journey Runtime use the same stable release assignment for a workspace. |
| Core `public-projection.ts`, `defaults/public-projection.json` | Commerce and Journey Runtime project SSE and buffered responses through the customer-facing field allow-list. Customer error wording comes from the same platform data. |

Removed the unused stage-based capability selector, its fact evaluator, and the old journey resolver that was instantiated but never called during a turn. The duplicate Journey Core graph types went with that resolver. Business Pack remains the source for the published journey schema and compilation. The static server directory and in-process MCP transport moved to test fixtures. The live MCP client still pages and caches tool lists and honors caller cancellation for calls. Public projection has one allow-list policy and drops event names outside it. The existing action-ledger concurrency and replay tests now run with the regular Capability SDK suite.

The fresh build passed **25/25 targets**, the full regression run passed **68/68 suites**, and six additional command and cart boundary tests passed. Against PlaceMakers DEV **1.3.74**, the built MCP client discovered tools and completed signed reads for commercetools, Salesforce, Zendesk and SAP. The IQ engine resolved the known catalogue SKU to its SAP material using the published ontology. Vendor verification was read-only.

## Database and Cache

The audit traced 176 declarations across 11 source files. It also checked Nest routes, outbox event registrations, MongoDB access through repository interfaces, and the CLI that applies indexes.

| Source file | Where V7 uses it |
|---|---|
| Database `index.ts` | `connectToDatabase` reuses clients by explicit URI and database for service repositories. Connectors Real also creates a dedicated pool for replay storage. Pool close and explicit test injection support shutdown and isolated tests. |
| Database `types.ts` | Collection names, tenant and environment scope, and persisted records shared by release activation, approvals, notifications, analytics, transcripts, knowledge gaps and the outbox. |
| Database `indices.ts` | `ensureDatabaseIndices` is an operator command. It defines uniqueness, expiry and lookup indexes for published releases, knowledge, workspaces, commerce and events. |
| Database `cutover.repository.ts` | `getReleaseActivation` gates routing to a published release. `promoteReleaseActivation` verifies the release and active pointer, checks the expected revision and writes the activation and audit record in one transaction. Studio exercises both functions when evaluating publication and rollback. |
| Database `commerce.repository.ts` | `CartQuoteRepository.commit` persists a cart and quote together. `CheckoutQuoteRepository.reserveOrder`, `rejectCheckout` and `settle` manage the order and quote lifecycle. The paid-event outbox record shares the transaction. |
| Database `outbox.ts` | Runtime workers enqueue and claim events, record success and retryable failure, and expose metrics and dead-letter recovery. The lease-renewal method is exercised by the durable execution regression suite. |
| Database `notifications.ts` | The outbox and Studio call `dispatch` for configured outbound email and webhooks. It resolves scoped credentials and checks rate limits and suppressions before sending. Studio uses `listDeliveries` for history. |
| Database `assertion.ts`, `service-identity.ts`, `replay.store.ts` | The gateway signs scoped identity and staff groups. Receiving services verify them, and runtime and connectors claim nonces to prevent request replay. |
| Cache `index.ts` | Product Service caches searches, details, release-scoped pricebooks and embeddings. Studio caches catalogue previews and knowledge stats. `cacheKey` scopes entries, `getOrSet` handles TTLs and concurrent loads, and `invalidateProject` clears affected entries after writes. |

Removed an unused synchronous MongoDB getter, duplicate activation wrappers, unused record definitions, and notification enqueue, callback and direct retry methods with no application callers. Outbound notification delivery, suppression lookup, worker retries and delivery history remain supported. The external release-activation routes and stored collection names are retained.

Cache now escapes key components to avoid delimiter collisions. Some existing Redis keys will miss once after upgrade and expire on their original TTL. Concurrent reads share one load per key, and invalidation prevents earlier loads in the same process from repopulating stale entries. Product Service invalidates after catalogue writes, including partially completed batches. Redis invalidation clears shared keys. In-flight loads in another process remain governed by the configured TTL.

The full build passed **25/25 targets**, and the regression runner passed **69/69 suites**, including the existing MongoDB isolation tests and the new Cache suite. A read-only MongoDB check verified connection reuse and matched the published PlaceMakers DEV **1.3.74** checksum to its activation record. A temporary local Redis instance verified cross-process reads, TTL, refresh, project isolation, invalidation and source fallback during an outage.

## Design System and UI Cards

The standalone `packages/design-system` workspace was retired in `4bfaa8a`. Go and Studio both import `@journeyax/ui-cards/styles.css`. Go applies the configured theme to the page, and Studio applies the selected theme to its preview. Project Service validates the merchant's template against the shared catalogue. Go resolves the published template first and uses the platform default when the merchant has no override.

The audit checked 84 named declarations, the renderer registry, default template trees, stylesheet selectors, and Studio's dynamically selected primitives and actions.

| File | What V7 uses |
|---|---|
| `src/index.ts` and `package.json` | Root exports serve Runtime, Project Service, Go, Studio and Canary. Browser consumers use the `react`, `answers`, and `styles.css` entry points. Removed unused `catalog` subpath and the three re-export files. |
| `src/catalog/card-types.ts` | `CARD_TYPES` validates card state, `CARD_TYPE_NAMES` populates authoring and runtime choices, and the shared `CardInstance` now supplies Go's card type and state. The live schemas retain their product, quote and totals definitions. Removed the unused `ProductRef` schema. |
| `src/catalog/primitives.ts` | `primitives` is the editor and validation catalogue. `dyn` accepts literal and data-bound props, and the shared value-action fields wire input controls. Studio uses one shared list of layout containers. All 26 primitives remain available to saved templates, including Divider, Spacer, Progress and Swatches. |
| `src/catalog/actions.ts` | The 17 action definitions feed the renderer and Project Service validation. This includes cart changes, product details, confirmations, forms and branch selection. |
| `src/templates/defaults.ts` | `DEFAULT_TEMPLATES` supplies 25 default specs. The state and item binding helpers compose the shared product tiles, accessory rows, pre-payment review, quote lines and totals. Removed an unused getter and options with no callers. |
| `src/theme/tokens.ts` and `styles.css` | `mergeTokens` overlays the merchant's theme, `tokensToCssVars` binds preview styles, and `applyTokens` applies the storefront theme. The stylesheet uses those variables for card surfaces, images, typography and controls. Removed a CSS string serializer used only in a test. |
| `src/react.tsx` | `CardRenderer` applies state and settings, and resolves repeat bindings for actions. `PrimitiveView` renders nodes in the visual editor. Currency, icons, image fallbacks, question inputs, carousel navigation and action emission remain inside the renderer. Catalog initialization now lives with the renderer, and its internal helpers are private. |
| `src/answers.ts` and `src/forms.ts` | Answer labels and summaries carry clarification choices back into the conversation. `nearbyInRange` offers a numeric correction. `cleanText` and `validateFormValues` share the same rules between the storefront and server. |

Commerce Service no longer declares a direct UI Cards dependency. Runtime handles card creation and validation. A before-and-after comparison found identical default templates, state schemas, primitive definitions, action schemas and default theme tokens.

Studio's visual editor now preserves both placements when a template reuses an element, such as the product-detail tile shared by Suggestions and Similar Products. Saving from the editor gives each placement its own node ID and keeps its contents, bindings and actions. The regular test runner now checks all 25 Studio template round trips, editor placement rules and the UI Cards package typecheck.

The uncached monorepo build passed **25/25 targets**, and the full test runner passed **70/70 suites**. Offline Chromium verified storefront theme changes, scoped Studio preview colours, a white product-image background with the white surface token, both carousels after an editor round trip, and cart and clarification button payloads. Two guide and content-page tokenizers use explicit array types for the public-path typecheck. The guide and content-page tests passed with the same search behaviour.

## Ingestion and Shared Types

V7 uses two different ingestion entry points. The small Ingestion package extracts product attributes for catalogue maintenance and conversation evaluation. Studio starts the web workers for imports. Removing those workers would break imports even though the package builds separately.

### Package files and consumers

| File under src | What V7 uses |
|---|---|
| Ingestion · `index.ts` | One public entry for the reindexer, evaluation and extraction checks. |
| Ingestion · `product-attributes.ts` | `extractProductAttributes` reads specs, attributes and product fields before trying merchant patterns. `comparisonKey` matches aliases regardless of spaces or case. The mapping defines the output names and normalization. Both functions are used. |
| Shared Types · `index.ts` | Re-exports the active modules. Removed 12 unused contracts for tenants, users, bills of materials, quotes, connector configuration, catalogue sync, leads and checkout. The separate commerce quote contract is active. |
| `principal.ts` | `principalFrom` builds the caller identity. Staff and audience checks, group normalization and group bounds support authorization. Removed the unused anonymous ID. |
| `rbac.ts` | `can`, `permissionsFor` and `requiredPermission` handle permission checks, UI access and route policy. Kept the permission tables private. |
| `tenancy.ts` | `isPlatformTenantId` and `checkSelfServiceTenant` protect tenant creation. Reserved IDs, format checks and normalization stay internal. |
| `service-url.ts` | `resolveServiceUrl` locates services. `UNATTRIBUTED_PRINCIPAL` marks calls without a named caller. |
| `measure.ts` and `catalogue-evidence.ts` | `humanizeMeasure` and `metricLengthEquivalents` support catalogue matching and display. `isCatalogueAbsenceStatement` identifies claims about missing products. |
| `commerce.ts` | Quote input lines, calculated lines, validation, status and the saved commerce quote connect the quote producers and consumers. |
| `commerce-money.ts` | Currency fraction digits, ratio rounding, minor-unit conversion, rate calculations and allocation support pricing and totals. |
| `commerce-pricing.ts` and `commerce-limits.ts` | `priceCommerceLines` applies the pricing policy. `validatePaidOrderItems` enforces paid-order limits. Retained currency checks with typed lines. |

### Where the actual imports run

| File | Live responsibility |
|---|---|
| Studio `KnowledgeBase.tsx`, `IngestionSources.tsx` and knowledge routes | Save sources, start a preview or configured import and poll the correct project's job. Both route names share the authenticated handler. The gateway bypasses the response cache for ingestion status. |
| Product Service `product.controller.ts` and `product.service.ts` | Authorize requests, validate options, launch the selected worker and read jobs by project and ID or latest. A five-page preview forwards its limit to the page worker. |
| Web `scripts/ingest-project.ts` and `scripts/run-ingest.ts` | The first handles page discovery and WebSphere imports. The second runs selected catalogue stages or the full pipeline. Both record job progress. |
| `services/knowledge/pipeline.ts` | `runPipeline` dispatches 16 configured stages. Feeds, web merge, narratives, PDFs, articles, options, decoration, caps, lead times, visuals, design and cap knowledge, taxonomy, directory, catalogue extraction and brand summaries all have callers. Unknown stage selections fail before processing. |
| `source-file.ts` and `csv-feed.ts` | `downloadSource` refreshes CSV and PDF downloads atomically by full source URL. `streamCsv`, `foldRow` and `buildCatalogue` combine products, prices and warehouse stock, including zero stock. |
| `extractor.ts` and `websphere.ts` | `extractPage` and `composeContent` read browser pages. `iterateProducts` discovers and enriches products, `fetchOptionSpace` gets choices and `composeWsContent` produces searchable text. |
| `types.ts`, `chunker.ts`, `embedder.ts` and `mongo.ts` | Document metadata and type select the splitting rules. `chunkContent` cleans and splits text. `embedTexts` checks batch results. `indexPage` stores project-scoped chunks. Removed duplicate indexing, single-text embedding and redundant chunk wrappers. |
| `option-space-derive.ts` and `lead-time.ts` | Sort sizes, resolve colour keys, derive garment types and choices, parse the lead-time feed and match by product type. |
| `decoration.ts`, `cap-decoration.ts` and `design-visuals.ts` | Configured merchants use palette, garment and text-slot capture, cap colour and mesh lookup, and image calibration and analysis. These functions remain reachable through selected stages. |

**Operator changes.** Reindex with `npx tsx scripts/reindex-product-attributes.ts --tenant <id> --mapping <catalog-mapping.json> --dry-run` first. Both arguments are required. The old fallback could apply one merchant's definitions to other projects. Configure `INGEST_PAGE_ORIGINS` on Product Service with the approved HTTPS origins for browser imports and install Playwright Chromium there. Set `INGEST_WORKER_CWD` if the web app is outside the expected sibling directory.

**Verification scope.** Local CSV replay includes a stock change from five to zero. Local PDF and HTML checks cover text extraction, project isolation, chunk order and embedding alignment. The import tests substitute storage and embedding responses. A separate headless Chrome check extracted a product and a support guide from local HTML with page requests blocked. No merchant data was reindexed.

## Scripts and packs

The root `packs/` directory was already retired. V7 loads the active or pinned database release. A legacy directory is an input to an explicit offline command. Keep any local snapshots outside the checkout.

The review covered 42 tracked files under the root scripts directory at the starting commit, seven scripts in application and connector workspaces, 55 Business Pack source and defaults files, two Pack Eval source files and two shared pack fixtures. It checked symbol references, shell functions, startup and CI commands, registry lookups, CLI branches, tests and explicit file reads. A helper with only an external operator caller is labelled separately below. The static reference scan covered 1,110 tracked code files. Its 816 declarations include types and constants as well as named functions and methods.

### Automatically invoked scripts

| File under scripts | Caller and function-level decision |
|---|---|
| `dev/start.mjs` | Root dev command checks port availability, starts Turbo and forwards signals. |
| `dev/stack-config.mjs` and `dev/stack-config.test.mjs` | Service list, vendor variable filter and development profile checks serve startup and service supervision. Temporary profiles exercise port collisions and live-mode refusal. |
| `dev/watch-service.mjs` | Backend dev commands watch compiler output, restart on a clean build, stop the old child and handle termination. |
| `cloudbuild-detect.sh`, `cloudbuild-build-push.sh`, `cloudbuild-deploy.sh`, `cloudbuild-update-urls.sh` | Four separate steps named by `cloudbuild.yaml`. Detect services, build and wait for slots, provision deployment references and roll out services, then resolve service URLs. Removing any one breaks the deployment plan. |
| `run-all-tests.mjs` and `test-suites.json` | Parse flags, expand and deduplicate suites, run commands, collect structured failures and write the summary. Registered the missing storefront configuration test here. |
| `architecture-closure.spec.ts` | Two tests assert a 503 with no theme when a tenant has no canonical configuration. Replaced top-level await so the repository test runner can execute the file. |
| `ci-hardcoding-guard.ts`, `guard-config.json` and `tests/ci-hardcoding-guard.spec.ts` | Load rules, discover platform code, handle comments, inspect evaluation branches and scan calculator citations. The scanner and self-check now share one predicate. Regression tests exercise the real scanner on arrays and envelopes. The obsolete Business Pack directory scan is gone. |
| `canary/placemakers.canary.json` | Scenario input to public-path tests and operator checks. Keep as source. |
| `offline-credential-isolation.ts` | The portfolio suite imports this first. It clears inherited credentials in that test process, checks loopback destinations for DNS, sockets, HTTP and fetch, and fails on recorded external attempts. Removed the unused reset and copies of the violation log. |
| `portfolio-inventory.spec.ts` | Constructs temporary manifests and isolated evidence, checks URI selection, discovery, classification, readiness, cutover, parity and the dry run. It now covers both planner layouts and precedence. |
| `inventory-tenant-connectors.spec.ts` | Removed. This unregistered runner duplicated the portfolio suite and relied on a second tenant list. Its distinct checks now run in the registered suite, using the manifest for customer and fixture membership. |

### Operator commands and shared helpers

Run these only for the indicated operation. An import count of zero is normal for a CLI. The cleanup ran local checks and left operator data jobs, deployment, publication and vendor calls alone.

| File under scripts | What is used |
|---|---|
| `inventory-tenant-connectors.ts` | The inventory command validates the portfolio schema, classifies tenants, resolves explicit sources, optionally reads non-production evidence, scans for secrets and direct URLs, builds and audits candidates and reports blockers. Removed the redundant tenant list, unused discovery suffix and per-project report parameter. Report output stays with the outer command. |
| `evaluate-seed-migration-dry-run.ts` | Resolves Git context, discovers and validates supplied releases and checks migration readiness without writing by default. Both migration commands use the same manifest and source reader. |
| `migration/pack-source-reader.ts` | Reads a supplied manifest, model policy, component files and arrays, then validates the release. Reads the planner once, preferring the extension over the older experience location. There is no implicit checkout root. |
| `migration/build-placemakers-okf-draft.ts` | Builds concepts, hashes, relationships and draft evidence, validates and evaluates the draft used in publication tests. Preserve authoring inputs and their unverified status. |
| `inventory/capture-pack-structure.ts` and `inventory/placemakers-inventory.ts` | Operator snapshot of published structure and read-only tenant inventory. The table and formatting helpers build the dated report. |
| `okf/snapshot-catalogue.ts`, `okf/ingest-taxonomy.ts` | Snapshot source categories and derive, audit, evaluate and export the knowledge draft. Retained the ingest, authoring and scenarios JSON under `okf/tenants` because Studio, runtime tests and the publishing command read them. |
| `okf/apply-tenant-release.ts` and `placemakers/switch-model.ts` | Operator commands for release planning, rehearsal, publication, verification, rollback and isolated model changes. The service wiring and in-memory gate check changes before an explicit write. Both commands now require `JOURNEYAX_RELEASE_ACTOR` for `--apply` so a previous operator's approval is never reused. This field records attribution only. |
| `placemakers/import-personas.ts` and `placemakers/personas.ts` | Read source sheets, map systems, derive team and role readiness, validate and serialize the library, attach scenario help and generate case notes and coverage. Project Service tests reuse the helper functions. |
| `placemakers/ingest-content-pages.ts`, `placemakers/ingest-product-guides.ts` | Collect web articles and shared product guides, deduplicate, link to SKUs and maintain the corresponding document collections. Operator-only write and removal modes were preserved. |
| `ensure-database-indices.ts` and `reindex-product-attributes.ts` | Explicit index maintenance and tenant-scoped product attribute backfills. Reindexing is also imported by runtime and catalogue tests. |
| `integrations/iq-identity-candidate.ts`, `integrations/iq-retail-ticket-candidate.ts` | Build scoped identity or customer-access and connector changes in memory and validate the dictionary. The first has an IQ test. The second has an external recovery caller but no tracked V7 application caller. Retained it to protect that workflow. |
| `eval/run-conversation-eval.ts` | Classify prompts, load catalogue evidence, extract requested attributes and expected SKUs, evaluate product and advice answers, check for internal IDs, calculate timings and produce reports. Runtime tests import the scoring helpers. Removed ignored reference and tool arguments. |
| `eval/compare-catalogue-sources.ts`, `eval/run-okf-coverage-audit.ts`, `benchmark-placemakers-latency.ts` | Compare indexed and database results, report knowledge gaps, or validate and compare two saved traces. Removed an unused relationship projection, unused prompt transformations and CLI-only exports. These are manually invoked diagnostics. |

### Pack and workspace boundaries

| Source group under Business Pack | Functions and consumers |
|---|---|
| Access, skill access, tool states, connector policy | Resolve role and skill entitlements, choose the most specific tool state and restrict usable connectors. Caller identity and permissions determine the available operations. |
| Catalogue mapping, mapping checks, integrity and scope | Resolve fields, extract price and availability, inspect actual catalogue fields and build scoped queries. Product Service and Studio need the same mapping rules. |
| Commerce capabilities and settings, model policy compiler, routing policy | Compile permitted commerce operations, provider candidates, model overrides and the publishable default route from merchant configuration. |
| Journey schema, compiler, validator and exports | Validate authored graphs, generate stage IDs and compile a graph into journey definitions for publication. |
| Welcome, dashboard, operational desks, customer profiles and support handoff | Resolve the persona greeting, dashboard queries and records, staff work surfaces, identity and support settings. |
| Plugins, space planner validator and validator | Check plugin access, room layouts, compatible equipment, formulas and the complete release before publication. |
| Barrel files, defaults and field schemas | The exported schemas build the release validator and supply defaults even when a field has no direct application import. Checksum and verification also cover historical shapes. |

- `packages/business-pack/src` serves publication, runtime, Studio and commerce. Schema and default files define release shape, policy and catalogue bindings. The validators check access, tools, connectors, content and references. Journey compilation remains available for configured graphs. The unused stage-binding type alias was removed. The schema that validates stage bindings remains in use.
- `publisher.ts` publishes and rolls back through the transaction and activation helpers. `release-verifier.ts` and `checksum.ts` check release integrity. The repository and loader read active and pinned versions. Commerce and Runtime call those methods directly, including checkout and paid-order delivery.
- `packages/pack-eval/src/index.ts` exposes the evaluation runner. Project Service calls `runSuite` during publication. Rendered SKU extraction is used for the product assertions. The shared test factory and planner JSON under `tests/fixtures/business-packs` supply connector isolation and planner tests.
- In the web app, `discover-placemakers-sitemap.ts` discovers links, `transform-placemakers-sitemap.ts` prepares page input, `transform-placemakers-csv.ts` escapes fields and maps leaf categories, and `ingest-project.ts` and `run-ingest.ts` execute the two import paths described above.
- Runtime's `guard-mongo-integration.ts` checks the integration test database selection. The real connector package's `live-check.ts` routes operator checks to provider functions through a dispatch table. Those callbacks remain in use.

**Local verification.** The uncached workspace build passed 25 of 25 targets. The full run passed 71 of 71 suites, including the newly registered storefront check and the consolidated portfolio tests. The four Cloud Build shell files passed Bash syntax checks. Live publication, database maintenance and vendor calls were excluded from these checks.

## Tests and fixtures

The baseline had 343 TypeScript test entry points. The full runner reached 321 of them and ran 12 of those more than once. One additional Node test checks the development startup configuration.

| Area | Decision |
| --- | --- |
| Missing offline coverage | Register 12 Runtime files, three storefront files and one each in Auth, Back Office, Product and Project. They cover ownership, isolation, approvals, checkout, evaluation, product writes and publication. |
| Overlapping runs | Keep payment, case intake, gateway trust, evaluation, cart, order and image checks in their named release suites. The runner selects the shorter command only when every overlapping suite is selected. Focused runs keep full coverage. |
| Runtime fixtures | Share the scripted model for connector and account tests. Each conversation starts with its own request and result history. Keep separate user, group, account and approval assertions. Keep the scripted HTTP server for transport tests. |
| Studio and publication | Share the project API request recorder between persona and company tests. Share a fresh release database between pack hardening and persisted release verification. Keep the original checksum inputs and independently recorded expected digests. |
| Shared reporting | Use the existing test-support reporter in 15 suites. Preserve all 164 explicit calls. Keep the custom failure lists and MongoDB teardown logic where they differ. |
| Connector data | The manifest loads all 11 connector definitions and seed sets by directory. Retain them for offline contracts, tenant isolation and replay. Keep staff, persona, knowledge, mapping, identity and release inputs. |
| Removed files | The gateway guard placeholder contained only a comment. The unused attributes fixture reread the catalogue mapping. The public smoke script printed a response already asserted by the streaming and release tests. |
| Evaluation | The CSV loader and scorer now share a mapping lookup relative to the evaluation script. The timber size and treatment check uses the same file from either working directory. Internal identifier checks cover leaked IDs and valid customer-facing item numbers. |

The full registry covers 340 TypeScript test files and the startup Node test. The two routing and MongoDB cutover specs stay behind the explicit test database guard. Run them separately in an isolated integration environment. Test doubles and in-memory repositories keep the offline checks independent of live customer records.

## Repository root

The V7 root has 14 tracked files. Startup, release tooling, hosting providers and repository instructions still use them. No tracked top-level file was safe to drop.

| Files | What uses them |
| --- | --- |
| `package.json`, `package-lock.json` | npm resolves 11 apps and 14 packages. The lock records local links and nested packages as well as registry versions. No registry package was added or upgraded during this pass. |
| `tsconfig.json` | Root TypeScript scripts and tsx use the compiler defaults, including decorator metadata. Each app has a separate build config. |
| `turbo.json` | Orders shared builds, forwards the declared environment and keeps development watchers running. |
| `.gitignore`, `.env.example` | Protect private profiles and keys and document optional endpoints. The actual development launcher reads two private local profiles. |
| `.dockerignore`, `Dockerfile.template` | Limit the context, install workspaces from the lock, build the selected backend and dependencies, then run the compiled workspace entry point. Project and Runtime use nested output. Preserve service-local modules for dependencies with different versions. |
| `cloudbuild.yaml` | Runs detection, build and push, deployment, and service URL updates. GitHub Actions also uses the shared image template. A runtime edit must rebuild Project because it imports the runtime evaluation adapter. |
| `.vercelignore` | Keep manifests while excluding backend application source, credentials and generated outputs. Both frontend build commands use the root Turbo graph. |
| `AGENTS.md`, `CLAUDE.md` | Shared contributor instructions and the reference that loads them. |
| `HANDOFF.md`, `README.md` | Historical interface agreements and current setup instructions. Use the local development guide for active port overrides. |

### Direct tooling dependencies

- Turbo orchestrates workspace tasks. The DEV launcher imports dotenv and the service watcher starts the root TypeScript compiler. tsx loads offline checks, inventory and knowledge operators.
- Connector inventory uses Ajv, MongoDB and dotenv. Persona import and conversation evaluation parse CSV. The release and model operators load reflect-metadata.
- Root scripts import Business Pack, Database, JAX IQ and Knowledge. The test-support workspace provides the in-memory store for isolated publication evaluations.
- Commerce and Product import body-parser, Analytics imports dotenv, Runtime uses Express middleware and Project validates config with Zod. Declaring them directly allows production workspace installs to resolve them without relying on Nest or a sibling package to install them.

The dependency cleanup removed 43 local entries outside the lock, including the retired sample connector link and old Activepieces dependencies. A fresh checkout already excludes them. Existing operator profiles, source inputs, worktrees, SAP work and connector secrets are outside this cleanup.
