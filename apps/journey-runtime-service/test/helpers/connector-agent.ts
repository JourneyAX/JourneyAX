import { ModelGateway, type AgentExecutionRequest } from '../../src/kernel/model.gateway';

export type Step = (req: AgentExecutionRequest, round: number) => { content?: string; toolCalls?: Array<{ id: string; name: string; arguments: Record<string, any> }> };
export const call = (id: string, name: string, args: Record<string, any>) => ({ id, name, arguments: args });
export const tools = (req: AgentExecutionRequest) => (req.tools ?? []).map((t) => t.name);

/** Snapshot each model request and record a tool result once even when history is replayed. */
export function scriptedConnectorModel(steps: Step[]) {
  const model = new ModelGateway();
  const requests: AgentExecutionRequest[] = [];
  const toolResults: any[] = [];
  let round = 0;
  model.mockAgentExecutor = async (req, onDelta) => {
    requests.push(JSON.parse(JSON.stringify(req)));
    for (const message of req.messages) {
      if (message.role !== 'tool' || toolResults.some(result => result.id === message.tool_call_id)) continue;
      toolResults.push({ id: message.tool_call_id, name: message.name, body: JSON.parse(String(message.content)) });
    }
    const out = steps[Math.min(round, steps.length - 1)](req, round++);
    if (out.content) onDelta?.(out.content);
    return { content: out.content ?? '', toolCalls: out.toolCalls ?? [] };
  };
  return { model, requests, toolResults };
}
