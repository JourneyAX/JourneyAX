import test from 'node:test';
import assert from 'node:assert/strict';
import { handleConfigFailure } from '../apps/journeyax-web/src/lib/config/configFailure';

for (const tenantId of ['placemakers', 'unknown-tenant']) {
  test(`missing configuration fails closed for ${tenantId}`, async () => {
    const response = handleConfigFailure(tenantId);
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.tenantId, tenantId);
    assert.equal(body.error, 'CanonicalConfigurationUnavailable');
    assert.equal(body.theme, undefined);
  });
}
