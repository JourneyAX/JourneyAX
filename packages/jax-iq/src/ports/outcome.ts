/**
 * The outcome of one connector call. A successful response may be truncated to the client's size cap.
 * A failure carries a reason and the connector message.
 */
export type ConnectorOutcome =
  | { ok: true; data: unknown; truncated: boolean; incomplete?: boolean; bytes: number }
  | { ok: false; kind: 'tool_error' | 'transport' | 'timeout' | 'not_configured' | 'protocol' | 'not_read_only'; code?: string; message: string };
