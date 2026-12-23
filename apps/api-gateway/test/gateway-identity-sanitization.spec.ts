import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthGuard } from '../src/auth.guard';

test('the real guest guard removes forged identity, permissions and internal credentials before forwarding', async () => {
  const request: any = { originalUrl: '/api/v1/merchant-a/products/maintenance', method: 'POST', headers: { 'x-tenant-id': 'merchant-a', 'x-user-permissions': 'knowledge.ingest,user.manage', 'x-user-role': 'admin', 'x-user-name': 'Forged', 'x-principal-id': 'victim', 'x-auth-type': 'jwt', 'x-internal-key': 'forged', 'x-gateway-assertion': 'forged' } };
  let called = 0; const response: any = { status: () => response, json: () => { throw Error('Unexpected response'); } };
  await new AuthGuard().use(request, response, () => { called++; });
  assert.equal(called, 1);
  assert.equal(request.headers['x-user-role'], 'guest');
  assert.equal(request.headers['x-auth-type'], 'anonymous');
  for (const key of ['x-user-permissions', 'x-user-name', 'x-internal-key', 'x-gateway-assertion', 'x-principal-id']) assert.equal(request.headers[key], undefined, key);
});

test('project details and query-scoped analytics use the verified tenant, with no cross-tenant override', async () => {
  const originalFetch = globalThis.fetch;
  let identity = { sub: 'operator@example.test', tenantId: 'merchant-a', role: 'admin', fullName: 'Operator' };
  globalThis.fetch = (async () => Response.json({ valid: true, payload: identity })) as typeof fetch;
  const check = async (path: string, expected: number, tenant?: string) => {
    const request: any = { originalUrl: path, method: 'GET', headers: { authorization: 'Bearer isolated-fixture', 'x-user-role': 'forged-role' } };
    let status = 200, called = false;
    const response: any = { status: (value: number) => { status = value; return response; }, json: () => response };
    await new AuthGuard().use(request, response, () => { called = true; });
    assert.equal(status, expected);
    assert.equal(called, expected === 200);
    if (tenant) assert.equal(request.headers['x-tenant-id'], tenant);
  };
  try {
    await check('/api/v1/projects/merchant-a/cards', 200, 'merchant-a');
    await check('/api/v1/projects/merchant-b/cards', 403);
    await check('/api/v1/projects/merchant-b?projectId=merchant-a', 403);
    await check('/api/v1/analytics/insights?projectId=merchant-b', 403);
    await check('/api/v1/analytics/funnel?tenantId=merchant-b', 403);
    identity = { ...identity, tenantId: 'platform' };
    await check('/api/v1/projects/merchant-b/cards', 200, 'merchant-b');
    await check('/api/v1/projects', 200, 'platform');
    await check('/api/v1/analytics/insights?projectId=merchant-b', 200, 'merchant-b');
  } finally { globalThis.fetch = originalFetch; }
});
