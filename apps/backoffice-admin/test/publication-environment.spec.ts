import assert from 'node:assert/strict';

async function main() {
  const originalFetch = globalThis.fetch;
  const old = process.env.NEXT_PUBLIC_COMMERCE_ENVIRONMENT;
  process.env.NEXT_PUBLIC_COMMERCE_ENVIRONMENT = 'dev';
  const calls: Array<{ url: string; body: any }> = [];
  globalThis.fetch = (async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return Response.json({ success: true, version: 1 });
  }) as typeof fetch;
  try {
    const { projectApi, publicationEnvironment } = await import('../src/lib/api');
    assert.equal(publicationEnvironment, 'dev');
    await projectApi.publish('merchant-a', { note: 'Draft ready' });
    await projectApi.rollback('merchant-a', 1);
    await projectApi.publish('merchant-a', { environmentId: 'test' });
    assert.deepEqual(calls.map(call => call.body.environmentId), ['dev', 'dev', 'test']);
    console.log('Studio publish and rollback preserve the selected environment.');
  } finally {
    globalThis.fetch = originalFetch;
    if (old === undefined) delete process.env.NEXT_PUBLIC_COMMERCE_ENVIRONMENT;
    else process.env.NEXT_PUBLIC_COMMERCE_ENVIRONMENT = old;
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
