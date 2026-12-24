import { Db } from 'mongodb';
import { randomUUID, createHmac, createHash } from 'crypto';
import {
  COLLECTION_NOTIFICATION_DELIVERIES,
  COLLECTION_NOTIFICATION_SUPPRESSIONS,
  NotificationDeliveryRecord,
  NotificationSuppressionRecord,
  EnvironmentId,
} from './types';

export class NotificationRateLimitError extends Error {
  constructor(public tenantId: string, public currentCount: number, public limitPerHour: number) {
    super(`Rate limit exceeded for tenant '${tenantId}': ${currentCount} / ${limitPerHour} emails sent in the last hour`);
    this.name = 'NotificationRateLimitError';
  }
}

export interface EmailChannelConfig {
  enabled: boolean;
  provider?: 'sendgrid' | 'resend';
  apiKeyRef?: string;
  fromEmail?: string;
  fromName?: string;
  defaultRecipients?: string[];
  templateIds?: Record<string, string>;
  templateVersions?: Record<string, string>;
  rateLimitPerHour?: number;
}

export interface WebhookChannelConfig {
  enabled: boolean;
  url: string;
  secretRef?: string;
  events?: string[];
}

export interface NotificationChannelSettings {
  email?: EmailChannelConfig;
  webhook?: WebhookChannelConfig;
}

export interface NotificationDispatchResult {
  success: boolean;
  deliveries: {
    deliveryId: string;
    channel: 'email' | 'webhook';
    provider?: string;
    recipient: string;
    status: 'delivered' | 'failed' | 'retrying' | 'bounced' | 'opened' | 'clicked' | 'dropped';
    error?: string;
    providerDeliveryId?: string;
    deduplicationKey?: string;
  }[];
}

export class NotificationDispatcher {
  constructor(private db: Db) {}

  /**
   * Resolves a secret reference strictly scoped by tenantId + environmentId + secretRef.
   * Cross-tenant and cross-environment lookups are strictly prohibited.
   */
  async resolveSecret(
    tenantId: string,
    environmentId: string,
    secretRef?: string
  ): Promise<string | null> {
    if (!secretRef || !tenantId || !environmentId) return null;
    try {
      const doc = await this.db.collection('tenant_secrets').findOne({
        tenantId,
        environmentId,
        secretRef,
      });
      return doc?.value || null;
    } catch {
      return null;
    }
  }

  /**
   * Checks whether a recipient is actively suppressed for the given tenant and environment.
   */
  async isSuppressed(
    tenantId: string,
    environmentId: EnvironmentId,
    recipient: string
  ): Promise<boolean> {
    try {
      const found = await this.db
        .collection<NotificationSuppressionRecord>(COLLECTION_NOTIFICATION_SUPPRESSIONS)
        .findOne({
          tenantId,
          environmentId,
          recipient: recipient.toLowerCase().trim(),
        });
      return !!found;
    } catch {
      return false;
    }
  }

  /**
   * Enforces sliding-window rate limit on outbound notifications per tenant.
   */
  async checkRateLimit(tenantId: string, limitPerHour = 100): Promise<void> {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const count = await this.db
      .collection<NotificationDeliveryRecord>(COLLECTION_NOTIFICATION_DELIVERIES)
      .countDocuments({
        tenantId,
        createdAt: { $gte: oneHourAgo },
        status: { $in: ['delivered', 'retrying'] },
      });

    if (count >= limitPerHour) {
      throw new NotificationRateLimitError(tenantId, count, limitPerHour);
    }
  }

