import type { EnvironmentId } from '@journeyax/journey-core';
export type { EnvironmentId };

export const COLLECTION_BUSINESS_PACK_RELEASES = 'business_pack_releases';
export const COLLECTION_BUSINESS_PACK_POINTERS = 'business_pack_pointers';
export const COLLECTION_CUSTOMER_WORKSPACES = 'customer_workspaces';
export const COLLECTION_TOOL_APPROVALS = 'tool_approvals';
export const COLLECTION_TOOL_EXECUTIONS = 'tool_executions';
export const COLLECTION_OUTBOX_EVENTS = 'outbox_events';
export const COLLECTION_PRODUCTS = 'products';
export const COLLECTION_ORDERS = 'orders';
export const COLLECTION_QUOTES = 'quotes';
export const COLLECTION_TENANT_CUTOVERS = 'tenant_cutovers';
export const COLLECTION_CUTOVER_AUDIT_LOGS = 'cutover_audit_logs';
export const COLLECTION_GATEWAY_ASSERTION_NONCES = 'gateway_assertion_nonces';
export const COLLECTION_NOTIFICATION_DELIVERIES = 'notification_deliveries';
export const COLLECTION_NOTIFICATION_SUPPRESSIONS = 'notification_suppressions';
export const COLLECTION_ANALYTICS_EVENTS = 'analytics_events';
export const COLLECTION_CUSTOM_REPORTS = 'custom_reports';
export const COLLECTION_ANALYTICS_ALERTS = 'analytics_alerts';
export const COLLECTION_ANALYTICS_AUDIT_LOGS = 'analytics_audit_logs';
export const COLLECTION_OKF_RELEASES = 'okf_releases';
export const COLLECTION_OKF_EVALUATION_REPORTS = 'okf_evaluation_reports';
export const COLLECTION_OKF_DRAFTS = 'okf_drafts';
export const COLLECTION_OKF_CONCEPTS = 'okf_concepts';
export const COLLECTION_OKF_FACT_DEFINITIONS = 'okf_fact_definitions';
export const COLLECTION_OKF_RELATIONSHIPS = 'okf_relationships';
export const COLLECTION_OKF_SOURCES = 'okf_sources';
export const COLLECTION_OKF_EVIDENCE_CHUNKS = 'okf_evidence_chunks';
export const COLLECTION_OKF_VERIFICATION_RECORDS = 'okf_verification_records';
export const COLLECTION_OKF_REVOCATION_EVENTS = 'okf_revocation_events';
export const COLLECTION_OKF_REVOCATION_ARCHIVE = 'okf_revocation_events_archive';
export const COLLECTION_OKF_ARTIFACT_POLICIES = 'okf_artifact_policies';
export const COLLECTION_OKF_VERIFICATION_ATTESTATIONS = 'okf_verification_attestations';
export const COLLECTION_OKF_VERIFIER_ROLES = 'okf_verifier_roles';
export const COLLECTION_TURN_TRANSCRIPTS = 'turn_transcripts';
export const COLLECTION_KNOWLEDGE_GAPS = 'knowledge_gaps';

export interface KnowledgeGapRecord {
  _id?: any;
  tenantId: string;
  tenant?: string;
  environmentId?: string;
  topic: string;
  toolName: string;
  conversationId: string;
  recordedAt: Date;
  time?: string;
  createdAt?: Date;
  metadata?: Record<string, unknown>;
}

export interface TurnTranscriptRecord {
  _id?: any;
  tenantId: string;
  environmentId: string;
  workspaceId: string;
  turnId: string;
  sessionId?: string;
  customerMessage: string;
  assistantReply: string;
  agentId?: string;
  timestamps: {
    receivedAt: string;
    completedAt: string;
  };
  retentionExpiresAt?: Date;
  metadata?: Record<string, unknown>;
  /** The turn as messages of typed blocks (see the runtime's conversation thread); older records have none and are read from the two strings. */
  thread?: Array<Record<string, unknown>>;
  createdAt: Date;
}

export interface ToolApprovalRecord {
  _id?: any;
  tenantId: string;
  environmentId: EnvironmentId;
  workspaceId: string;
  approvalRequestId: string;
  approvalId?: string;
  capabilityId?: string;
  toolId: string;
  inputHash: string;
  requestedPayload?: Record<string, any>;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'consumed';
  requestedBy?: string;
  requestedAt: Date;
  expiresAt: Date;
  reviewedBy?: string;
  reviewedAt?: Date;
  reason?: string;
  consumedAt?: Date;

  // Immutable context bindings
  sessionId: string;
  stageId: string;
  packVersionId: string;
  principalId: string;
  principalRole: string;

  // Execution & event bindings
  executionReference: string;
  eventId?: string;
  consumedByEventId?: string;
}

export interface OutboxEventRecord {
  _id?: any;
  eventId: string;
  tenantId: string;
  environmentId: EnvironmentId;
  eventType: string;
  workspaceId?: string;
  sessionId?: string;
  toolId?: string;
  packVersionId?: string;
  approvalId?: string;
  executionReference?: string;
  payload: any;
  status: 'pending' | 'leased' | 'published' | 'failed' | 'dead_letter' | 'resolved';
  attempts: number;
  maxAttempts?: number;
  leasedBy?: string;
  leaseExpiresAt?: Date;
  nextAttemptAt?: Date;
  createdAt: Date;
  publishedAt?: Date;
  error?: string;
  resolutionNote?: string;
  resolvedAt?: Date;
}

