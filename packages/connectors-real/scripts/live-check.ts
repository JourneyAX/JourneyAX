/** Read-only source checks for the configured vendor accounts.
 * Use the connector credentials for the intended environment. Set an explicit
 * CHECK_COMMERCETOOLS_ACCOUNT_ID, CHECK_COMMERCETOOLS_CART_ID or
 * CHECK_COMMERCETOOLS_ORDER_ID to probe a specific owned record.
 */
import { createRealConnectors } from '../src/index';
import { RealConnectorServer } from '../src/server';
import type { Rec } from '../src/types';

const args = process.argv.slice(2);
const only = args.find((arg) => !arg.startsWith('--'));

const server = new RealConnectorServer({ connectors: createRealConnectors(process.env), warn: () => {} });
let failures = 0;
let skipped = 0;

async function call(connector: string, tool: string, input: Rec = {}): Promise<{ ok: boolean; payload: Rec }> {
  const answer: any = await server.handle(connector, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: input } });
  if (answer.error) return { ok: false, payload: { error: { code: 'protocol', message: answer.error.message } } };
  const payload = JSON.parse(answer.result.content[0].text) as Rec;
  return { ok: !answer.result.isError, payload };
}

async function check(connector: string, tool: string, input: Rec, describe: (payload: Rec) => string): Promise<Rec | undefined> {
  const { ok, payload } = await call(connector, tool, input);
  if (ok) { console.log(`    ok       ${tool}: ${describe(payload)}`); return payload; }
  failures++;
  console.log(`    FAILED   ${tool}: ${payload.error?.code} - ${payload.error?.message}`);
  return undefined;
}

function skip(tool: string, why: string) {
  skipped++;
  console.log(`    skipped  ${tool}: ${why}`);
}

const counts = (payload: Rec) => `${payload.returned ?? 0} of ${payload.total ?? '?'} returned`;

async function commercetools() {
  const list = await check('commercetools', 'find_product', { limit: 3 }, counts);
  const sku = list?.records?.[0]?.sku;
  if (sku) await check('commercetools', 'get_product', { sku }, (p) => `${p.record.name} (${p.record.price ?? 'no price'} ${p.record.currency ?? ''})`);
  else skip('get_product', 'no product to look at (is the catalogue loaded?)');
  if (sku) await check('commercetools', 'stock_by_branch', { sku, limit: 3 }, (p) => `${p.branchesHolding} branch(es) hold it, ${p.totalOnHand} on hand`);
  else skip('stock_by_branch', 'no product to look at');
  const units = await check('commercetools', 'find_account', { limit: 3 }, counts);
  const unitKey = units?.records?.[0]?.unitKey;
  if (unitKey) await check('commercetools', 'get_account', { accountId: unitKey }, (p) => `${p.record.name}: ${p.record.people?.length ?? 0} people, ${p.record.orderCount ?? 0} order(s)`);
  else skip('get_account', 'no trade account to look at (are the business units loaded?)');
  const account = process.env.CHECK_COMMERCETOOLS_ACCOUNT_ID;
  account ? await check('commercetools', 'order_history', { accountId: account, limit: 3 }, counts) : skip('order_history', 'set CHECK_COMMERCETOOLS_ACCOUNT_ID');
  const cart = process.env.CHECK_COMMERCETOOLS_CART_ID;
  cart ? await check('commercetools', 'get_cart', { cartId: cart }, (p) => `${p.record.lineCount} line(s), total ${p.record.total ?? '?'}`) : skip('get_cart', 'set CHECK_COMMERCETOOLS_CART_ID');
  const order = process.env.CHECK_COMMERCETOOLS_ORDER_ID;
  order ? await check('commercetools', 'get_order', { orderId: order }, (p) => `order ${p.record.orderNumber ?? p.record.orderId}, ${p.record.state}`) : skip('get_order', 'set CHECK_COMMERCETOOLS_ORDER_ID');
}

