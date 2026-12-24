import { StaticMcpServerDirectory } from '../../../packages/capability-sdk/test/helpers/mcp-adapters';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { McpClientPool, MemoryActionLedger } from '@journeyax/capability-sdk';
import { PackRepository, publishBusinessPack, compileAgentCommerceCapabilities, type BusinessPackRelease } from '@journeyax/business-pack';
import { MemoryDb } from '@journeyax/test-support';
import { rawLegacyFixture } from '../../../packages/business-pack/test/fixtures/legacy-pack.fixture';
import { ModelGateway, type AgentExecutionRequest } from '../src/kernel/model.gateway';
import { AgentTurnLoop } from '../src/agent/agent-loop';
import { CapabilityGateway } from '../src/kernel/capability.gateway';
import { ApprovalService } from '../src/kernel/approval.service';
import { ApprovalStore } from '../src/approval/approval.store';
import { RealConnectorServer, commercetools, googleAnalytics, salesforce } from '../../../packages/connectors-real/src/index';
import { mockVendor, realDeps } from '../../../packages/connectors-real/test/helpers';
import { connectorPack, workspace } from './helpers/connector-pack';

delete process.env.MONGODB_URI;

/**
 * The real path, with a scripted model and pretend vendors: the agent loop offers a person the connectors their team may use, loads one
 * system's tools from the real connector server over MCP, and a call travels through the pack's rules and the MCP client to the real
 * server and on to the vendor's API (a pretend commercetools, Salesforce and Google Analytics here). The registry and the rules are the
 * current draft pack's own, so this is the test that the pack, the runtime and the real server fit together.
 */
const TENANT = 'placemakers';
const ENVIRONMENT = 'production';
const KEY = 'e2e-real-connectors-key-6c1f0a9d2b7e4c35';
const COMMAND_SECRET = 'e2e-only-command-authority-over-32-characters';
const CONNECTION_REF = 'e2e-real-source-connection';
const oldCommandSecret = process.env.JAX_COMMAND_SIGNING_SECRET;
const VENDOR_SECRET = 'vendor-client-secret-never-seen-by-the-model-77';
const DRAFT = JSON.parse(readFileSync(path.resolve(__dirname, '../../../tests/fixtures/placemakers/agent-draft.json'), 'utf8'));
// The pack as published switches the real systems on one at a time, as each vendor account is ready. This test is about all four fitting
// together, so it works on a copy of the draft's connectors with all four on.
const REAL_IDS = ['commercetools', 'salesforce', 'google-analytics', 'power-bi'];
const ALL_REAL_ON = { ...DRAFT.extensions.connectors, connectors: DRAFT.extensions.connectors.connectors.map((c: any) => (REAL_IDS.includes(c.connectorId) ? { ...c, enabled: true, connectionRef: CONNECTION_REF } : c)) };
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

let server: RealConnectorServer;
let gateway: CapabilityGateway;
let approvals: ApprovalService;
let pool: McpClientPool;
const publishedPacks = new Map<boolean, BusinessPackRelease>();
const audit: any[] = [];
let shop: Awaited<ReturnType<typeof mockVendor>>;
let analytics: Awaited<ReturnType<typeof mockVendor>>;
let crm: Awaited<ReturnType<typeof mockVendor>>;
let shopBroken = false;
const cartLines: any[] = [{ id: 'li-1', name: { en: 'Combo kit' }, quantity: 1, variant: { sku: '5009059' }, price: { value: { currencyCode: 'NZD', centAmount: 60901, fractionDigits: 2 } }, totalPrice: { currencyCode: 'NZD', centAmount: 60901, fractionDigits: 2 } }];
const CART = '3f2a8c1e-0b7d-4c59-9d6e-5a1b2c3d4e5f';
const cart = (version: number) => ({ id: CART, version, cartState: 'Active', lineItems: cartLines, totalPrice: { currencyCode: 'NZD', centAmount: 60901 * cartLines.length, fractionDigits: 2 } });
let cartVersion = 1;

type Step = (req: AgentExecutionRequest, round: number) => { content?: string; toolCalls?: Array<{ id: string; name: string; arguments: Record<string, any> }> };

