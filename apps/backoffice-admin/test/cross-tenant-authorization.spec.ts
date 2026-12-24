import assert from 'node:assert/strict';
import { scopeTenant, tenantAllowed, isPlatformIdentity, AuthedIdentity } from '../src/lib/require-auth';

const tenantAAdmin: AuthedIdentity = {
  email: 'admin@tenant-a.com',
  role: 'admin',
  tenantId: 'tenant_a',
  permissions: ['project.read', 'config.edit'],
};

const platformAdmin: AuthedIdentity = {
  email: 'super@platform.com',
  role: 'admin',
  tenantId: 'platform',
  permissions: ['project.read', 'config.edit'],
};
assert.equal(isPlatformIdentity(tenantAAdmin), false);
assert.equal(isPlatformIdentity(platformAdmin), true);

// Tenant admin cannot widen to tenant_b
assert.equal(scopeTenant(tenantAAdmin, 'tenant_b'), 'tenant_a');
assert.equal(tenantAllowed(tenantAAdmin, 'tenant_b'), false);
assert.equal(tenantAllowed(tenantAAdmin, 'tenant_a'), true);

// Platform admin can target tenant_b
assert.equal(scopeTenant(platformAdmin, 'tenant_b'), 'tenant_b');
assert.equal(tenantAllowed(platformAdmin, 'tenant_b'), true);
console.log("Tenant scope checks passed.");
