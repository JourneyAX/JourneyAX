import assert from 'node:assert/strict';
import { CapabilityDispatcher } from '../src/dispatcher';
import { ToolBindingSchema, ToolDefinitionSchema } from '@journeyax/business-pack';

async function run() {
  const tool = ToolDefinitionSchema.parse({ toolId: 'catalog.search', displayName: 'Search', description: 'Catalogue search' });
  const binding = ToolBindingSchema.parse({
    tenantId: 'tenant_a', environmentId: 'test', toolId: tool.toolId,
    executor: { type: 'mcp_tool', mcpServerName: 'catalog', connectionRef: 'conn_a' },
  });
  const ctx = { tenantId: 'tenant_a', environmentId: 'test' as const, workspaceId: 'ws', sessionId: 'session', stageId: 'stage', packVersionId: '1', correlationId: 'corr', principalRole: 'customer', principalId: 'user' };
  const request = { toolId: tool.toolId, input: { query: 'example' } };
  let calls = 0;
  const mcpClients = { getClient: async () => ({
    callTool: async (name: string, input: any, scope: any) => {
      calls++;
      assert.equal(name, 'catalog.search');
      assert.deepEqual(input, request.input);
      assert.equal(scope.tenantId, ctx.tenantId);
      assert.equal(scope.environmentId, ctx.environmentId);
      return { isError: false, text: 'result' };
    },
  } as any) };

  for (const validator of [undefined, () => false, () => { throw new Error('unavailable'); }]) {
    const dispatcher = new CapabilityDispatcher({ mcpClients, validateConnectionOwnership: validator });
    assert.equal((await dispatcher.dispatch(tool, binding, request, ctx)).status, 'failure');
  }
  assert.equal(calls, 0);
  const dispatcher = new CapabilityDispatcher({ mcpClients, validateConnectionOwnership: (tenant, env, ref) => tenant === 'tenant_a' && env === 'test' && ref === 'conn_a' });
  assert.equal((await dispatcher.dispatch(tool, binding, request, ctx)).status, 'success');
  assert.equal(calls, 1);
  assert.equal((await dispatcher.dispatch(tool, { ...binding, executor: { ...binding.executor, connectionRef: 'https://bad.invalid' } }, request, ctx)).status, 'failure');
  assert.equal(calls, 1);

  const retired = { ...binding, executor: { type: 'activepieces_flow' } };
  assert.equal(ToolBindingSchema.safeParse(retired).success, false);
  assert.equal((await dispatcher.dispatch(tool, retired as any, request, ctx)).status, 'failure');
  assert.equal(calls, 1);
  dispatcher.registerNativeHandler('catalog.search', { execute: async (input, scope) => ({ input, tenant: scope.tenantId }) });
  const result = await dispatcher.dispatch(tool, { ...binding, executor: { type: 'native_capability', nativeHandler: 'catalog.search' } }, request, ctx);
  assert.equal(result.status, 'success');
  assert.deepEqual(result.output, { input: request.input, tenant: 'tenant_a' });
  console.log('Native and MCP dispatcher checks passed.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