async function salesforce() {
  const accounts = await check('salesforce', 'find_account', { limit: 3 }, counts);
  const accountId = accounts?.records?.[0]?.accountId;
  if (accountId) await check('salesforce', 'get_account', { accountId }, (p) => `${p.record.name}: ${p.record.cases?.length ?? 0} case(s), ${p.record.contacts?.length ?? 0} contact(s)`);
  else skip('get_account', 'no account to look at (is the org loaded?)');
  const cases = await check('salesforce', 'list_cases', { limit: 3 }, counts);
  const caseId = cases?.records?.[0]?.caseId;
  if (caseId) await check('salesforce', 'get_case', { caseId }, (p) => `case ${p.record.caseNumber}: ${p.record.subject}`);
  else skip('get_case', 'no case to look at');
}

async function googleAnalytics() {
  await check('google-analytics', 'daily_traffic', { limit: 3 }, (p) => `${p.returned} day(s), newest ${p.records?.[0]?.date ?? 'none'} (${p.records?.[0]?.sessions ?? 0} sessions)`);
  await check('google-analytics', 'traffic_by_page', { limit: 3 }, (p) => `${p.returned} page(s); the property has data for ${p.period.from} to ${p.period.to}`);
  await check('google-analytics', 'top_searches', { limit: 3 }, (p) => (p.returned ? `${p.returned} search term(s)` : 'none yet (the site has to report searches)'));
  await check('google-analytics', 'conversion_summary', {}, (p) => `${p.returned} channel(s)`);
}

async function powerBi() {
  const list = await check('power-bi', 'list_reports', {}, (p) => `${p.returned} report(s), ${p.records.filter((r: Rec) => r.hasFigures).length} with figures set up${p.note ? ` (${p.note})` : ''}`);
  const withFigures = (list?.records ?? []).filter((record: Rec) => record.hasFigures);
  if (!withFigures.length) skip('get_report_figures', 'no report has figures set up yet (see POWERBI_REPORTS_FILE in the setup guide)');
  for (const report of withFigures.slice(0, 3)) {
    await check('power-bi', 'get_report_figures', { reportId: report.reportId, limit: 3 }, (p) => `${report.name}: ${p.total} row(s)`);
    await check('power-bi', 'report_totals', { reportId: report.reportId }, (p) => `${report.name}: ${Object.keys(p.record).length} total(s)`);
  }
}

async function zendeskCheck() {
  const list = await check('zendesk', 'find_tickets', { limit: 3 }, counts);
  const first = list?.records?.[0]?.ticketId;
  if (first) await check('zendesk', 'get_ticket', { ticketId: first }, (p) => `ticket ${p.record.ticketId}: ${p.record.conversation?.length ?? 0} message(s), ${p.record.status}`);
  else skip('get_ticket', 'no ticket to look at (are the sample tickets loaded? Zendesk\'s search can take a few minutes to find new ones)');
}

const RUNNERS: Record<string, () => Promise<void>> = { commercetools, salesforce, 'google-analytics': googleAnalytics, 'power-bi': powerBi, zendesk: zendeskCheck };

async function main() {
  if (args.length > 1 || args.some(arg => arg.startsWith('--'))) throw new Error('This command accepts only an optional connector name and performs read-only checks.');
  if (only && !Object.hasOwn(RUNNERS, only)) throw new Error(`Unknown connector "${only}". Use one of: ${Object.keys(RUNNERS).join(', ')}.`);
  const health = (server.health().connectors as Array<{ id: string; connected: boolean; missing?: string[] }>);
  for (const id of only ? [only] : Object.keys(RUNNERS)) {
    const state = health.find((entry) => entry.id === id)!;
    console.log(`\n${id}`);
    if (!state.connected) { console.log(`    not set up: still needs ${state.missing!.join(', ')}`); skipped++; continue; }
    try { await RUNNERS[id](); } catch (error: any) { failures++; console.log(`    FAILED   ${error?.message ?? error}`); }
  }
  console.log(`\n${failures ? `${failures} check(s) FAILED` : 'Everything that was tried worked'}${skipped ? `; ${skipped} not tried` : ''}. Nothing was changed in any system.`);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => { console.error(error.message || error); process.exit(1); });