before(async () => {
  process.env.JAX_COMMAND_SIGNING_SECRET = COMMAND_SECRET;
  shop = await mockVendor((request) => {
    if (request.path === '/oauth/token') return { json: { access_token: 'ct-token', expires_in: 3600 } };
    if (shopBroken) return { status: 503, json: { message: 'upstream down' } };
    if (request.path.endsWith('/products/search')) return { json: { total: 1, results: [{ id: 'p1', productProjection: { id: 'p1', name: { en: 'Cordless combo kit' }, masterVariant: { sku: '5009059', prices: [{ value: { currencyCode: 'NZD', centAmount: 60901, fractionDigits: 2 } }] }, variants: [] } }] } };
    if (request.path.endsWith('/customer-groups')) return { json: { results: [] } };
    if (request.path === `/shop/carts/${CART}` && request.method === 'GET') return { json: cart(cartVersion) };
    if (request.path === `/shop/carts/${CART}` && request.method === 'POST') {
      cartLines.push({ id: `li-${cartLines.length + 1}`, name: { en: 'Added' }, quantity: request.body.actions[0].quantity, variant: { sku: request.body.actions[0].sku }, price: { value: { currencyCode: 'NZD', centAmount: 1000, fractionDigits: 2 } }, totalPrice: { currencyCode: 'NZD', centAmount: 1000, fractionDigits: 2 } });
      cartVersion++;
      return { json: cart(cartVersion) };
    }
    return undefined;
  });
  analytics = await mockVendor((request) => {
    if (request.path === '/token') return { json: { access_token: 'ga-token', expires_in: 3599 } };
    if (request.path.endsWith(':runReport')) return { json: { dimensionHeaders: [{ name: 'date' }], metricHeaders: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'keyEvents' }], rowCount: 1, rows: [{ dimensionValues: [{ value: '20261024' }], metricValues: [{ value: '310' }, { value: '250' }, { value: '12' }] }] } };
    return undefined;
  });
  crm = await mockVendor((request) => (request.path === '/services/oauth2/token' ? { json: { access_token: 'sf-token' } } : { json: { totalSize: 0, records: [] } }));

  const env = {
    COMMERCETOOLS_PROJECT_KEY: 'shop', COMMERCETOOLS_CLIENT_ID: 'c', COMMERCETOOLS_CLIENT_SECRET: VENDOR_SECRET, COMMERCETOOLS_REGION: 'r', COMMERCETOOLS_API_URL: shop.url, COMMERCETOOLS_AUTH_URL: shop.url,
    GA4_PROPERTY_ID: '1234', GA4_API_URL: analytics.url, GA4_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'a@b.iam.gserviceaccount.com', private_key: privateKey, token_uri: `${analytics.url}/token` }),
    SALESFORCE_INSTANCE_URL: crm.url, SALESFORCE_CLIENT_ID: 'sf', SALESFORCE_CLIENT_SECRET: VENDOR_SECRET,
  };
  const deps = realDeps();
  const connectors = [commercetools(env, deps), googleAnalytics(env, deps), salesforce(env, deps)];
  server = new RealConnectorServer({ connectors, tenants: [TENANT], environmentId: ENVIRONMENT, connectionRef: CONNECTION_REF, commandScopeSecret: COMMAND_SECRET, apiKey: KEY, warn: () => {} });
  const base = await server.listen(0);
  pool = new McpClientPool({
    directory: new StaticMcpServerDirectory(Object.fromEntries(connectors.map(({ connectorId }) => [connectorId, `${base}/mcp/${connectorId}`]))),
    secrets: { resolve: async () => KEY },
    nodeEnv: 'test',
  });
  const db = new MemoryDb();
  await db.collection('tenant_connections').insertOne({ tenantId: TENANT, environmentId: ENVIRONMENT, connectionRef: CONNECTION_REF, provider: 'connectors-real', status: 'active', enabled: true });
  gateway = new CapabilityGateway({ db, mcpClients: pool, actionLedger: new MemoryActionLedger(), connectorAudit: (event) => audit.push(event) });
  approvals = new ApprovalService(new ApprovalStore({ explicitMemory: true }));
  for (const withSkills of [false, true]) {
    const content = draftRelease(withSkills);
    const published = await publishBusinessPack(db as any, content);
    publishedPacks.set(withSkills, await new PackRepository(db as any).loadPinnedPack(TENANT, ENVIRONMENT, content.manifest.version, published.checksum));
  }
});
after(async () => {
  await pool?.closeAll(); await server?.close(); await shop?.close(); await analytics?.close(); await crm?.close();
  if (oldCommandSecret === undefined) delete process.env.JAX_COMMAND_SIGNING_SECRET; else process.env.JAX_COMMAND_SIGNING_SECRET = oldCommandSecret;
});

