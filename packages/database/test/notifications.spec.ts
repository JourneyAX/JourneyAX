import assert from 'node:assert/strict';
import {
  NotificationDispatcher,
  NotificationRateLimitError,
} from '../src/notifications';

async function runNotificationTests() {
  console.log('🧪 Running Notification delivery and audit tests...\n');

  let passed = 0;
  let failed = 0;

  async function test(name: string, fn: () => Promise<void> | void) {
    try {
      await fn();
      console.log(`  ✅ PASS: ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`  ❌ FAIL: ${name}: ${err.message}`);
      console.error(err.stack);
      failed++;
    }
  }

  // In-memory mock database
  const insertedDeliveries: any[] = [];
  const insertedSuppressions: any[] = [];
  const secretsCollection: any[] = [
    { tenantId: 'tenant_abc', environmentId: 'production', secretRef: 'resend_secret_ref', value: 're_mock_12345' },
    { tenantId: 'tenant_abc', environmentId: 'production', secretRef: 'webhook_secret_ref', value: 'wh_mock_secret_key' },
    { tenantId: 'tenant_xyz', environmentId: 'production', secretRef: 'xyz_secret_ref', value: 'xyz_private_key' },
    { tenantId: 'tenant_abc', environmentId: 'staging', secretRef: 'staging_only_secret', value: 'staging_secret_val' },
  ];

  const mockDb: any = {
    collection: (name: string) => {
      if (name === 'notification_deliveries') {
        return {
          insertOne: async (doc: any) => {
            insertedDeliveries.push(doc);
            return { acknowledged: true };
          },
          find: (query: any) => ({
            sort: () => ({
              limit: (lim: number) => ({
                toArray: async () =>
                  insertedDeliveries.filter((d) => !query.tenantId || d.tenantId === query.tenantId).slice(0, lim),
              }),
            }),
          }),
          countDocuments: async (query: any) => {
            return insertedDeliveries.filter((d) => d.tenantId === query.tenantId).length;
          },
        };
      }
      if (name === 'tenant_secrets') {
        return {
          findOne: async (query: any) =>
            secretsCollection.find(
              (s) =>
                s.tenantId === query.tenantId &&
                s.environmentId === query.environmentId &&
                s.secretRef === query.secretRef
            ) || null,
        };
      }
      if (name === 'notification_suppressions') {
        return {
          findOne: async (query: any) =>
            insertedSuppressions.find(
              (s) =>
                s.tenantId === query.tenantId &&
                s.environmentId === query.environmentId &&
                s.recipient.toLowerCase() === (query.recipient || '').toLowerCase()
            ) || null,
        };
      }
      return {
        insertOne: async () => ({ acknowledged: true }),
        findOne: async () => null,
      };
    },
  };

  const dispatcher = new NotificationDispatcher(mockDb);

  await test('Negative: Dispatch fails closed without falling back to global process.env keys', async () => {
    const origKey = process.env.SENDGRID_API_KEY;
    process.env.SENDGRID_API_KEY = 'SG.global_forbidden_fallback_key';

    try {
      const res = await dispatcher.dispatch(
        'tenant_abc',
        'test.alert',
        { info: 'hello' },
        {
          email: {
            enabled: true,
            provider: 'sendgrid',
            defaultRecipients: ['admin@example.com'],
          },
        }
      );
      assert.equal(res.success, false);
      assert.equal(res.deliveries.length, 1);
      assert.equal(res.deliveries[0].status, 'failed');
      assert.match(res.deliveries[0].error || '', /no valid tenant secret found/i);
    } finally {
      if (origKey !== undefined) {
        process.env.SENDGRID_API_KEY = origKey;
      } else {
        delete process.env.SENDGRID_API_KEY;
      }
    }
  });

  await test('dispatch resolves API key from database tenant-scoped secret reference and persists typed details', async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalled = false;
    globalThis.fetch = async (url: any, init: any) => {
      fetchCalled = true;
      assert.ok(init.headers['Authorization'].includes('re_mock_12345'));
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'resend_msg_999' }),
        text: async () => '{"id":"resend_msg_999"}',
      } as any;
    };

    try {
      const res = await dispatcher.dispatch(
        'tenant_abc',
        'order.placed',
        { orderId: 'ord_999' },
        {
          email: {
            enabled: true,
            provider: 'resend',
            apiKeyRef: 'resend_secret_ref',
            defaultRecipients: ['customer@example.com'],
          },
        }
      );
      assert.equal(fetchCalled, true);
      assert.equal(res.success, true);
      assert.equal(res.deliveries[0].status, 'delivered');
      assert.equal(res.deliveries[0].provider, 'resend');

      // Verify typed persistence
      const saved = insertedDeliveries.find((d) => d.eventId === 'order.placed');
      assert.ok(saved);
      assert.equal(saved.tenantId, 'tenant_abc');
      assert.equal(saved.recipient, 'customer@example.com');
      assert.equal(saved.routingDecision.channel, 'email');
      assert.equal(saved.routingDecision.provider, 'resend');
      assert.ok(saved.deduplicationKey);
      assert.equal(saved.attempts, 1);
      assert.equal(saved.maxAttempts, 3);
      assert.ok(saved.retrySchedule);
      assert.equal(saved.providerDeliveryId, 'resend_msg_999');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await test('checkRateLimit throws NotificationRateLimitError when tenant threshold exceeded', async () => {
    await assert.rejects(
      async () => {
        await dispatcher.checkRateLimit('tenant_abc', 1);
      },
      NotificationRateLimitError
    );
  });

  await test('Negative Cross-Tenant: Tenant ABC cannot resolve Tenant XYZ secret', async () => {
    const secret = await dispatcher.resolveSecret('tenant_abc', 'production', 'xyz_secret_ref');
    assert.equal(secret, null, 'Cross-tenant secret resolution must fail closed');
  });

  await test('Unsupported email providers fail before delivery', async () => {
    const originalFetch = globalThis.fetch;
    let fetches = 0;
    globalThis.fetch = async () => { fetches++; throw new Error('Unexpected provider request'); };
    try {
      const response = await dispatcher.dispatch('tenant_abc', 'provider.retired', {}, {
        email: { enabled: true, provider: 'retired-provider' as any, apiKeyRef: 'resend_secret_ref', defaultRecipients: ['test@example.com'] },
      });
      assert.equal(response.success, false);
      assert.match(response.deliveries[0]?.error || '', /Unsupported email provider/);
      assert.equal(fetches, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await test('Negative: No-recipient / no-delivery returns failure and creates failed delivery audit', async () => {
    const res = await dispatcher.dispatch(
      'tenant_abc',
      'empty.recipients.event',
      { foo: 'bar' },
      {
        email: {
          enabled: true,
          provider: 'sendgrid',
          apiKeyRef: 'sendgrid_secret_ref',
          defaultRecipients: [], // Empty!
        },
      },
      { recipients: [] }
    );

    assert.equal(res.success, false, 'Dispatch must return success: false when no recipients are configured');
    assert.equal(res.deliveries.length, 1);
    assert.equal(res.deliveries[0].status, 'failed');
    assert.match(res.deliveries[0].error || '', /No recipients configured/i);

    // Empty channels config should also fail
    const emptyRes = await dispatcher.dispatch('tenant_abc', 'empty.event', {}, {});
    assert.equal(emptyRes.success, false, 'Dispatch with no enabled channels must return success: false');
  });

  await test('Negative: Outbound webhook requires secretRef and valid tenant secret for HMAC signing', async () => {
    // Missing secretRef
    const resNoSecret = await dispatcher.dispatch(
      'tenant_abc',
      'webhook.unsigned',
      { data: 123 },
      {
        webhook: {
          enabled: true,
          url: 'https://example.com/webhook',
        },
      }
    );
    assert.equal(resNoSecret.success, false);
    assert.equal(resNoSecret.deliveries[0].status, 'failed');
    assert.match(resNoSecret.deliveries[0].error || '', /requires secretRef for HMAC signing/i);

    // Unresolved secretRef
    const resUnresolved = await dispatcher.dispatch(
      'tenant_abc',
      'webhook.unresolved',
      { data: 123 },
      {
        webhook: {
          enabled: true,
          url: 'https://example.com/webhook',
          secretRef: 'nonexistent_webhook_secret',
        },
      }
    );
    assert.equal(resUnresolved.success, false);
    assert.equal(resUnresolved.deliveries[0].status, 'failed');
    assert.match(resUnresolved.deliveries[0].error || '', /could not be resolved/i);
  });

  await test('Negative Cross-Environment: Tenant ABC staging secret cannot be resolved in production', async () => {
    // staging_only_secret is defined for staging, not production
    const prodSecret = await dispatcher.resolveSecret('tenant_abc', 'production', 'staging_only_secret');
    assert.equal(prodSecret, null, 'Staging secret must not be resolved in production environment');

    const stagingSecret = await dispatcher.resolveSecret('tenant_abc', 'staging', 'staging_only_secret');
    assert.equal(stagingSecret, 'staging_secret_val', 'Staging secret must be resolved in staging environment');
  });

  console.log(`\nNotification Tests Complete: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) process.exit(1);
}

runNotificationTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