  /**
   * Dispatches a durable notification across configured channels with delivery auditing and retries.
   */
  async dispatch(
    tenantId: string,
    eventId: string,
    payload: any,
    channelsConfig?: NotificationChannelSettings,
    options: { environmentId?: EnvironmentId; recipients?: string[] } = {}
  ): Promise<NotificationDispatchResult> {
    const deliveries: NotificationDispatchResult['deliveries'] = [];
    const envId: EnvironmentId = options.environmentId || 'production';

    // ── 1. Dispatch Email ────────────────────────────────────────────────
    const emailConfig = channelsConfig?.email;
    if (emailConfig && emailConfig.enabled) {
      const limit = emailConfig.rateLimitPerHour || 100;
      await this.checkRateLimit(tenantId, limit);

      const recipients =
        options.recipients && options.recipients.length > 0
          ? options.recipients
          : emailConfig.defaultRecipients && emailConfig.defaultRecipients.length > 0
          ? emailConfig.defaultRecipients
          : [];

      const provider = emailConfig.provider || 'sendgrid';

      if (recipients.length === 0) {
        const deliveryId = `deliv_${randomUUID()}`;
        const errorMsg = `No recipients configured for email notification on event '${eventId}' for tenant '${tenantId}'`;
        const deliveryRecord: NotificationDeliveryRecord = {
          deliveryId,
          tenantId,
          environmentId: envId,
          eventId,
          channel: 'email',
          provider,
          recipient: '',
          routingDecision: {
            channel: 'email',
            provider,
            recipient: '',
            reason: 'No recipients configured',
          },
          status: 'failed',
          attempts: 1,
          maxAttempts: 3,
          error: errorMsg,
          createdAt: new Date(),
        };
        await this.db
          .collection<NotificationDeliveryRecord>(COLLECTION_NOTIFICATION_DELIVERIES)
          .insertOne(deliveryRecord);

        deliveries.push({
          deliveryId,
          channel: 'email',
          provider,
          recipient: '',
          status: 'failed',
          error: errorMsg,
        });
      }

      // Tenant-scoped secret resolution ONLY. No raw apiKey and no global env fallbacks.
      let effectiveApiKey: string | null = null;
      if (emailConfig.apiKeyRef) {
        effectiveApiKey = await this.resolveSecret(tenantId, envId, emailConfig.apiKeyRef);
      }

      for (const recipient of recipients) {
        const deliveryId = `deliv_${randomUUID()}`;
        const templateId = emailConfig.templateIds?.[eventId];
        const templateVersion = emailConfig.templateVersions?.[eventId] || '1.0.0';

        const deduplicationKey = createHash('sha256')
          .update(`${tenantId}:${envId}:${eventId}:${recipient.toLowerCase().trim()}:${JSON.stringify(payload)}`)
          .digest('hex');

        const routingDecision = {
          channel: 'email' as const,
          provider,
          recipient,
          reason: `Configured email channel via ${provider}`,
        };

        const retrySchedule = {
          nextAttemptAt: new Date(Date.now() + 60000),
          backoffMs: 60000,
          maxRetries: 3,
        };

        let status: NotificationDeliveryRecord['status'] = 'failed';
        let errorMsg: string | undefined;
        let providerDeliveryId: string | undefined;

        // Check suppression list first
        const suppressed = await this.isSuppressed(tenantId, envId, recipient);
        if (suppressed) {
          status = 'failed';
          errorMsg = `Recipient '${recipient}' is actively suppressed for tenant '${tenantId}'`;
        } else if (provider !== 'sendgrid' && provider !== 'resend') {
          errorMsg = 'Unsupported email provider';
        } else if (!effectiveApiKey) {
          // Strictly fail-closed when tenant secret reference is missing or unresolved
          status = 'failed';
          errorMsg = `${provider} API key not configured: no valid tenant secret found for '${emailConfig.apiKeyRef || 'unspecified'}' in tenant_secrets for tenant '${tenantId}'`;
        } else {
          try {
            if (provider === 'resend') {
              const res = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${effectiveApiKey}`,
                },
                body: JSON.stringify({
                  from: `${emailConfig.fromName || 'JourneyAX Alerts'} <${emailConfig.fromEmail || 'alerts@journeyax.com'}>`,
                  to: [recipient],
                  subject: `[JourneyAX] Alert: ${eventId} on ${tenantId}`,
                  html: `<p><strong>Alert for ${eventId}</strong></p><pre>${JSON.stringify(payload, null, 2)}</pre>`,
                }),
              });

              if (res.ok || res.status === 200 || res.status === 201) {
                status = 'delivered';
                const resData: any = await res.json().catch(() => ({}));
                providerDeliveryId = resData.id || `resend_${randomUUID()}`;
              } else {
                const resText = await res.text();
                throw new Error(`Resend API returned status ${res.status}: ${resText}`);
              }
            } else {
              // SendGrid
              const mailBody: any = {
                personalizations: [
                  {
                    to: [{ email: recipient }],
                    dynamic_template_data: {
                      tenantId,
                      eventId,
                      ...payload,
                    },
                  },
                ],
                from: {
                  email: emailConfig.fromEmail || 'alerts@journeyax.com',
                  name: emailConfig.fromName || 'JourneyAX Alerts',
                },
              };

              if (templateId) {
                mailBody.template_id = templateId;
              } else {
                mailBody.subject = `[JourneyAX] Alert: ${eventId} on ${tenantId}`;
                mailBody.content = [
                  {
                    type: 'text/plain',
                    value: `Alert for ${eventId}:\n\n${JSON.stringify(payload, null, 2)}`,
                  },
                ];
              }

              const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${effectiveApiKey}`,
                },
                body: JSON.stringify(mailBody),
              });

              if (response.ok || response.status === 202) {
                status = 'delivered';
                providerDeliveryId = `sg_${randomUUID()}`;
              } else {
                const resText = await response.text();
                throw new Error(`SendGrid API returned status ${response.status}: ${resText}`);
              }
            }
          } catch (err: any) {
            status = 'failed';
            errorMsg = err.message || `${provider} email delivery failure`;
          }
        }

