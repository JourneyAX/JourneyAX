/** One observable step in the reasoning trace (surfaced to the right-hand panel). */
export interface TraceEntry {
  step: string;
  detail: string;
  data?: unknown;
}

export interface ChatRequest {
  message?: string;
  messages?: any[];
  state?: {
    phase?: string;
    bom?: any[];
    recommendedProducts?: any[];
    finish?: string;
    qty?: number;
  };
  tenantId?: string;
  sessionId?: string;
  customerId?: string;
  /** The earlier message this one continues from (try again, edit); see the runtime's conversation thread. */
  parentMessageId?: string;
  /** Who the gateway says is asking (role and staff groups); set by the server from the signed assertion, never from the body. */
  verifiedIdentity?: { sub: string; role: string; groups: string[] };
  /** Connectors the person switched off for this chat; they can only narrow what the pack allows. */
  disabledConnectors?: string[];
  readOnly?: boolean;
  imageBase64?: string;
  imageUrl?: string;
  idempotencyKey?: string;
  turnId?: string;
  correlationId?: string;
  workspaceId?: string;
  projectId?: string;
  journeyId?: string;
  environment?: string;
  environmentId?: string;
  customerEvent?: unknown;
  customer_event?: unknown;
  agentId?: string;
}

export interface ChatResponse {
  message: any;
  conversation: any[];
  uiActions: { name: string; arguments: any }[];
  sessionId: string;
  trace?: TraceEntry[];
}