export interface NotificationDeliveryRecord {
  _id?: any;
  deliveryId: string;
  tenantId: string;
  environmentId?: EnvironmentId;
  eventId: string;
  channel: 'email' | 'webhook';
  provider?: 'sendgrid' | 'resend' | 'webhook' | 'smtp' | string;
  recipient: string;
  routingDecision?: {
    channel: 'email' | 'webhook';
    provider?: string;
    recipient: string;
    reason?: string;
  };
  templateId?: string;
  templateVersion?: string;
  status: 'delivered' | 'failed' | 'retrying' | 'bounced' | 'opened' | 'clicked' | 'dropped' | 'sent' | 'processed' | 'accepted';
  attempts: number;
  maxAttempts: number;
  providerDeliveryId?: string;
  deduplicationKey?: string;
  retrySchedule?: {
    nextAttemptAt?: Date;
    backoffMs: number;
    maxRetries: number;
  };
  payload?: any;
  metadata?: Record<string, any>;
  error?: string;
  deliveredAt?: Date;
  nextAttemptAt?: Date;
  createdAt: Date;
}

export interface NotificationSuppressionRecord {
  _id?: any;
  tenantId: string;
  environmentId: EnvironmentId;
  recipient: string;
  channel: 'email' | 'webhook';
  reason: 'bounce' | 'complaint' | 'unsubscribe' | 'suppression';
  provider: string;
  providerDeliveryId?: string;
  createdAt: Date;
  updatedAt?: Date;
  metadata?: Record<string, any>;
}

// Enterprise Release Concepts
export type TrafficPolicy = 'migrated' | 'canary' | 'unmigrated' | 'rollback';

export interface ReleaseActivationRecord {
  _id?: any;
  tenantId: string;
  environmentId: EnvironmentId;
  status: TrafficPolicy;
  approvedReleaseChecksum: string;
  approvedReleaseVersion: string;
  canaryPercentage?: number; // 0 - 100
  revision: number;
  approvedBy: string;
  promotedAt: Date;
  rollbackTargetVersion?: string;
  notes?: string;
  updatedAt: Date;
}

export interface ReleaseActivationAuditLogRecord {
  _id?: any;
  tenantId: string;
  environmentId: EnvironmentId;
  previousStatus: string;
  newStatus: string;
  previousRevision: number;
  newRevision: number;
  approvedReleaseVersion: string;
  approvedReleaseChecksum: string;
  canaryPercentage?: number;
  approvedBy: string;
  notes?: string;
  timestamp: Date;
}

export interface GatewayAssertionNonceRecord {
  _id?: any;
  jti: string;
  tenantId: string;
  environmentId: string;
  expiresAt: Date;
  claimedAt: Date;
}

export type AnalyticsCategory =
  | 'journey'
  | 'model'
  | 'tool'
  | 'approval'
  | 'notification'
  | 'connector';

export interface AnalyticsEventRecord {
  _id?: any;
  eventId: string;
  tenantId: string;
  environmentId: EnvironmentId;
  projectId?: string;
  teamId?: string;
  workspaceId?: string;
  sessionId?: string;
  category: AnalyticsCategory;
  eventName: string;
  timestamp: Date;
  stageId?: string;
  fromStage?: string;
  toStage?: string;
  durationMs?: number;
  tokens?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  costUsd?: number;
  modelId?: string;
  provider?: string;
  toolId?: string;
  status: 'success' | 'failure' | 'pending' | 'timeout' | 'rejected' | 'completed';
  errorCode?: string;
  errorMessage?: string;
  packId?: string;
  packVersionId?: string;
  principalId?: string;
  principalRole?: string;
  metadata?: Record<string, any>;
}

export interface CustomReportDefinition {
  _id?: any;
  reportId: string;
  tenantId: string;
  name: string;
  description?: string;
  filters: {
    startDate?: string;
    endDate?: string;
    environmentId?: EnvironmentId;
    projectId?: string;
    teamId?: string;
    workspaceId?: string;
    stages?: string[];
    tools?: string[];
    models?: string[];
    status?: string[];
  };
  metrics: string[];
  groupBy?: string[];
  schedule?: {
    cron?: string;
    enabled: boolean;
    recipients: string[];
    lastRunAt?: Date;
    nextRunAt?: Date;
  };
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
}

export interface AnalyticsAlertDefinition {
  _id?: any;
  alertId: string;
  tenantId: string;
  name: string;
  metric: string;
  condition: 'gt' | 'lt' | 'eq' | 'gte' | 'lte';
  threshold: number;
  windowMinutes: number;
  recipients: string[];
  enabled: boolean;
  lastTriggeredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
}

export interface AnalyticsAuditLogRecord {
  _id?: any;
  logId: string;
  tenantId: string;
  action: 'report_created' | 'report_executed' | 'report_exported' | 'alert_created' | 'alert_triggered' | 'retention_purged';
  actorId: string;
  actorRole: string;
  targetId?: string;
  details?: Record<string, any>;
  timestamp: Date;
}
