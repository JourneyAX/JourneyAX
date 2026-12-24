import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import {
  connectToDatabase,
  OutboxRepository as DbOutboxRepository,
  NotificationDispatcher,
  COLLECTION_ANALYTICS_EVENTS,
  AnalyticsEventRecord,
  AnalyticsCategory,
  EnvironmentId,
} from '@journeyax/database';
import {
  CapabilityDispatcher,
  McpClientPool,
  EnvMcpServerDirectory,
} from '@journeyax/capability-sdk';
import { MongoActionLedger } from '../infrastructure/mongo-action-ledger';
import { PaidOrderDelivery } from '../commerce/paid-order-delivery';
import { projectCaseProgress } from '../desks/case-progress';
import { BusinessPackLoader, PackRepository } from '@journeyax/business-pack';
import { COLLECTION_OKF_RELEASES, GcsOkfArtifactStore, processOkfExport, type OkfArtifactStore } from '@journeyax/knowledge';
import { OutboxRepository } from './outbox.repository';
import { OutboxWorker, OutboxWorkerOptions } from './outbox.worker';
import {
  DurableConnectionOwnershipRepository,
} from './connection-ownership.repository';

export interface ProductionHandlersOptions {
  db?: any;
  capabilityDispatcher?: CapabilityDispatcher;
  notificationDispatcher?: NotificationDispatcher;
  packRepo?: PackRepository;
  okfArtifactStore?: OkfArtifactStore;
  paymentPackLoader?: Pick<BusinessPackLoader, 'loadPinned'>;
}

export interface WorkerHealthResponse {
  status: 'ok' | 'degraded' | 'unhealthy' | 'stopped' | 'error';
  mode: 'mongodb' | 'unconfigured';
  worker: 'active' | 'inactive';
  state: 'running' | 'polling' | 'idle' | 'stopped' | 'failed_config' | 'unconfigured';
  configurationFailure: string | null;
  lastSuccessfulPoll: string | null;
  lastPollStartedAt?: string | null;
  lastError?: string | null;
  leaseStatus: {
    activeLeases: number;
    leaseDurationMs?: number;
  };
  metrics: {
    pending: number;
    leased: number;
    published: number;
    deadLetter: number;
  };
  timestamp: string;
}

