import assert from 'node:assert/strict';
import { zendesk } from '../src/connectors/zendesk';
import { RealConnectorServer } from '../src/server';
import { hashScopeArguments } from '@journeyax/jax-iq';
import { callTool, leaks, listTools, mockVendor, realDeps, serverFor, suite, type Seen } from './helpers';

const t = suite('connectors-real: Zendesk (the ticket desk)');
const deps = realDeps();
const TOKEN = 'zd-api-token-very-private-4471';
const EMAIL = 'agent@example.test';
const BASIC = `Basic ${Buffer.from(`${EMAIL}/token:${TOKEN}`).toString('base64')}`;
const CLIENT_ID = 'journeyax_connector';
const CLIENT_SECRET = 'zd-oauth-secret-very-private-9981';

type Rec = Record<string, any>;
const envFor = (url: string, extra: Rec = {}) => ({ ZENDESK_SUBDOMAIN: 'placemakers-demo', ZENDESK_EMAIL: EMAIL, ZENDESK_API_TOKEN: TOKEN, ZENDESK_API_URL: url, ...extra });
const oauthEnvFor = (url: string, extra: Rec = {}) => ({ ZENDESK_SUBDOMAIN: 'placemakers-demo', ZENDESK_CLIENT_ID: CLIENT_ID, ZENDESK_CLIENT_SECRET: CLIENT_SECRET, ZENDESK_API_URL: url, ...extra });

/** A pretend Zendesk: it remembers the people and tickets it is given, answers the requests the connector and loader make, and checks the sign-in on every one. */
function desk(options: { canned?: (request: Seen) => any; expireTokens?: boolean } = {}) {
  const issued: string[] = [];
  const users = new Map<string, Rec>();
  const tickets: Rec[] = [];
  let ids = 1000;
  const rejected: string[] = [];
  const answer = (request: Seen) => {
    if (request.path === '/oauth/tokens') {
      const body = request.body ?? {};
      if (body.grant_type !== 'client_credentials' || body.client_id !== CLIENT_ID || body.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: `Client authentication failed ${body.client_secret}` } };
      issued.push(`oauth-token-${issued.length + 1}`);
      return { status: 201, json: { access_token: issued.at(-1), token_type: 'bearer', scope: body.scope, expires_in: 1800 } };
    }
    const signedIn = request.headers.authorization === BASIC || (Boolean(request.headers.authorization) && request.headers.authorization === `Bearer ${issued.at(-1)}` && !options.expireTokens);
    if (!signedIn) { rejected.push(request.path); return { status: 401, json: { error: 'invalid_token', description: 'The access token provided is invalid' } }; }
    const path = request.path.replace('/api/v2', '');
    if (options.canned) { const custom = options.canned(request); if (custom) return custom; }
    if (path === '/users/me.json') return { json: { user: { id: 1, name: 'Agent', role: 'admin' } } };
    if (path === '/users/create_or_update.json') {
      const body = request.body.user;
      const existing = users.get(body.email) ?? { id: ++ids, ...body };
      users.set(body.email, existing);
      return { status: 201, json: { user: existing } };
    }
    if (path === '/tickets.json' && request.method === 'GET') return { json: { tickets: tickets.filter((ticket) => ticket.external_id === request.query.get('external_id')) } };
    if (path === '/imports/tickets.json' && request.method === 'POST') {
      const ticket = { id: ++ids, ...request.body.ticket };
      tickets.push(ticket);
      return { status: 201, json: { ticket: { id: ticket.id, status: ticket.status } } };
    }
    return undefined;
  };
  return { answer, users, tickets, rejected, issued };
}

