import { ApprovalStore } from '../approval/approval.store';
import { ExecutionContext } from '@journeyax/capability-sdk';
import { ToolApprovalRecord, EnvironmentId } from '@journeyax/database';

export class ApprovalService {
  constructor(private store = new ApprovalStore()) {}

  async createPending(
    toolId: string,
    input: unknown,
    ctx: ExecutionContext,
    ttlMs = 15 * 60_000
  ): Promise<ToolApprovalRecord> {
    return this.store.createPending(toolId, input, ctx, ttlMs);
  }

  async getApproval(approvalRequestId: string): Promise<ToolApprovalRecord | null> {
    return this.store.getApproval(approvalRequestId);
  }

  /** Spends an approval once, if it was given for this exact tool, input, session and principal and has not expired. */
  async consumeApproved(approvalRequestId: string, toolId: string, input: unknown, ctx: ExecutionContext): Promise<boolean> {
    return this.store.consumeApproved(approvalRequestId, toolId, input, ctx);
  }

  async decide(
    tenantId: string,
    environmentId: EnvironmentId,
    workspaceId: string,
    approvalRequestId: string,
    decision: 'approved' | 'rejected',
    decidedBy: string,
    reason?: string
  ): Promise<boolean> {
    const approvalRecord = await this.store.getApproval(approvalRequestId);
    if (!approvalRecord) {
      return false;
    }

    if (
      approvalRecord.tenantId !== tenantId ||
      approvalRecord.environmentId !== environmentId ||
      approvalRecord.workspaceId !== workspaceId
    ) {
      throw new Error(
        `[ApprovalService] Approval record '${approvalRequestId}' tenant/environment/workspace mismatch`
      );
    }

    if (approvalRecord.status !== 'pending') {
      return false;
    }

    // Fail closed if immutable bindings are missing
    if (
      !approvalRecord.sessionId ||
      !approvalRecord.stageId ||
      !approvalRecord.packVersionId ||
      !approvalRecord.principalId ||
      !approvalRecord.principalRole ||
      !approvalRecord.inputHash ||
      !approvalRecord.executionReference
    ) {
      throw new Error(
        `[ApprovalService] Cannot decide approval '${approvalRequestId}': missing mandatory immutable context bindings (sessionId, stageId, packVersionId, principalId, principalRole, inputHash, executionReference); failing closed`
      );
    }

    // A decision authorizes the matching native or MCP command. Consumption is atomic.
    return this.store.decide(tenantId, environmentId, workspaceId, approvalRequestId, decision, decidedBy, reason);
  }
}
