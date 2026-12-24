# JourneyAX — Enterprise Agentic Commerce Platform

An AI-powered, multi-tenant commerce platform built on a microservices monorepo. JourneyAX guides customers through conversational product journeys — from discovery and design through to quoting and checkout — powered by a ReAct AI agent, MongoDB Atlas Vector Search, and a JWT-secured API gateway.

---

## Run V7

Use Node.js 22 or 24 and npm 10. Install from the repository root with the committed lockfile.

```sh
npm ci --legacy-peer-deps
npm run build
```

Follow [local development](docs/local-development.md) to obtain the private DEV profile and connector settings.
The example file lists optional settings. The launcher checks the environment, local routes, ports and Stripe test keys before starting any process.

```sh
npm run dev
```

| Entry point | Local URL |
| --- | --- |
| Customer and staff | http://localhost:3008 |
| Back office | http://localhost:3009 |
| API gateway | http://localhost:3010 (default before the DEV port offset) |

## Workspaces

- `apps/` contains the two Next.js sites and nine backend applications. The gateway routes chat through commerce to Journey Runtime. JAX IQ resolves operational data.
- `packages/` contains the shared runtime, connector server, knowledge and publishing libraries, UI components and verification tools.
- `scripts/` contains the launchers, offline checks, inventory tools and operator commands. Read the [V7 usage notes](docs/v7-cleanup.md) before running data operations.

## Check a change

| Command | Purpose |
| --- | --- |
| `npm run build` | Build workspaces in dependency order. |
| `npm run demo:e2e` | Exercise the public storefront and release lifecycle locally. |
| `npm test` | Run core checks, type checks and the hardcoding guard. |
| `npm run test:all` | Include the extended service suites. Database cutover checks have separate safeguards. |
| `npm run lint` | Run the frontends’ configured lint tasks. |

## Deployment

The two frontends have separate Vercel configurations under their app directories. Each builds its workspace and dependencies from the root.
Cloud Build and GitHub Actions use the shared backend image template. The production workflow is restricted to its configured branch for automatic pushes.
See the [deployment plan](docs/deployment-plan.md) for the operating procedure.

## 📁 Key Files

| Purpose | File |
|---|---|
| Gateway route registry | `apps/api-gateway/src/gateway.registry.ts` |
| 3-tier AuthGuard | `apps/api-gateway/src/auth.guard.ts` |
| Commerce entry point | `apps/agent-commerce-service/src/agent.service.ts` |
| Agent and tool loop | `apps/journey-runtime-service/src/agent/agent-loop.ts` |
| Product vector search | `apps/product-service/src/product.service.ts` |
| JWT auth service | `apps/auth-service/src/auth.service.ts` |
| Project isolation context | `apps/project-service/src/project.service.ts` |
| Auth context (web) | `apps/journeyax-web/src/context/AuthContext.tsx` |
| Architecture skill | `skills/journeyax-enterprise/SKILL.md` |

---

*Built by JourneyAX — Enterprise Agentic Commerce Platform*