        const deliveryRecord: NotificationDeliveryRecord = {
          deliveryId,
          tenantId,
          environmentId: envId,
          eventId,
          channel: 'email',
          provider,
          recipient,
          routingDecision,
          templateId,
          templateVersion,
          status,
          attempts: 1,
          maxAttempts: 3,
          providerDeliveryId,
          deduplicationKey,
          retrySchedule,
          payload,
          metadata: {
            apiKeyRef: emailConfig.apiKeyRef,
          },
          error: errorMsg,
          deliveredAt: status === 'delivered' ? new Date() : undefined,
          createdAt: new Date(),
        };

        await this.db
          .collection<NotificationDeliveryRecord>(COLLECTION_NOTIFICATION_DELIVERIES)
          .insertOne(deliveryRecord);

        deliveries.push({
          deliveryId,
          channel: 'email',
          provider,
          recipient,
          status,
          error: errorMsg,
          providerDeliveryId,
          deduplicationKey,
        });
      }
    }

    // ── 2. Dispatch Webhook ──────────────────────────────────────────────
    const webhookConfig = channelsConfig?.webhook;
    if (webhookConfig && webhookConfig.enabled && webhookConfig.url) {
      const deliveryId = `deliv_${randomUUID()}`;
      let status: 'delivered' | 'failed' | 'retrying' = 'failed';
      let errorMsg: string | undefined;

      const deduplicationKey = createHash('sha256')
        .update(`${tenantId}:${envId}:${eventId}:${webhookConfig.url}:${JSON.stringify(payload)}`)
        .digest('hex');

      const routingDecision = {
        channel: 'webhook' as const,
        provider: 'webhook',
        recipient: webhookConfig.url,
        reason: 'Configured webhook notification channel',
      };

      const retrySchedule = {
        nextAttemptAt: new Date(Date.now() + 60000),
        backoffMs: 60000,
        maxRetries: 3,
      };

      try {
        const bodyStr = JSON.stringify({
          tenantId,
          eventId,
          environmentId: envId,
          timestamp: new Date().toISOString(),
          payload,
        });

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'User-Agent': 'JourneyAX-Notifier/1.0',
        };

        if (!webhookConfig.secretRef || webhookConfig.secretRef.trim() === '') {
          throw new Error(`Outbound webhook requires secretRef for HMAC signing: missing secretRef for tenant '${tenantId}'`);
        }
        const secret = await this.resolveSecret(tenantId, envId, webhookConfig.secretRef);
        if (!secret) {
          throw new Error(
            `Outbound webhook signing secret '${webhookConfig.secretRef}' could not be resolved from tenant_secrets for tenant '${tenantId}'`
          );
        }

        const hmac = createHmac('sha256', secret);
        hmac.update(bodyStr);
        headers['x-journeyax-signature'] = `sha256=${hmac.digest('hex')}`;

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
          const response = await fetch(webhookConfig.url, {
            method: 'POST',
            headers,
            body: bodyStr,
            signal: controller.signal,
          });

          if (!response.ok) {
            throw new Error(`Webhook target responded with status ${response.status}`);
          }
          status = 'delivered';
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        status = 'failed';
        errorMsg = err.message || 'Webhook post failure';
      }

      const deliveryRecord: NotificationDeliveryRecord = {
        deliveryId,
        tenantId,
        environmentId: envId,
        eventId,
        channel: 'webhook',
        provider: 'webhook',
        recipient: webhookConfig.url,
        routingDecision,
        status,
        attempts: 1,
        maxAttempts: 3,
        deduplicationKey,
        retrySchedule,
        payload,
        metadata: {
          secretRef: webhookConfig.secretRef,
        },
        error: errorMsg,
        deliveredAt: status === 'delivered' ? new Date() : undefined,
        createdAt: new Date(),
      };

      await this.db
        .collection<NotificationDeliveryRecord>(COLLECTION_NOTIFICATION_DELIVERIES)
        .insertOne(deliveryRecord);

      deliveries.push({
        deliveryId,
        channel: 'webhook',
        recipient: webhookConfig.url,
        status,
        error: errorMsg,
        deduplicationKey,
      });
    }

    const allSuccessful = deliveries.length > 0 && deliveries.every((d) => d.status === 'delivered');
    return {
      success: allSuccessful,
      deliveries,
    };
  }

  /**
   * Retrieves recent notification delivery audit logs.
   */
  async listDeliveries(tenantId: string, limit = 50): Promise<NotificationDeliveryRecord[]> {
    const col = this.db.collection<NotificationDeliveryRecord>(COLLECTION_NOTIFICATION_DELIVERIES);
    return col
      .find({ tenantId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
  }
}