const agents = DRAFT.agents.map((a: any) => ({ ...a, modelPolicyRef: 'default' }));
const draftRelease = (withSkills = false) => {
  const connector = connectorPack(ALL_REAL_ON, { tenantId: TENANT, environmentId: ENVIRONMENT, agents });
  const pack: any = structuredClone(rawLegacyFixture);
  pack.manifest.version = withSkills ? '1.0.1' : '1.0.0';
  pack.agents = connector.agents.map(agent => ({ ...agent, ...(!withSkills ? { skills: [] } : {}) }));
  pack.extensions = connector.extensions;
  pack.modelPolicy.defaultPolicy = 'default';
  pack.modelPolicy.policies = pack.modelPolicy.policies.map((policy: any) => ({ ...policy, policyId: 'default' }));
  // The plugins and who has them are the draft's own, so a connector a plugin names is the person's only if they have that plugin.
  pack.extensions = { ...pack.extensions, plugins: DRAFT.extensions.plugins, agentAccess: DRAFT.extensions.agentAccess, forms: DRAFT.extensions.forms, skills: DRAFT.skills };
  // The staff playbooks are the draft's skills with the draft's access rows; most tests leave them out so the advisor's prompt stays as it was.
  if (withSkills) pack.extensions = { ...pack.extensions, skills: DRAFT.skills, skillAccess: DRAFT.extensions.skillAccess };
  const declared = new Set(pack.capabilities.toolDefinitions.map((tool: any) => tool.toolId));
  for (const name of new Set(pack.agents.flatMap((agent: any) => agent.allowedTools)) as Set<string>) if (!declared.has(name)) {
    pack.capabilities.toolDefinitions.push({ toolId: name, version: '1.0.0', displayName: name, description: 'Isolated platform-tool declaration; connector actions still use their own published read/write contracts and policy.', inputSchema: {}, outputSchema: {}, sideEffect: 'read', risk: 'low', timeoutPolicy: { timeoutMs: 10000, retryAttempts: 0 }, idempotencyPolicy: { required: false, ttlSeconds: 86400 }, approvalPolicy: { requiresApproval: false, ttlMinutes: 60 }, dataClassification: 'internal' });
    pack.capabilities.toolBindings.push({ toolId: name, tenantId: TENANT, environmentId: ENVIRONMENT, bindingVersion: '1.0.0', enabled: true, executor: { type: 'native_capability', nativeHandler: name }, policy: { requiredRole: 'operator', requiresConfirmation: false, idempotencyRequired: false, timeoutMs: 10000, retryAttempts: 0 } });
  }
  pack.capabilities = compileAgentCommerceCapabilities(pack.capabilities, pack.agents, { tenantId: TENANT, environmentId: ENVIRONMENT });
  return pack;
};
const release = (withSkills = false): BusinessPackRelease => {
  const pack = publishedPacks.get(withSkills);
  if (!pack) throw new Error('The isolated fixture release must be published and verified first.');
  return pack;
};

async function turn(steps: Step[], who: { role?: string; groups?: string[]; agentId?: string; message?: string; workspace?: any; customerEvent?: any; skills?: boolean } = {}) {
  const model = new ModelGateway();
  const requests: AgentExecutionRequest[] = [];
  const toolResults: any[] = [];
  let round = 0;
  model.mockAgentExecutor = async (req, onDelta) => {
    requests.push(JSON.parse(JSON.stringify(req)));
    for (const message of req.messages) if (message.role === 'tool' && !toolResults.some((r) => r.id === message.tool_call_id)) toolResults.push({ id: message.tool_call_id, name: message.name, body: JSON.parse(String(message.content)) });
    const out = steps[Math.min(round, steps.length - 1)](req, round++);
    if (out.content) onDelta?.(out.content);
    return { content: out.content ?? '', toolCalls: out.toolCalls ?? [] };
  };
  const events: any[] = [];
  const outcome = await new AgentTurnLoop().execute({
    command: {
      tenantId: TENANT, environmentId: ENVIRONMENT, workspaceId: 'ws-real', sessionId: 'sess-real', correlationId: `corr-real-${Math.random().toString(16).slice(2, 8)}`,
      message: who.message ?? 'Hello', principalId: who.role ? 'person-1' : undefined, principalRole: who.role, principalGroups: who.groups, agentId: who.agentId ?? 'placemakers_product_advisor',
      ...(who.customerEvent ? { customerEvent: who.customerEvent } : {}),
    } as any,
    release: release(who.skills === true),
    workspace: who.workspace ?? workspace(TENANT, ENVIRONMENT),
    modelGateway: model,
    catalogSearchHandler: { execute: async () => ({ products: [] }) } as any,
    capabilityGateway: gateway,
    approvalService: approvals as any,
    sink: (event, data) => events.push({ event, data }),
  });
  return { outcome, requests, toolResults, events, reply: outcome.turnResult.assistantMessage };
}

