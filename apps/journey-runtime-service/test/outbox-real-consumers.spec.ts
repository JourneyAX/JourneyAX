import assert from 'node:assert/strict';
import { NestFactory } from '@nestjs/core';
import { RuntimeModule } from '../src/runtime.module';
import { OutboxRepository } from '../src/kernel/outbox.repository';
import { OutboxWorkerService } from '../src/kernel/outbox-worker.service';
import { ApprovalService } from '../src/kernel/approval.service';
import { TurnApplicationService } from '../src/kernel/turn-application.service';
import { ApprovalStore } from '../src/approval/approval.store';
import { setTestDatabase } from '@journeyax/database';

process.env.ALLOW_IN_MEMORY_OUTBOX = 'true';

async function runOutboxRealConsumersSuite() {
  console.log('\n📦 Running Outbox Real Durable Consumers Test Suite (Workstream A)...\n');
  let passed = 0;
  let failed = 0;

  async function test(name: string, fn: () => Promise<void> | void) {
    try {
      await fn();
      console.log(`  ✅ PASS: ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`  ❌ FAIL: ${name}`);
      console.error(`     ${err.stack || err.message}`);
      failed++;
    }
  }

  // ── Test 1: notification.dispatch success calls real dispatcher and persists delivery ──
  await test('1. notification.dispatch succeeds, calls dispatcher, records delivery, and marks published', async () => {
    const repo = new OutboxRepository();
    const deliveriesRecorded: any[] = [];

    const mockNotifDispatcher = {
      dispatch: async (tenantId: string, eventId: string, payload: any, channelsConfig: any, options: any) => {
        deliveriesRecorded.push({
          tenantId,
          eventId,
          payload,
          channelsConfig,
          environmentId: options.environmentId,
          providerDeliveryId: 'prov_sg_123',
          status: 'delivered',
        });
        return {
          success: true,
          deliveries: [
            {
              deliveryId: 'del_001',
              channel: 'email' as const,
              provider: 'sendgrid',
              providerDeliveryId: 'prov_sg_123',
              recipient: 'buyer@example.com',
              status: 'delivered' as const,
            },
          ],
        };
      },
    } as any;

    const service = new OutboxWorkerService();
    service.configureHandlers({
      notificationDispatcher: mockNotifDispatcher,
    });

    const eventId = await repo.enqueueEvent(
      'tenant_caroma',
      'production',
      'notification.dispatch',
      {
        payload: { message: 'Order confirmation' },
        recipients: ['buyer@example.com'],
        channelsConfig: { email: { enabled: true, provider: 'sendgrid' } },
      }
    );

    const worker = service.startWithRepository(repo, undefined, {
      workerId: 'worker_notif_test',
      batchSize: 5,
      pollIntervalMs: 50,
      leaseDurationMs: 1000,
    });

    const batchRes = await worker.processNextBatch();
    assert.equal(batchRes.processed, 1);
    assert.equal(batchRes.succeeded, 1);
    assert.equal(batchRes.failed, 0);

    const event = repo.getEvents().find((e) => e.eventId === eventId)!;
    assert.equal(event.status, 'published', 'Event must be acknowledged/published on success');
    assert.equal(deliveriesRecorded.length, 1);
    assert.equal(deliveriesRecorded[0].tenantId, 'tenant_caroma');
    assert.equal(deliveriesRecorded[0].providerDeliveryId, 'prov_sg_123');

    service.stopWorker();
  });

  // ── Test 2: notification.dispatch failure throws and remains retryable (never log-and-ack) ──
  await test('2. notification.dispatch throws on delivery failure and remains pending/retryable', async () => {
    const repo = new OutboxRepository();

    const failingNotifDispatcher = {
      dispatch: async () => ({
        success: false,
        deliveries: [
          {
            deliveryId: 'del_002',
            channel: 'email' as const,
            provider: 'sendgrid',
            recipient: 'bad@example.com',
            status: 'failed' as const,
            error: 'Upstream SMTP connection dropped by provider',
          },
        ],
      }),
    } as any;

    const service = new OutboxWorkerService();
    service.configureHandlers({
      notificationDispatcher: failingNotifDispatcher,
    });

    const eventId = await repo.enqueueEvent(
      'tenant_caroma',
      'production',
      'notification.dispatch',
      {
        payload: { message: 'Order alert' },
        recipients: ['bad@example.com'],
      }
    );

    const worker = service.startWithRepository(repo, undefined, {
      workerId: 'worker_notif_fail',
      batchSize: 5,
      pollIntervalMs: 50,
      leaseDurationMs: 1000,
      maxAttempts: 3,
    });

    const batchRes = await worker.processNextBatch();
    assert.equal(batchRes.processed, 1);
    assert.equal(batchRes.succeeded, 0);
    assert.equal(batchRes.failed, 1);

    const event = repo.getEvents().find((e) => e.eventId === eventId)!;
    assert.notEqual(event.status, 'published', 'Failed notification must NEVER be marked published');
    assert.equal(event.status, 'pending', 'Must remain pending for retry');
    assert.equal(event.attempts, 1);
    assert.match(event.error || '', /Upstream SMTP connection dropped/);

    service.stopWorker();
  });

  // ── Test 6: business_pack.published persists audit log idempotently and throws on DB failure ─
  await test('6. business_pack.published persists audit log via idempotent upsert; DB failure leaves event pending', async () => {
    const repo = new OutboxRepository();
    const auditLogs: any[] = [];

    // 6a. Success case: idempotent upsert
    const healthyDb = {
      collection: (name: string) => ({
        updateOne: async (filter: any, update: any, options: any) => {
          if (name === 'audit_logs') {
            assert.ok(filter.eventId);
            assert.equal(options?.upsert, true);
            auditLogs.push({ filter, update });
          }
          return { matchedCount: 1, upsertedCount: 1 };
        },
      }),
    };

    const healthyService = new OutboxWorkerService();
    healthyService.configureHandlers({ db: healthyDb });
    const successEventId = await repo.enqueueEvent(
      'tenant_caroma',
      'production',
      'business_pack.published',
      { packId: 'pack_c1', version: '2.0.0' }
    );

    const worker1 = healthyService.startWithRepository(repo, undefined, {
      workerId: 'worker_bp_success',
      batchSize: 5,
      pollIntervalMs: 50,
      leaseDurationMs: 1000,
    });

    await worker1.processNextBatch();
    const successEvent = repo.getEvents().find((e) => e.eventId === successEventId)!;
    assert.equal(successEvent.status, 'published');
    assert.equal(auditLogs.length, 1);
    assert.equal(auditLogs[0].update.$setOnInsert.payload.version, '2.0.0');
    assert.equal(auditLogs[0].filter.eventId, successEventId);
    healthyService.stopWorker();

    // 6b. Failure case: DB throws error
    const failingDb = {
      collection: () => ({
        updateOne: async () => {
          throw new Error('MongoNetworkError: connection timed out');
        },
      }),
    };

    const failingService = new OutboxWorkerService();
    failingService.configureHandlers({ db: failingDb });
    const failEventId = await repo.enqueueEvent(
      'tenant_caroma',
      'production',
      'business_pack.published',
      { packId: 'pack_c1', version: '2.0.1' }
    );

    const worker2 = failingService.startWithRepository(repo, undefined, {
      workerId: 'worker_bp_fail',
      batchSize: 5,
      pollIntervalMs: 50,
      leaseDurationMs: 1000,
    });

    await worker2.processNextBatch();
    const failEvent = repo.getEvents().find((e) => e.eventId === failEventId)!;
    assert.notEqual(failEvent.status, 'published', 'Event must NOT be published if audit persistence fails');
    assert.equal(failEvent.status, 'pending');
    assert.match(failEvent.error || '', /MongoNetworkError/);
    failingService.stopWorker();
  });

  // ── Test 7: Unregistered event types throw and are never acknowledged ──────────
  await test('7. Unregistered event types throw and remain pending (no log-and-ack)', async () => {
    const repo = new OutboxRepository();
    const service = new OutboxWorkerService(); // Empty production handlers; no webhook consumer injected

    const webhookEventId = await repo.enqueueEvent(
      'tenant_caroma',
      'production',
      'webhook.dispatch',
      { url: 'https://example.com/webhook', data: { test: true } }
    );

    const randomEventId = await repo.enqueueEvent(
      'tenant_caroma',
      'production',
      'custom.arbitrary.unhandled',
      { data: 123 }
    );

    const worker = service.startWithRepository(repo, undefined, {
      workerId: 'worker_unhandled',
      batchSize: 5,
      pollIntervalMs: 50,
      leaseDurationMs: 1000,
    });

    const batchRes = await worker.processNextBatch();
    assert.equal(batchRes.processed, 2);
    assert.equal(batchRes.failed, 2);
    assert.equal(batchRes.succeeded, 0);

    const webhookEvent = repo.getEvents().find((e) => e.eventId === webhookEventId)!;
    const randomEvent = repo.getEvents().find((e) => e.eventId === randomEventId)!;

    assert.equal(webhookEvent.status, 'pending');
    assert.match(webhookEvent.error || '', /No handler registered for event type 'webhook.dispatch'/);

    assert.equal(randomEvent.status, 'pending');
    assert.match(randomEvent.error || '', /No handler registered for event type 'custom.arbitrary.unhandled'/);

    service.stopWorker();
  });

  // ── Test 8: Dead-letter queue transition after max retry attempts ──────────────
  await test('8. Exhausted retry attempts transition outbox event to dead_letter', async () => {
    const repo = new OutboxRepository();
    const failingService = new OutboxWorkerService();
    failingService.configureHandlers({
      notificationDispatcher: {
        dispatch: async () => {
          throw new Error('Fatal persistent failure');
        },
      } as any,
    });

    const eventId = await repo.enqueueEvent(
      'tenant_caroma',
      'production',
      'notification.dispatch',
      { message: 'Fatal' }
    );

    const worker = failingService.startWithRepository(repo, undefined, {
      workerId: 'worker_dlq',
      batchSize: 5,
      pollIntervalMs: 10,
      leaseDurationMs: 1000,
      maxAttempts: 3,
      backoffBaseMs: 1,
    });

    // Attempt 1
    await worker.processNextBatch();
    let event = repo.getEvents().find((e) => e.eventId === eventId)!;
    assert.equal(event.attempts, 1);
    assert.equal(event.status, 'pending');

    // Attempt 2
    event.nextAttemptAt = new Date(Date.now() - 1000);
    await worker.processNextBatch();
    event = repo.getEvents().find((e) => e.eventId === eventId)!;
    assert.equal(event.attempts, 2);
    assert.equal(event.status, 'pending');

    // Attempt 3: Reaches maxAttempts (3) -> moves to dead_letter
    event.nextAttemptAt = new Date(Date.now() - 1000);
    await worker.processNextBatch();
    event = repo.getEvents().find((e) => e.eventId === eventId)!;
    assert.equal(event.attempts, 3);
    assert.equal(event.status, 'dead_letter', 'Must transition to dead_letter upon exhausting maxAttempts');

    failingService.stopWorker();
  });

  // ── Test 9: Nest module boot test verifies dependency injection without Object tokens ──
  await test('9. Nest module boot succeeds without DI errors or Object token failures', async () => {
    const app = await NestFactory.createApplicationContext(RuntimeModule, { logger: false });
    const outboxService = app.get(OutboxWorkerService);
    assert.ok(outboxService instanceof OutboxWorkerService, 'OutboxWorkerService must be resolvable from Nest DI');
    await app.close();
  });

  // ── Test 28: Negative: OutboxRepository.enqueueEvent fails closed in production when durable storage unavailable ──
  await test('28. Negative: OutboxRepository.enqueueEvent throws in production/staging when Mongo is unavailable', async () => {
    const originalUri = process.env.MONGODB_URI;
    const originalEnv = process.env.NODE_ENV;
    const originalAllow = process.env.ALLOW_IN_MEMORY_OUTBOX;
    try {
      delete process.env.MONGODB_URI;
      delete process.env.ALLOW_IN_MEMORY_OUTBOX;
      process.env.NODE_ENV = 'production';
      const repo = new OutboxRepository();

      // In production environment
      await assert.rejects(
        async () => {
          await repo.enqueueEvent('tenant_caroma', 'production', 'notification.dispatch', { test: true });
        },
        /Durable MongoDB storage unavailable for environment 'production'; failing closed in production\/staging/
      );

      // In staging environment
      await assert.rejects(
        async () => {
          await repo.enqueueEvent('tenant_caroma', 'staging', 'notification.dispatch', { test: true });
        },
        /Durable MongoDB storage unavailable for environment 'staging'; failing closed in production\/staging/
      );

      // Verify health state reports healthy when 0 items or degraded when items exist
      const health = repo.getHealthState();
      assert.equal(health.status, 'healthy');
      assert.equal(health.inMemoryCount, 0);
    } finally {
      process.env.MONGODB_URI = originalUri;
      process.env.NODE_ENV = originalEnv;
      if (originalAllow !== undefined) {
        process.env.ALLOW_IN_MEMORY_OUTBOX = originalAllow;
      }
    }
  });

  await test('Approval authorizes only the exact command, principal and scope, once', async () => {
    const approval = new ApprovalService(new ApprovalStore({ explicitMemory: true }));
    const ctx = { tenantId: 'tenant_a', environmentId: 'test' as const, workspaceId: 'ws', sessionId: 'session', stageId: 'stage', packVersionId: '1', principalId: 'requester', principalRole: 'admin', correlationId: 'c' };
    const input = { recordId: 'owned', phone: 'demo' };
    const pending = await approval.createPending('customer.update', input, ctx);
    const id = pending.approvalRequestId;
    assert.equal(await approval.consumeApproved(id, 'customer.update', input, ctx), false);
    await assert.rejects(() => approval.decide('other', 'test', 'ws', id, 'approved', 'reviewer'), /mismatch/);
    assert.equal(await approval.decide('tenant_a', 'test', 'ws', id, 'approved', 'reviewer'), true);
    assert.equal(await approval.decide('tenant_a', 'test', 'ws', id, 'approved', 'reviewer'), false);
    assert.equal(await approval.consumeApproved(id, 'customer.update', input, { ...ctx, principalId: 'other' }), false);
    assert.equal(await approval.consumeApproved(id, 'customer.update', { ...input, recordId: 'other' }, ctx), false);
    assert.equal(await approval.consumeApproved(id, 'customer.update', input, { ...ctx, environmentId: 'dev' }), false);
    assert.equal(await approval.consumeApproved(id, 'customer.update', input, ctx), true);
    assert.equal(await approval.consumeApproved(id, 'customer.update', input, ctx), false);
    const expired = await approval.createPending('customer.update', input, ctx, -1000);
    assert.equal(await approval.decide('tenant_a', 'test', 'ws', expired.approvalRequestId, 'approved', 'reviewer'), false);
  });

  // ── Test 33: Staging/misconfigured Mongo cannot use memory ──
  await test('33. Staging and production ApprovalStore fail closed loudly when Mongo is unavailable (memory prohibited)', async () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origMongoUri = process.env.MONGODB_URI;
    const origAllowMemory = process.env.ALLOW_IN_MEMORY_APPROVALS;
    try {
      delete process.env.MONGODB_URI;
      delete process.env.ALLOW_IN_MEMORY_APPROVALS;

      // Staging NODE_ENV
      process.env.NODE_ENV = 'staging';
      const stagingStore = new ApprovalStore();
      await assert.rejects(
        async () => {
          await stagingStore.createPending(
            'tool_any',
            { test: true },
            {
              tenantId: 'tenant_caroma',
              environmentId: 'staging',
              workspaceId: 'ws_caroma',
              sessionId: 's1',
              stageId: 'st1',
              packVersionId: '1.0.0',
              principalRole: 'admin',
              principalId: 'u1',
              correlationId: 'c1',
            }
          );
        },
        /MONGODB_URI is required; memory fallback is prohibited in staging/
      );

      // Production NODE_ENV
      process.env.NODE_ENV = 'production';
      const prodStore = new ApprovalStore();
      await assert.rejects(
        async () => {
          await prodStore.createPending(
            'tool_any',
            { test: true },
            {
              tenantId: 'tenant_caroma',
              environmentId: 'production',
              workspaceId: 'ws_caroma',
              sessionId: 's1',
              stageId: 'st1',
              packVersionId: '1.0.0',
              principalRole: 'admin',
              principalId: 'u1',
              correlationId: 'c1',
            }
          );
        },
        /MONGODB_URI is required; memory fallback is prohibited in production/
      );
    } finally {
      process.env.NODE_ENV = origNodeEnv;
      process.env.MONGODB_URI = origMongoUri;
      if (origAllowMemory !== undefined) {
        process.env.ALLOW_IN_MEMORY_APPROVALS = origAllowMemory;
      }
    }
  });

  // ── Test 34: Transaction unknown-result test proves no sequential duplicate ──
  await test('34. TurnApplicationService unknown-commit transaction error throws without sequential retry / duplication', async () => {
    let saveCount = 0;
    let enqueueCount = 0;

    const mockPackRepo: any = {
      loadActivePack: async () => ({
        manifest: { version: '1.0.0', packId: 'pack_test' },
        journeys: [{ initialStage: 'stage_sync', journeyId: 'journey_test' }],
      }),
    };
    const mockWorkspaceRepo: any = {
      getOrCreate: async () => ({
        tenantId: 'tenant_caroma',
        environmentId: 'production',
        workspaceId: 'ws_tx_test',
        currentStage: 'stage_sync',
        lastProcessedTurnId: 'prev_turn',
      }),
      save: async () => {
        saveCount++;
      },
    };
    const mockOutboxRepo: any = {
      enqueueEvent: async () => {
        enqueueCount++;
        return 'evt_tx_test';
      },
    };
    const mockJourneyResolver: any = {
      resolveJourneyResolution: () => ({
        status: 'resolved',
        journeyId: 'journey_test',
        journey: { journeyId: 'journey_test', initialStage: 'stage_sync' },
      }),
      decide: () => ({ type: 'complete' }),
    };

    // Mock Mongo client with session whose withTransaction throws UnknownTransactionCommitResult
    const mockTxClient: any = {
      topology: { description: { type: 'ReplicaSetWithPrimary', setName: 'rs0' } },
      startSession: () => ({
        withTransaction: async () => {
          saveCount++;
          throw new Error('TransientTransactionError: UnknownTransactionCommitResult');
        },
        endSession: async () => {},
      }),
    };

    setTestDatabase({ client: mockTxClient, collection: () => ({}) });
    const origTxUri = process.env.MONGODB_URI;
    process.env.MONGODB_URI = 'mongodb://localhost:27017/journeyx';

    try {
      const turnService = new TurnApplicationService(
        mockPackRepo,
        mockWorkspaceRepo,
        mockJourneyResolver,
        undefined,
        undefined,
        undefined,
        new ApprovalService(),
        undefined,
        mockOutboxRepo,
        undefined
      );

      await assert.rejects(
        async () => {
          await turnService.executeTurn({
            tenantId: 'tenant_caroma',
            environmentId: 'production',
            workspaceId: 'ws_tx_test',
            userMessage: 'test message',
            correlationId: 'corr_tx_test',
            idempotencyKey: 'idemp_tx_test',
          });
        },
        /UnknownTransactionCommitResult/
      );

      // Assert: save was NOT called a second time sequentially, and enqueue was NOT called sequentially
      assert.equal(saveCount, 1, 'Workspace save must NOT be retried sequentially after transaction failure');
      assert.equal(enqueueCount, 0, 'Outbox enqueue must NOT be called sequentially after transaction failure');
    } finally {
      process.env.MONGODB_URI = origTxUri;
      setTestDatabase(null);
    }
  });

  console.log(`\nOutbox Real Consumers Test Suite Complete: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) process.exit(1);
}

runOutboxRealConsumersSuite().catch((err) => {
  console.error('Fatal test error in Outbox Real Consumers suite:', err);
  process.exit(1);
});
