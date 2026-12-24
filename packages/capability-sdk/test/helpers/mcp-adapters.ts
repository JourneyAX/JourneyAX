import type { McpServerDirectory } from '../../src/mcp/directory';
import type { JsonRpcNotification, JsonRpcRequest, JsonRpcResponse, McpRequestMeta, McpSendOptions, McpTransport } from '../../src/mcp/types';

export class StaticMcpServerDirectory implements McpServerDirectory {
  constructor(private readonly servers: Record<string, string>) {}
  resolve(serverName: string) {
    const url = this.servers[serverName];
    return url ? { url } : undefined;
  }
}

/** Calls a function instead of the network: for isolated tests. */
export class InProcessMcpTransport implements McpTransport {
  sessionId?: string;
  constructor(private readonly handle: (message: JsonRpcRequest | JsonRpcNotification, meta: McpRequestMeta) => Promise<JsonRpcResponse | undefined> | JsonRpcResponse | undefined) {}
  resetSession(): void {}
  async send(message: JsonRpcRequest | JsonRpcNotification, { meta }: McpSendOptions): Promise<JsonRpcResponse | undefined> {
    return this.handle(message, meta);
  }
  async close(): Promise<void> {}
}