async function setup(answer: (request: Seen) => any, extra: Rec = {}, approvedWrites = false) {
  const vendor = await mockVendor(answer);
  const connector = zendesk(envFor(vendor.url, extra), deps);
  const server = approvedWrites ? new RealConnectorServer({ connectors: [connector], tenants: ['fixture'], environmentId: 'test', connectionRef: 'fixture-connection', commandScopeSecret: 'offline-adapter-command-scope-'.repeat(2), warn: () => {} }) : serverFor(connector);
  let callNumber = 0;
  return { vendor, server, call: (name: string, args: Rec = {}) => {
    // These adapter contract checks enter handle with an already verified fixture scope.
    // Signed HTTP authority/replay is checked independently in the source-boundary suites.
    const scope: any = approvedWrites && connector.tools.find(tool => tool.name === name)?.readOnly === false ? {
      v: 2, operation: 'command', actionId: `fixture-${++callNumber}`, tenantId: 'fixture', environmentId: 'test', queryId: 'fixture', correlationId: 'fixture',
      principal: { id: 'fixture-staff', audience: 'staff', groups: ['customer-service'] }, connectorId: 'zendesk', connectionRef: 'fixture-connection', tool: name,
      toolState: 'allow', toolStateVia: 'tool', capRuleIds: [], argsHash: hashScopeArguments(args), fields: [], release: { version: 'fixture', checksum: 'fixture' }, iat: 1, exp: 2, jti: `fixture-${callNumber}`,
    } : undefined;
    return callTool(server, 'zendesk', name, args, scope);
  } };
}