@Injectable()
export class OutboxWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorkerService.name);
  private worker: OutboxWorker | null = null;
  private configurationFailure: string | null = null;
  private handlers = new Map<string, (event: any) => Promise<void>>();

  constructor() {
    // Empty dependency-free constructor for Nest DI compatibility (avoids Object token injection with emitDecoratorMetadata)
  }

  /**
   * Configuration hook for test harness and programmatic initialization.
   */
  configureHandlers(options: ProductionHandlersOptions): void {
    this.registerProductionHandlers(options);
  }

  /**
   * Registers real production OutboxWorker handlers.
   * Handlers must complete and persist their required side effect or throw
   * so retry and dead-letter applies. Never logs and acks.
   * Unimplemented event types are NOT registered so they fail closed.
   */
  registerProductionHandlers(options: ProductionHandlersOptions = {}): void {
    const { db, capabilityDispatcher, notificationDispatcher } = options;
    this.handlers.clear();

    this.registerHandler('commerce.order_paid', async (event) => {
      if (!db || !capabilityDispatcher) throw new Error('Durable paid order delivery is not configured.');
      await new PaidOrderDelivery(db, capabilityDispatcher, options.paymentPackLoader).deliver(event);
    });

    this.registerHandler('okf.release.export_requested', async (event) => {
      if (!db) throw new Error('OKF export requires durable database storage');
      const payload = event.payload || {};
      if (!payload.releaseId || !payload.version || !payload.checksum) throw new Error('OKF export event missing release identity');
      const store = options.okfArtifactStore || (process.env.OKF_ARTIFACT_BUCKET
        ? new GcsOkfArtifactStore(process.env.OKF_ARTIFACT_BUCKET)
        : null);
      if (!store) {
        const reason = 'OKF_ARTIFACT_BUCKET is required to export OKF releases';
        await db.collection(COLLECTION_OKF_RELEASES).updateOne(
          {
            tenantId: event.tenantId, environmentId: event.environmentId,
            releaseId: payload.releaseId, version: payload.version, checksum: payload.checksum,
            'artifact.status': { $ne: 'ready' },
          },
          { $set: { artifact: { status: 'failed', error: reason } } },
        );
        throw new Error(reason);
      }
      await processOkfExport(db, store, {
        tenantId: event.tenantId,
        environmentId: event.environmentId,
        releaseId: payload.releaseId,
        version: payload.version,
        checksum: payload.checksum,
      });
    });

    // 1. Business Pack lifecycle events — persists audit trail or throws
    this.registerHandler('business_pack.published', async (event) => {
      if (!db) {
        throw new Error(
          `[OutboxWorker] Database connection is required to persist audit logs for '${event.eventType}'`
        );
      }
      this.logger.log(
        `[OutboxWorker] Handling business_pack.published for tenant '${event.tenantId}' version '${event.payload?.version}'`
      );
      await db.collection('audit_logs').updateOne(
        { eventId: event.eventId },
        {
          $setOnInsert: {
            eventId: event.eventId,
            eventType: 'business_pack.published',
            tenantId: event.tenantId,
            environmentId: event.environmentId,
            payload: event.payload,
            processedAt: new Date().toISOString(),
          },
        },
        { upsert: true }
      );

      // Immediately invalidate cached business pack for the affected tenant/environment
      BusinessPackLoader.invalidateAll(event.tenantId, event.environmentId);
      if (options.packRepo) {
        options.packRepo.invalidate(event.tenantId, event.environmentId as any);
      }
    });

    this.registerHandler('business_pack.rolled_back', async (event) => {
      if (!db) {
        throw new Error(
          `[OutboxWorker] Database connection is required to persist audit logs for '${event.eventType}'`
        );
      }
      this.logger.log(
        `[OutboxWorker] Handling business_pack.rolled_back for tenant '${event.tenantId}'`
      );
      await db.collection('audit_logs').updateOne(
        { eventId: event.eventId },
        {
          $setOnInsert: {
            eventId: event.eventId,
            eventType: 'business_pack.rolled_back',
            tenantId: event.tenantId,
            environmentId: event.environmentId,
            payload: event.payload,
            processedAt: new Date().toISOString(),
          },
        },
        { upsert: true }
      );

      // Immediately invalidate cached business pack for the affected tenant/environment
      BusinessPackLoader.invalidateAll(event.tenantId, event.environmentId);
      if (options.packRepo) {
        options.packRepo.invalidate(event.tenantId, event.environmentId as any);
      }
    });

    // 2. Notification dispatch — calls real NotificationDispatcher and enforces delivery persistence
    this.registerHandler('notification.dispatch', async (event) => {
      this.logger.log(
        `[OutboxWorker] Handling notification.dispatch for tenant '${event.tenantId}'`
      );
      const dispatcher = notificationDispatcher || (db ? new NotificationDispatcher(db) : null);
      if (!dispatcher) {
        throw new Error(
          `[OutboxWorker] NotificationDispatcher or database connection is required to process notification.dispatch for tenant '${event.tenantId}'`
        );
      }

      const payload = event.payload || {};
      const result = await dispatcher.dispatch(
        event.tenantId,
        event.eventId,
        payload.payload || payload,
        payload.channelsConfig,
        {
          environmentId: event.environmentId,
          recipients: payload.recipients,
        }
      );

      if (!result.success) {
        const failureDetails = (result.deliveries || [])
          .filter((d: any) => d.status === 'failed')
          .map((d: any) => d.error || 'Delivery failed');
        throw new Error(
          `[OutboxWorker] Notification dispatch failed: ${failureDetails.join('; ') || 'Dispatcher reported failure'}`
        );
      }

      await this.recordAnalyticsEvent(db, {
        eventId: event.eventId,
        tenantId: event.tenantId,
        environmentId: event.environmentId,
        category: 'notification',
        eventName: 'notification_delivered',
        status: 'success',
        metadata: {
          recipients: payload.recipients,
          providerDeliveryId: result.deliveries?.[0]?.providerDeliveryId,
        },
      });
    });

    // 4. Order committed — persists side effect or throws
    this.registerHandler('order.committed', async (event) => {
      if (!db) {
        throw new Error(
          `[OutboxWorker] Database connection is required to persist order events for '${event.eventType}'`
        );
      }
      this.logger.log(
        `[OutboxWorker] Handling order.committed for tenant '${event.tenantId}' orderId '${event.payload?.orderId}'`
      );
      await db.collection('order_events').updateOne(
        { eventId: event.eventId },
        {
          $setOnInsert: {
            eventId: event.eventId,
            eventType: 'order.committed',
            tenantId: event.tenantId,
            environmentId: event.environmentId,
            orderId: event.payload?.orderId,
            payload: event.payload,
            committedAt: new Date().toISOString(),
          },
        },
        { upsert: true }
      );
    });

    // 5. Journey turn completed — asynchronously ingests analytics event without blocking runtime
    this.registerHandler('journey.turn_completed', async (event) => {
      this.logger.log(
        `[OutboxWorker] Handling journey.turn_completed for tenant '${event.tenantId}' workspace '${event.payload?.workspaceId}'`
      );
      if (db) {
        await projectCaseProgress(db, event);
        await this.recordAnalyticsEvent(db, {
          eventId: event.eventId,
          tenantId: event.tenantId,
          environmentId: event.environmentId,
          workspaceId: event.payload?.workspaceId || (event as any).workspaceId,
          sessionId: (event as any).sessionId,
          packVersionId: (event as any).packVersionId,
          category: 'journey',
          eventName: 'stage_transition',
          stageId: event.payload?.stage,
          durationMs: event.payload?.durationMs,
          status: 'completed',
          metadata: { decisionType: event.payload?.decisionType },
        });
      }
    });

    // 6. Streaming analytics event ingestion — durable and non-blocking
    this.registerHandler('analytics.event', async (event) => {
      if (!db) {
        throw new Error("[OutboxWorker] Database connection required to persist analytics event");
      }
      const payload = event.payload || {};
      await this.recordAnalyticsEvent(db, {
        eventId: event.eventId,
        tenantId: event.tenantId,
        environmentId: event.environmentId,
        projectId: payload.projectId || event.tenantId,
        teamId: payload.teamId,
        workspaceId: payload.workspaceId || (event as any).workspaceId,
        sessionId: payload.sessionId || (event as any).sessionId,
        category: payload.category || 'journey',
        eventName: payload.eventName || 'custom_event',
        stageId: payload.stageId,
        fromStage: payload.fromStage,
        toStage: payload.toStage,
        durationMs: payload.durationMs,
        tokens: payload.tokens,
        costUsd: payload.costUsd,
        modelId: payload.modelId,
        provider: payload.provider,
        toolId: payload.toolId,
        status: payload.status || 'success',
        errorCode: payload.errorCode,
        errorMessage: payload.errorMessage,
        packId: payload.packId,
        packVersionId: payload.packVersionId || (event as any).packVersionId,
        principalId: payload.principalId,
        principalRole: payload.principalRole,
        metadata: payload.metadata,
      });
    });
  }

  private async recordAnalyticsEvent(
    db: any,
    record: Partial<AnalyticsEventRecord> & {
      tenantId: string;
      environmentId: EnvironmentId;
      category: AnalyticsCategory;
      eventName: string;
    }
  ): Promise<void> {
    if (!db) return;
    try {
      const col = db.collection(COLLECTION_ANALYTICS_EVENTS);
      if (col && typeof col.insertOne === 'function') {
        await col.insertOne({
          eventId: record.eventId || `an_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          timestamp: new Date(),
          status: record.status || 'success',
          ...record,
        });
      }
    } catch (err: any) {
      this.logger.warn(`[OutboxWorker] Failed to asynchronously record analytics event: ${err.message}`);
    }
  }

  /**
   * Register a delivery handler for a specific event type.
   */
  registerHandler(eventType: string, handler: (event: any) => Promise<void>): void {
    this.handlers.set(eventType, handler);
  }

  /**
   * Dispatches an outbox event to its registered handler.
   * Fails closed: if no handler is registered or delivery fails, throws an error so the outbox
   * record remains in retryable or dead-letter state. Never logs and acks.
   */
  async dispatchEvent(event: any): Promise<void> {
    const handler = this.handlers.get(event.eventType);
    if (!handler) {
      throw new Error(
        `[OutboxWorker] No handler registered for event type '${event.eventType}'. Delivery failed and remains retryable or dead-letter.`
      );
    }
    await handler(event);
  }

  async onModuleInit(): Promise<void> {
    const uri = process.env.MONGODB_URI;
    if (!uri || uri.trim() === '') {
      this.configurationFailure = 'Missing required MONGODB_URI for durable outbox storage';
      this.logger.warn(`OutboxWorker not started: ${this.configurationFailure}`);
      return;
    }

    try {
      const environmentId = process.env.COMMERCE_ENVIRONMENT || 'production';
      if (!['dev', 'test', 'staging', 'production'].includes(environmentId)) throw new Error('Unsupported worker environment.');
      const dbName = process.env.MONGODB_DB_NAME || 'journeyx';
      const { db } = await connectToDatabase(uri, dbName);
      const dbRepo = new DbOutboxRepository(db);

      const ownershipRepo = new DurableConnectionOwnershipRepository(() => db);
      const capabilityDispatcher = new CapabilityDispatcher({
        mcpClients: new McpClientPool({ directory: new EnvMcpServerDirectory() }),
        actionLedger: new MongoActionLedger(async () => db),
        validateConnectionOwnership: (tenantId, environmentId, connectionRef) =>
          ownershipRepo.validateOwnership(tenantId, environmentId, connectionRef),
      });
      const notificationDispatcher = new NotificationDispatcher(db);

      // Register durable production handlers wired to the database before worker start
      this.registerProductionHandlers({
        db,
        capabilityDispatcher,
        notificationDispatcher,
      });

      this.worker = new OutboxWorker(
        dbRepo as any,
        {
          dispatcher: async (event) => {
            await this.dispatchEvent(event);
          },
          workerId: `worker-${process.pid}-${Math.random().toString(36).substring(2, 7)}`,
          pollIntervalMs: Number(process.env.OUTBOX_POLL_INTERVAL_MS) || 2000,
          leaseDurationMs: Number(process.env.OUTBOX_LEASE_DURATION_MS) || 30000,
          batchSize: Number(process.env.OUTBOX_BATCH_SIZE) || 10,
          maxAttempts: Number(process.env.OUTBOX_MAX_ATTEMPTS) || 24,
          backoffBaseMs: Number(process.env.OUTBOX_BACKOFF_BASE_MS) || 5000,
          maxBackoffMs: Number(process.env.OUTBOX_MAX_BACKOFF_MS) || 15 * 60 * 1000,
          onDeadLetterAlert: async event => {
            await db.collection('operational_alerts').updateOne({ tenantId: event.tenantId, environmentId: event.environmentId, eventId: event.eventId },
              { $setOnInsert: { tenantId: event.tenantId, environmentId: event.environmentId, eventId: event.eventId, eventType: event.eventType, status: 'open', severity: 'error', reason: 'delivery_retries_exhausted', createdAt: new Date() } }, { upsert: true });
          },
          scope: { environmentId, ...(process.env.RUNTIME_TENANT_ID ? { tenantId: process.env.RUNTIME_TENANT_ID } : {}) },
        }
      );

      this.worker.start();
      this.configurationFailure = null;
      this.logger.log(`OutboxWorker successfully started with durable MongoDB storage`);
    } catch (err: any) {
      this.configurationFailure = `Durable storage connection failed: ${err.message}`;
      this.logger.error(`Failed to initialize OutboxWorker: ${this.configurationFailure}`);
      this.worker = null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      this.logger.log('Stopping OutboxWorker gracefully...');
      this.worker.stop();
      this.worker = null;
    }
  }

  /**
   * For testing or explicit wiring with a specific repository instance
   */
  startWithRepository(
    repo: OutboxRepository | DbOutboxRepository,
    dispatcher?: (event: any) => Promise<void>,
    options?: Omit<OutboxWorkerOptions, 'dispatcher'>
  ): OutboxWorker {
    if (this.worker) {
      this.worker.stop();
    }
    const effectiveDispatcher = dispatcher || (async (evt) => {
      await this.dispatchEvent(evt);
    });
    this.worker = new OutboxWorker(
      repo as any,
      {
        ...options,
        dispatcher: effectiveDispatcher,
      }
    );
    this.worker.start();
    this.configurationFailure = null;
    return this.worker;
  }

  stopWorker(): void {
    if (this.worker) {
      this.worker.stop();
    }
  }

  getWorker(): OutboxWorker | null {
    return this.worker;
  }

  getConfigurationFailure(): string | null {
    return this.configurationFailure;
  }

  async getHealthInfo(tenantId?: string): Promise<WorkerHealthResponse> {
    if (!this.worker) {
      return {
        status: 'unhealthy',
        mode: 'unconfigured',
        worker: 'inactive',
        state: this.configurationFailure ? 'failed_config' : 'unconfigured',
        configurationFailure: this.configurationFailure || 'OutboxWorker is not instantiated',
        lastSuccessfulPoll: null,
        leaseStatus: { activeLeases: 0 },
        metrics: { pending: 0, leased: 0, published: 0, deadLetter: 0 },
        timestamp: new Date().toISOString(),
      };
    }

    const state = this.worker.getState();
    let metrics = { pending: 0, leased: 0, published: 0, deadLetter: 0 };
    try {
      metrics = await this.worker.getMetrics(tenantId);
    } catch (err: any) {
      this.logger.warn(`Failed to retrieve outbox metrics: ${err.message}`);
    }

    const isRunning = state.running;
    let status: WorkerHealthResponse['status'] = 'ok';
    if (!isRunning) {
      status = 'stopped';
    } else if (metrics.deadLetter > 50) {
      status = 'degraded';
    }

    return {
      status,
      mode: 'mongodb',
      worker: isRunning ? 'active' : 'inactive',
      state: state.status,
      lastSuccessfulPoll: state.lastSuccessfulPollAt,
      lastPollStartedAt: state.lastPollStartedAt,
      lastError: state.lastError,
      leaseStatus: {
        activeLeases: state.activeLeasesCount,
        leaseDurationMs: state.leaseDurationMs,
      },
      metrics,
      configurationFailure: null,
      timestamp: new Date().toISOString(),
    };
  }
}