const call = (id: string, name: string, args: Record<string, any>) => ({ id, name, arguments: args });
const tools = (req: AgentExecutionRequest) => (req.tools ?? []).map((t) => t.name);
const people = {
  admin: { role: 'admin', groups: ['administrators'] },
  sales: { role: 'operator', groups: ['sales'] },
  marketing: { role: 'operator', groups: ['marketing'] },
  insights: { role: 'operator', groups: ['insights'] },
};
const menu = async (who: { role?: string; groups?: string[] }) => {
  const { toolResults } = await turn([() => ({ toolCalls: [call('l', 'list_connectors', {})] }), () => ({ content: 'ok' })], who);
  return toolResults[0].body.connectors as Array<{ connector: string; sample?: boolean }>;
};
const vendorWrites = () => shop.seen.filter((request) => request.method === 'POST' && request.path.includes('/carts/')).length;

describe('The real connectors, end to end with a scripted model and pretend vendors', () => {
  test('each person is offered the systems their team may use: the real ones carry no sample label, the parked ones are never offered', async () => {
    const names = async (who: any) => (await menu(who)).map((entry) => entry.connector).sort();
    assert.deepEqual(await names(people.sales), ['ace-erp', 'commercetools', 'marketing-cloud', 'salesforce', 'zendesk']);
    assert.deepEqual(await names(people.marketing), ['commercetools', 'google-analytics', 'marketing-cloud', 'power-bi', 'salesforce']);
    assert.deepEqual(await names(people.insights), ['google-analytics', 'power-bi']);
    assert.deepEqual(await names(people.admin), ['ace-erp', 'commercetools', 'google-analytics', 'marketing-cloud', 'power-bi', 'salesforce', 'zendesk']);
    const sales = await menu(people.sales);
    assert.ok(!sales.find((entry) => entry.connector === 'commercetools')!.sample);
    assert.equal(sales.find((entry) => entry.connector === 'marketing-cloud')!.sample, true, 'the marketing fixture cannot be presented as a real source');
    assert.equal(sales.find((entry) => entry.connector === 'ace-erp')!.sample, true, 'the ERP fixture stays truthfully labelled');
    for (const parked of ['sap-commerce', 'mulesoft', 'salsify', 'bloomreach', 'uxcam', 'location']) assert.ok(!(await names(people.admin)).includes(parked), parked);
  });

  test('on the default assistant a member of staff can use their connectors: it names the three connector tools, and a shopper is offered none of them', async () => {
    const staff = await turn([() => ({ content: 'Hi.' })], people.sales);
    assert.deepEqual(tools(staff.requests[0]).filter((name) => /connector/.test(name)).sort(), ['call_connector_tool', 'get_connector_tools', 'list_connectors']);
    assert.match(staff.requests[0].systemPrompt ?? '', /# Connectors you can use/);
    const shopper = await turn([() => ({ content: 'Hi.' })]);
    assert.ok(!tools(shopper.requests[0]).some((name) => /connector/.test(name)), 'no connector tool for a shopper');
    assert.ok(!(shopper.requests[0].systemPrompt ?? '').includes('Connectors you can use'));
  });

  test('a read goes from the chat through the pack\'s rules and the MCP client to the real server and on to the vendor, and the answer comes back real-shaped', async () => {
    const { toolResults, outcome } = await turn([
      () => ({ toolCalls: [call('c1', 'get_connector_tools', { connector: 'commercetools', query: 'product' })] }),
      () => ({ toolCalls: [call('c2', 'call_connector_tool', { connector: 'commercetools', tool: 'find_product', arguments: { query: 'cordless drill', limit: 1 }, tenantId: 'someone-else' })] }),
      () => ({ content: 'Found it.' }),
    ], people.sales);
    const [loaded, found] = toolResults.map((r) => r.body);
    assert.ok(loaded.tools.map((tool: any) => tool.name).includes('find_product'));
    assert.equal(found.ok, true);
    assert.ok(!found.sample, 'a real system is not marked as sample');
    assert.equal(found.notice, undefined, 'no sample-data notice on a real system');
    assert.equal(found.result.records[0].sku, '5009059');
    assert.equal(found.result.records[0].name, 'Cordless combo kit');
    assert.equal(found.result.records[0].price, 609.01);
    const search = shop.seen.find((request) => request.path.endsWith('/products/search'))!;
    assert.equal(search.body.query.fullText.value, 'cordless drill');
    assert.equal(search.headers.authorization, 'Bearer ct-token', 'the vendor was asked with the connector\'s own sign-in, not anything from the chat');
    assert.ok(outcome.toolsCalled.every((tool) => tool.ok));
  });

  test('a write asks first on a card: nothing reaches the vendor until the person taps Allow, then the vendor really gets the one call', async () => {
    const shared = workspace(TENANT, ENVIRONMENT);
    const before = vendorWrites();
    const args = { cartId: CART, sku: '5009060', quantity: 2 };
    const asked = await turn([() => ({ toolCalls: [call('w1', 'call_connector_tool', { connector: 'commercetools', tool: 'add_to_cart', arguments: args })] }), () => ({ content: 'Please allow that.' })], { ...people.sales, workspace: shared });
    const held = asked.toolResults[0].body;
    assert.equal(held.status, 'needs_confirmation');
    assert.equal(vendorWrites(), before, 'nothing was sent to the vendor');
    assert.ok(asked.outcome.turnResult.uiInstructions?.some((card) => card.component === 'confirm'), 'the person sees the Yes/No card');
    await turn([() => ({ content: 'Added.' })], { ...people.sales, workspace: shared, message: '', customerEvent: { type: 'confirmTool', payload: { confirmationId: held.confirmationId, decision: 'allow' } } });
    assert.equal(vendorWrites(), before + 1, 'the kept call ran, once');
    const write = shop.seen.filter((request) => request.method === 'POST' && request.path.includes('/carts/')).pop()!;
    assert.deepEqual(write.body.actions, [{ action: 'addLineItem', sku: '5009060', quantity: 2 }]);
    await turn([() => ({ content: 'Already handled.' })], { ...people.sales, workspace: shared, message: '', customerEvent: { type: 'confirmTool', payload: { confirmationId: held.confirmationId, decision: 'allow' } } });
    assert.equal(vendorWrites(), before + 1, 'replaying the spent review cannot repeat a source mutation');
  });

  test('a tool the person\'s team may not use is blocked before anything is sent: not listed, not callable, and the vendor never hears of it', async () => {
    const before = { analytics: analytics.seen.length, crm: crm.seen.length, shop: shop.seen.length };
    const { toolResults } = await turn([
      () => ({ toolCalls: [call('c1', 'get_connector_tools', { connector: 'salesforce' }), call('c2', 'call_connector_tool', { connector: 'salesforce', tool: 'pipeline_summary', arguments: {} }), call('c3', 'call_connector_tool', { connector: 'google-analytics', tool: 'daily_traffic', arguments: {} })] }),
      () => ({ content: 'ok' }),
    ], people.sales);
    const [loaded, createCase, traffic] = toolResults.map((r) => r.body);
    assert.ok(!loaded.tools.map((tool: any) => tool.name).includes('pipeline_summary'), 'sales do not even see pipeline_summary (only the sales managers and leadership do)');
    assert.ok(loaded.tools.map((tool: any) => tool.name).includes('create_case'), 'sales may raise a case, so they see create_case (it asks first)');
    assert.equal(createCase.status, 'blocked');
    assert.equal(traffic.ok, false, 'a system the team cannot use at all is not available');
    assert.equal(crm.seen.length + analytics.seen.length, before.crm + before.analytics, 'neither vendor was contacted');
    assert.equal(shop.seen.length, before.shop);
  });

  test('the marketing team reads web traffic through the real server, and cannot read carts or orders', async () => {
    const { toolResults } = await turn([
      () => ({ toolCalls: [call('c1', 'call_connector_tool', { connector: 'google-analytics', tool: 'daily_traffic', arguments: { limit: 1 } }), call('c2', 'call_connector_tool', { connector: 'commercetools', tool: 'get_cart', arguments: { cartId: CART } })] }),
      () => ({ content: 'ok' }),
    ], people.marketing);
    const [traffic, blocked] = toolResults.map((r) => r.body);
    assert.equal(traffic.ok, true);
    assert.deepEqual(traffic.result.records[0], { date: '2026-10-24', sessions: 310, visitors: 250, conversions: 12 });
    assert.equal(blocked.status, 'blocked');
  });

  test('a vendor outage reaches the model as a plain message it can explain, and does not break the turn', async () => {
    shopBroken = true;
    try {
      const { toolResults, outcome } = await turn([() => ({ toolCalls: [call('c1', 'call_connector_tool', { connector: 'commercetools', tool: 'find_product', arguments: { query: 'x' } })] }), () => ({ content: 'The shop system is not answering right now.' })], people.sales);
      assert.equal(toolResults[0].body.ok, false);
      assert.match(JSON.stringify(toolResults[0].body), /commercetools is not answering properly right now/);
      assert.equal(outcome.turnResult.assistantMessage, 'The shop system is not answering right now.');
    } finally { shopBroken = false; }
  });

  test('neither the connector server\'s key nor a vendor\'s secret reaches the model, the chat stream, the tool results or the audit', async () => {
    const all = await turn([
      () => ({ toolCalls: [call('c1', 'call_connector_tool', { connector: 'commercetools', tool: 'find_product', arguments: { query: 'drill' } }), call('c2', 'get_connector_tools', { connector: 'salesforce' })] }),
      () => ({ content: 'Done.' }),
    ], people.admin);
    for (const [label, value] of [['model requests', all.requests], ['stream', all.events], ['audit', audit], ['tool results', all.toolResults]] as const) {
      assert.ok(!JSON.stringify(value).includes(KEY), `${label} hold no connector key`);
      assert.ok(!JSON.stringify(value).includes(VENDOR_SECRET), `${label} hold no vendor secret`);
      assert.ok(!JSON.stringify(value).includes('ct-token') && !JSON.stringify(value).includes('sf-token'), `${label} hold no vendor token`);
    }
  });

  test('a model that ends a later round by promising its next step ("Now, I will look for their open cases.") is asked once to take it, and the turn goes on', async () => {
    const run = await turn([
      () => ({ toolCalls: [call('c1', 'call_connector_tool', { connector: 'salesforce', tool: 'find_account', arguments: { query: 'Aldridge' } })] }),
      () => ({ content: 'I found the Aldridge & Yardley account. Now, I will look for their open cases.' }),
      () => ({ toolCalls: [call('c2', 'call_connector_tool', { connector: 'salesforce', tool: 'list_cases', arguments: { status: 'open' } })] }),
      () => ({ content: 'They have no open cases.' }),
    ], people.sales);
    assert.equal(run.requests.length, 4, 'the model was asked a fourth time, after the nudge');
    assert.match(String(run.requests[2].messages.at(-1)?.content), /You said you would take another step/);
    assert.deepEqual(run.toolResults.map((result) => result.id), ['c1', 'c2'], 'the second step was taken');
    assert.match(run.reply, /no open cases/);
  });

  test('the nudge is given once: a model that promises again and stops is let go, and a model that has finished is never nudged', async () => {
    const stuck = await turn([
      () => ({ toolCalls: [call('c1', 'call_connector_tool', { connector: 'salesforce', tool: 'find_account', arguments: { query: 'Aldridge' } })] }),
      () => ({ content: 'Now, I will look for their open cases.' }),
      () => ({ content: 'Next, I will check the cases.' }),
    ], people.sales);
    assert.equal(stuck.requests.length, 3, 'one nudge and no more');
    const done = await turn([
      () => ({ toolCalls: [call('c1', 'call_connector_tool', { connector: 'salesforce', tool: 'find_account', arguments: { query: 'Aldridge' } })] }),
      () => ({ content: 'I found one account. Let me know if you would like its cases.' }),
    ], people.sales);
    assert.equal(done.requests.length, 2, 'a finished answer ends the turn');
    const handsOff = await turn([
      () => ({ toolCalls: [call('c1', 'call_connector_tool', { connector: 'salesforce', tool: 'find_account', arguments: { query: 'Aldridge' } })] }),
      () => ({ content: 'I will check with the branch and get back to you.' }),
    ], people.sales);
    assert.equal(handsOff.requests.length, 2, 'a promise that a person will follow up is an answer');
  });
});

const PLAYBOOK_IDS = ['account-360', 'branch-stock-check', 'case-queue-review', 'escalated-account-brief', 'order-enquiry', 'overdue-and-invoice-query', 'special-order-handover'];
const staff = {
  csr: { role: 'cs', groups: ['customer-service'], agentId: 'placemakers_customer_service', skills: true },
  branch: { role: 'rep', groups: ['branch'], agentId: 'placemakers_customer_service', skills: true },
  sales: { role: 'rep', groups: ['sales'], agentId: 'placemakers_sales_quote', skills: true },
  marketing: { role: 'rep', groups: ['marketing'], agentId: 'placemakers_product_advisor', skills: true },
};

describe('The staff playbooks, end to end with a scripted model', () => {
  test('a colleague on the customer-service assistant sees every playbook listed on demand (name and description, not the instructions), and use_skill is offered', async () => {
    const { requests } = await turn([() => ({ content: 'Hi.' })], staff.csr);
    const prompt = requests[0].systemPrompt ?? '';
    assert.match(prompt, /# Skills you can open/);
    for (const id of PLAYBOOK_IDS) assert.match(prompt, new RegExp(`- ${id}: `), `${id} is listed`);
    assert.ok(!prompt.includes('Build the picture from three places'), 'the instructions themselves are not in the prompt until the skill is opened');
    assert.ok(tools(requests[0]).includes('use_skill'));
  });

  test('opening a playbook returns its instructions, and they name tools the colleague has', async () => {
    const { toolResults } = await turn([() => ({ toolCalls: [call('s1', 'use_skill', { skillId: 'account-360' })] }), () => ({ content: 'ok' })], staff.branch);
    assert.equal(toolResults[0].body.ok, true);
    assert.match(toolResults[0].body.instructions, /salesforce\.find_account/);
    assert.match(toolResults[0].body.instructions, /commercetools\.order_history/);
  });

  test('a playbook is only open to the teams it was written for: a sales rep opens the hand-over but not the support-queue review', async () => {
    const opened = await turn([() => ({ toolCalls: [call('s1', 'use_skill', { skillId: 'special-order-handover' })] }), () => ({ content: 'ok' })], staff.sales);
    assert.equal(opened.toolResults[0].body.ok, true);
    const refused = await turn([() => ({ toolCalls: [call('s2', 'use_skill', { skillId: 'case-queue-review' })] }), () => ({ content: 'ok' })], staff.sales);
    assert.equal(refused.toolResults[0].body.ok, false);
    assert.match(refused.toolResults[0].body.error, /No skill "case-queue-review"/);
  });

  test('the product advisor carries no playbook, so a marketing colleague on it has none', async () => {
    const { requests } = await turn([() => ({ content: 'Hi.' })], staff.marketing);
    for (const id of PLAYBOOK_IDS) assert.ok(!(requests[0].systemPrompt ?? '').includes(`- ${id}: `), id);
  });

  test('a shopper on the same customer-service assistant has no playbook and is not offered use_skill; asking for one anyway is refused', async () => {
    const asShopper = { agentId: 'placemakers_customer_service', skills: true };
    const { requests } = await turn([() => ({ content: 'Hi.' })], asShopper);
    const prompt = requests[0].systemPrompt ?? '';
    for (const id of PLAYBOOK_IDS) assert.ok(!prompt.includes(id), `${id} is not in a shopper's prompt`);
    assert.ok(!tools(requests[0]).includes('use_skill'));
    const forced = await turn([() => ({ toolCalls: [call('s3', 'use_skill', { skillId: 'overdue-and-invoice-query' })] }), () => ({ content: 'ok' })], asShopper);
    const body = forced.toolResults[0]?.body;
    assert.ok(!body || body.ok === false, 'the instructions are never handed to a shopper');
  });
});