async function main() {
  await t.test('list_recent_tickets reads the current ticket list, newest change first, and returns only what changed after `since`', async () => {
    const seen: string[] = [];
    const { vendor, call } = await setup((request) => {
      if (request.path === '/api/v2/tickets.json') {
        seen.push(`${request.query.get('sort')} ${request.query.get('page[size]')}`);
        return { json: { tickets: [
          { id: 4322, subject: 'Where is my pergola order?', status: 'new', requester_id: 7, created_at: '2026-10-26T09:44:00Z', updated_at: '2026-10-26T09:44:00Z', description: 'I ordered the posts last week.\n\nWhere are they?', via: { channel: 'web' }, tags: [] },
          { id: 4300, subject: 'Older', status: 'open', requester_id: 7, created_at: '2026-10-25T08:00:00Z', updated_at: '2026-10-25T08:00:00Z', description: 'Old one.' },
        ] } };
      }
      if (request.path === '/api/v2/users/show_many.json') return { json: { users: [{ id: 7, name: 'Sam Shopper', email: 'sam@example.test' }] } };
      return undefined;
    });
    try {
      const all: any = await call('list_recent_tickets', {});
      assert.equal(all.payload.returned, 2);
      assert.equal(all.payload.records[0].ticketId, 4322);
      assert.equal(all.payload.records[0].requester.email, 'sam@example.test');
      assert.equal(all.payload.records[0].description, 'I ordered the posts last week. Where are they?', 'the first message, tidied');
      assert.equal(all.payload.records[0].via, 'web');
      assert.equal(seen[0], '-updated_at 25', 'it asks for the current cursor-paginated list, not search');
      const recent: any = await call('list_recent_tickets', { since: '2026-10-26T00:00:00Z', limit: 5 });
      assert.deepEqual(recent.payload.records.map((r: any) => r.ticketId), [4322], 'only the ticket changed after since');
      assert.equal(seen[1], '-updated_at 5');
      const bad: any = await call('list_recent_tickets', { since: 'yesterday-ish' });
      assert.equal(bad.payload.error.code, 'invalid_arguments');
    } finally { await vendor.close(); }
  });

  await t.test('backlog paging preserves the source cursor, oldest-first order and structured record references', async () => {
    const { vendor, call } = await setup((request) => {
      if (request.path === '/api/v2/tickets.json') {
        assert.equal(request.query.get('sort'), 'updated_at');
        const after = request.query.get('page[after]');
        return { json: { tickets: [{ id: after ? 200 : 100, subject: 'Backlog item', external_id: 'source-reference', custom_fields: [{ id: 99, value: 'ORDER-REFERENCE' }], tags: Array.from({ length: 12 }, (_, i) => `tag-${i}`) }], meta: { has_more: !after, after_cursor: after ? null : 'next-page-token' } } };
      }
      return undefined;
    });
    try {
      const first: any = await call('list_recent_tickets', { order: 'oldest_first' });
      assert.equal(first.payload.more, true); assert.equal(first.payload.nextCursor, 'next-page-token');
      assert.equal(first.payload.records[0].externalId, 'source-reference');
      assert.deepEqual(first.payload.records[0].customFields, [{ id: 99, value: 'ORDER-REFERENCE' }]);
      assert.equal(first.payload.records[0].tags.length, 12);
      const second: any = await call('list_recent_tickets', { order: 'oldest_first', afterCursor: first.payload.nextCursor });
      assert.equal(second.payload.more, false); assert.equal(second.payload.records[0].ticketId, 200);
    } finally { await vendor.close(); }
  });

  await t.test('customer history checks ownership, hides internal tickets and fields, and preserves the cursor', async () => {
    let foreign = false;
    const { vendor, call } = await setup(request => {
      if (request.path.endsWith('/users/search.json')) return { json: { users: [{ id: 7, email: 'owner@example.test' }], next_page: null } };
      if (request.path.endsWith('/users/7/tickets/requested.json')) return { json: { tickets: [{ id: 12, requester_id: foreign ? 8 : 7, is_public: true, subject: 'Owned', status: 'open', description: 'private text', tags: ['internal'] }, { id: 13, requester_id: 7, is_public: false, subject: 'Private' }], meta: { has_more: true, after_cursor: 'next' } } };
      if (request.path.endsWith('/tickets/12.json')) return { json: { ticket: { id: 12, requester_id: 8, is_public: true, subject: 'Other' } } };
    });
    try {
      const result: any = await call('list_my_tickets', { requesterEmail: 'owner@example.test' });
      assert.deepEqual(result.payload.records, [{ ticketId: 12, subject: 'Owned', status: 'open' }]);
      assert.equal(result.payload.nextCursor, 'next');
      assert.deepEqual((await call('list_my_tickets', { requesterEmail: 'owner@example.test', ticketId: 12 }) as any).payload.records, []);
      foreign = true;
      assert.equal((await call('list_my_tickets', { requesterEmail: 'owner@example.test', afterCursor: 'next' }) as any).payload.error.code, 'identity_conflict');
    } finally { await vendor.close(); }
  });

  await t.test('without its settings it is served but offers no tools and says it is not connected', async () => {
    const server = serverFor(zendesk({}, deps));
    assert.deepEqual(await listTools(server, 'zendesk'), []);
    const result: any = await callTool(server, 'zendesk', 'find_tickets', {});
    assert.equal(result.payload.error.code, 'not_connected');
    assert.deepEqual(server.health().connectors[0].missing, ['ZENDESK_SUBDOMAIN', 'ZENDESK_CLIENT_ID', 'ZENDESK_CLIENT_SECRET']);
    assert.deepEqual(zendesk({ ZENDESK_SUBDOMAIN: 'x', ZENDESK_EMAIL: EMAIL, ZENDESK_API_TOKEN: TOKEN }, deps).missing(), [], 'the older e-mail and token pair still counts as connected');
    assert.deepEqual(zendesk({ ZENDESK_SUBDOMAIN: 'x', ZENDESK_CLIENT_ID: CLIENT_ID }, deps).missing(), ['ZENDESK_CLIENT_SECRET']);
  });

  await t.test('it declares read tools and the supported explicit ticket commands', async () => {
    const { server, vendor } = await setup(() => undefined);
    const tools = await listTools(server, 'zendesk');
    assert.deepEqual(tools.map((tool) => tool.name), ['find_tickets', 'count_tickets', 'list_recent_tickets', 'list_my_tickets', 'get_ticket', 'get_customer_ticket', 'create_ticket', 'reply_to_ticket', 'update_ticket', 'add_ticket_note']);
    assert.deepEqual(tools.filter((tool) => tool.annotations.readOnlyHint === false).map((tool) => tool.name), ['create_ticket', 'reply_to_ticket', 'update_ticket', 'add_ticket_note']);
    await vendor.close();
  });

  await t.test('with the older e-mail and API token every call carries them as a Basic credential, there is no sign-in call, and a subdomain that is not a plain name is refused before anything is sent', async () => {
    const { vendor, call } = await setup(() => ({ json: { results: [], count: 0 } }));
    await call('find_tickets', {});
    await call('find_tickets', { status: 'open' });
    assert.equal(vendor.seen.length, 2, 'two calls, no sign-in in between');
    assert.ok(vendor.seen.every((request) => request.headers.authorization === BASIC));
    await vendor.close();
    const server = serverFor(zendesk({ ZENDESK_SUBDOMAIN: 'evil.example/@x', ZENDESK_EMAIL: EMAIL, ZENDESK_API_TOKEN: TOKEN }, deps));
    const refused: any = await callTool(server, 'zendesk', 'find_tickets', {});
    assert.equal(refused.payload.error.code, 'not_connected');
    assert.match(refused.payload.error.message, /only the name before \.zendesk\.com/);
  });

  await t.test('with an OAuth client it asks Zendesk once for an access token (client credentials, read and write), sends it as a Bearer credential, and reuses it', async () => {
    const zd = desk({ canned: (request) => (request.path.endsWith('/search.json') ? { json: { results: [], count: 0 } } : undefined) });
    const vendor = await mockVendor(zd.answer);
    const server = serverFor(zendesk(oauthEnvFor(vendor.url), deps));
    await callTool(server, 'zendesk', 'find_tickets', {});
    await callTool(server, 'zendesk', 'find_tickets', { status: 'open' });
    const asked = vendor.seen.filter((request) => request.path === '/oauth/tokens');
    assert.equal(asked.length, 1, 'one request for a token');
    assert.equal(asked[0].method, 'POST');
    assert.deepEqual(asked[0].body, { grant_type: 'client_credentials', client_id: CLIENT_ID, client_secret: CLIENT_SECRET, scope: 'read write' });
    const calls = vendor.seen.filter((request) => request.path !== '/oauth/tokens');
    assert.equal(calls.length, 2);
    assert.ok(calls.every((request) => request.headers.authorization === 'Bearer oauth-token-1'));
    assert.equal(zd.rejected.length, 0);
    await vendor.close();
  });

  await t.test('an access token Zendesk stops accepting is replaced once and the call repeated; a refused client is reported as a sign-in problem with no secret in it', async () => {
    let calls = 0;
    const zd = desk({ canned: (request) => {
      if (!request.path.endsWith('/search.json')) return undefined;
      calls++;
      return request.headers.authorization === 'Bearer oauth-token-1' ? { status: 401, json: { error: 'invalid_token', description: 'The access token provided is invalid' } } : { json: { results: [], count: 0 } };
    } });
    const vendor = await mockVendor((request) => {
      // The first token is refused by the search (as if it had run out); the second is accepted.
      if (request.path.endsWith('/search.json') && request.headers.authorization === 'Bearer oauth-token-2') return { json: { results: [], count: 0 } };
      if (request.path.endsWith('/search.json') && request.headers.authorization === 'Bearer oauth-token-1') return { status: 401, json: { error: 'invalid_token' } };
      return zd.answer(request);
    });
    const server = serverFor(zendesk(oauthEnvFor(vendor.url), deps));
    const renewed: any = await callTool(server, 'zendesk', 'find_tickets', {});
    assert.equal(renewed.payload.ok, true);
    assert.equal(vendor.seen.filter((request) => request.path === '/oauth/tokens').length, 2, 'a second token was asked for');
    await vendor.close();
    const wrong = await mockVendor(desk().answer);
    const refused: any = await callTool(serverFor(zendesk(oauthEnvFor(wrong.url, { ZENDESK_CLIENT_SECRET: 'not-the-secret-0000000000000000' }), deps)), 'zendesk', 'find_tickets', {});
    assert.equal(refused.payload.error.code, 'not_authorised');
    assert.match(refused.payload.error.message, /did not accept our sign-in/);
    assert.ok(!leaks(refused, CLIENT_SECRET) && !leaks(refused, 'not-the-secret-0000000000000000'), 'neither secret is in the message');
    await wrong.close();
    assert.ok(calls >= 0);
  });

  await t.test('find_tickets builds a safe search: words with operators taken out, status groups, priority, requester and tag, newest first, and shapes who asked', async () => {
    const { vendor, call } = await setup((request) => {
      if (request.path.endsWith('/search.json')) return { json: { count: 7, next_page: 'next', results: [{ result_type: 'ticket', id: 51, subject: 'Where is order OPP-0001?', status: 'open', priority: 'high', type: 'question', requester_id: 9, assignee_id: 1, created_at: '2026-10-20T09:00:00Z', updated_at: '2026-10-21T09:00:00Z', tags: ['placemakers', 'acc-0001'], description: 'We ordered   1 x Pool Gate\nand it has not arrived.' }] } };
      if (request.path.endsWith('/users/show_many.json')) return { json: { users: [{ id: 9, name: 'Tessa Thornbury', email: 'tessa@example.test' }, { id: 1, name: 'Agent' }] } };
      return undefined;
    });
    const { payload } = (await call('find_tickets', { query: 'delivery status:solved "x" tags:evil', status: 'unsolved', priority: 'high', requesterEmail: 'tessa@example.test', tag: 'acc-0001', limit: 5 })) as any;
    const search = vendor.seen.find((request) => request.path.endsWith('/search.json'))!;
    assert.equal(search.query.get('query'), 'type:ticket delivery status solved x tags evil status<solved priority:high requester:tessa@example.test tags:acc-0001');
    assert.equal(search.query.get('sort_by'), 'created_at');
    assert.equal(search.query.get('sort_order'), 'desc');
    assert.equal(search.query.get('per_page'), '5');
    assert.equal(vendor.seen.find((request) => request.path.endsWith('/users/show_many.json'))!.query.get('ids'), '9');
    assert.equal(payload.total, 7);
    assert.equal(payload.more, true);
    assert.deepEqual(payload.records[0], { ticketId: 51, subject: 'Where is order OPP-0001?', status: 'open', priority: 'high', type: 'question', requester: { name: 'Tessa Thornbury', email: 'tessa@example.test' }, assignee: 'Agent', created: '2026-10-20T09:00:00Z', updated: '2026-10-21T09:00:00Z', tags: ['placemakers', 'acc-0001'], summary: 'We ordered 1 x Pool Gate and it has not arrived.' });
    const count = vendor.seen.length;
    const bad: any = await call('find_tickets', { requesterEmail: 'not an address' });
    assert.equal(bad.payload.error.code, 'invalid_arguments');
    const badTag: any = await call('find_tickets', { tag: 'a b" OR x' });
    assert.equal(badTag.payload.error.code, 'invalid_arguments');
    assert.equal(vendor.seen.length, count, 'nothing was sent for either');
    await vendor.close();
  });

  await t.test('get_ticket shows the conversation: who wrote each message, whether it was public or an internal note, and what it said; and says not found for an unknown ticket', async () => {
    const { vendor, call } = await setup((request) => {
      if (request.path.endsWith('/tickets/51.json')) return { json: { ticket: { id: 51, subject: 'Where is it?', status: 'pending', priority: 'normal', requester_id: 9, assignee_id: 1, created_at: '2026-10-20T09:00:00Z', tags: [] } } };
      if (request.path.endsWith('/tickets/51/comments.json')) return { json: { comments: [{ author_id: 9, public: true, created_at: '2026-10-20T09:00:00Z', plain_body: 'It has not arrived.' }, { author_id: 1, public: false, created_at: '2026-10-20T10:00:00Z', plain_body: 'Checked with the branch.' }] } };
      if (request.path.endsWith('/users/show_many.json')) return { json: { users: [{ id: 9, name: 'Tessa Thornbury', email: 't@example.test' }, { id: 1, name: 'Agent' }] } };
      return { status: 404, json: { error: 'RecordNotFound', description: 'Not found' } };
    });
    const { payload } = (await call('get_ticket', { ticketId: 51 })) as any;
    assert.deepEqual(payload.record.conversation, [
      { from: 'Tessa Thornbury', kind: 'public reply', at: '2026-10-20T09:00:00Z', said: 'It has not arrived.' },
      { from: 'Agent', kind: 'internal note', at: '2026-10-20T10:00:00Z', said: 'Checked with the branch.' },
    ]);
    assert.equal(payload.record.requester.name, 'Tessa Thornbury');
    const missing: any = await call('get_ticket', { ticketId: 99999 });
    assert.equal(missing.payload.error.code, 'not_found');
    assert.equal(((await call('get_ticket', { ticketId: 'one' })) as any).payload.error.code, 'invalid_arguments');
    await vendor.close();
  });

  await t.test('create_ticket raises a ticket with the customer as requester, tags it as the assistant\'s, and reports a refusal in plain words', async () => {
    const { vendor, call } = await setup((request) => {
      if (request.method === 'POST' && request.path.endsWith('/tickets.json')) {
        return request.body.ticket.subject === 'Refuse me' ? { status: 422, json: { error: 'RecordInvalid', description: 'Record validation errors', details: { base: [{ description: 'Description: cannot be blank' }] } } } : { status: 201, json: { ticket: { id: 77, subject: request.body.ticket.subject, status: 'new', priority: 'high', tags: request.body.ticket.tags } } };
      }
      return undefined;
    }, {}, true);
    const made = ((await call('create_ticket', { subject: 'Pallet damaged on delivery', description: 'Three sheets cracked.', requesterEmail: 'tessa@example.test', requesterName: 'Tessa Thornbury', priority: 'high', type: 'incident', tags: ['acc-0001', 'opp-0001'] })) as any).payload;
    const sent = vendor.seen.find((request) => request.method === 'POST')!.body.ticket;
    assert.deepEqual(sent, { subject: 'Pallet damaged on delivery', comment: { body: 'Three sheets cracked.', public: true }, requester: { email: 'tessa@example.test', name: 'Tessa Thornbury' }, priority: 'high', type: 'incident', tags: ['jx-assistant', 'acc-0001', 'opp-0001'] });
    assert.equal(made.created, true);
    assert.deepEqual(made.record, { ticketId: 77, subject: 'Pallet damaged on delivery', status: 'new', priority: 'high', tags: ['jx-assistant', 'acc-0001', 'opp-0001'] });
    const emailOnly: any = await call('create_ticket', { subject: 'Help with a product', description: 'Please contact me about the selected product.', requesterEmail: 'another@example.test' });
    assert.equal(emailOnly.payload.created, true);
    const emailOnlyRequest = vendor.seen.filter((request) => request.method === 'POST').at(-1)!.body.ticket.requester;
    assert.deepEqual(emailOnlyRequest, { email: 'another@example.test', name: 'another@example.test' }, 'a missing display name uses the actual email, never an invented customer name');
    const refused: any = await call('create_ticket', { subject: 'Refuse me', description: 'x y z', requesterEmail: 'a@example.test' });
    assert.equal(refused.payload.error.code, 'rejected');
    assert.match(refused.payload.error.message, /Record validation errors: Description: cannot be blank/);
    const bad: any = await call('create_ticket', { subject: 'Ok subject', description: 'Ok text', requesterEmail: 'nope' });
    assert.equal(bad.payload.error.code, 'invalid_arguments');
    await vendor.close();
  });

  await t.test('add_ticket_note adds an INTERNAL note only: it can never send a public reply', async () => {
    const { vendor, call } = await setup((request) => (request.method === 'PUT' ? { json: { ticket: { id: 55, status: 'open', subject: 'Where is it?' } } } : undefined), {}, true);
    // Asking for a public reply is refused outright: the tool has no such input, and nothing is sent to Zendesk.
    const refused: any = await call('add_ticket_note', { ticketId: 55, note: 'Customer rang; branch is checking.', public: true, publicReply: true });
    assert.equal(refused.isError, true);
    assert.match(refused.payload.error.message, /public, publicReply are not inputs of this tool/);
    assert.equal(vendor.seen.filter((request) => request.method === 'PUT').length, 0, 'no request reached Zendesk');
    const done = ((await call('add_ticket_note', { ticketId: 55, note: 'Customer rang; branch is checking.' })) as any).payload;
    const put = vendor.seen.find((request) => request.method === 'PUT')!;
    assert.equal(put.path, '/api/v2/tickets/55.json');
    assert.deepEqual(put.body, { ticket: { comment: { body: 'Customer rang; branch is checking.', public: false } } });
    assert.equal(done.updated, true);
    assert.deepEqual(done.record, { ticketId: 55, status: 'open', subject: 'Where is it?' });
    await vendor.close();
  });

  await t.test('vendor failures become plain messages and the token never appears in them', async () => {
    for (const [status, code] of [[401, 'not_authorised'], [403, 'not_authorised'], [404, 'not_found'], [429, 'rate_limited'], [503, 'unavailable']] as const) {
      const { vendor, call } = await setup(() => ({ status, json: { error: 'Boom', description: `bad token ${TOKEN}` } }));
      const result: any = await call('find_tickets', {});
      assert.equal(result.payload.error.code, code, String(status));
      assert.ok(!leaks(result, TOKEN), `no token in the ${status} message`);
      await vendor.close();
    }
  });

  t.finish();
}

main().catch((error) => { console.error(error); process.exit(1); });
