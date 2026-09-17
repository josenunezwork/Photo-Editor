import type { AgentAuthorityProfileId } from '@/lib/automation/agent/trust/agentAuthorityProfile';

import {
  ReviewedProcedureWorkspace,
  type ReviewedProcedureExecutionLease,
} from '@/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace';
import type { AgentExecutionOwner, AgentWorkspaceMode } from '@/ui/automation/agentRun/workspace/types';

type ReviewedProcedureWorkspaceMountProps = Readonly<{
  acquireExecutionLease: () => ReviewedProcedureExecutionLease | null;
  authorityProfile: AgentAuthorityProfileId;
  executionAvailable: boolean;
  executionOwner: AgentExecutionOwner;
  workspaceMode: AgentWorkspaceMode;
}>;

/**
 * Keeps the inactive Procedure tab mounted while the Gemini workspace is active.
 *
 * This is the only mount of the reviewed-procedure surface in the app. It
 * renders `ReviewedProcedureWorkspace`, the shared import/admission shell,
 * which then dispatches to the V1, V2 or V3 runner by admitted version —
 * `ReviewedProcedureWorkspaceV3.tsx` has no separate mount and is not a rival
 * copy of the shell. The `procedure-m` gate is the authority profile whose
 * surface is `reviewed-procedure-v3`, not a version switch.
 */
export function ReviewedProcedureWorkspaceMount({
  acquireExecutionLease,
  authorityProfile,
  executionAvailable,
  executionOwner,
  workspaceMode,
}: ReviewedProcedureWorkspaceMountProps) {
  const active =
    workspaceMode === 'procedure' && authorityProfile === 'procedure-m';

  return (
    <div
      aria-hidden={!active}
      aria-labelledby="agent-run-procedure-tab"
      {...(active ? {} : { inert: '' })}
      hidden={!active}
      id="agent-run-procedure-workspace"
      role="tabpanel"
    >
      <ReviewedProcedureWorkspace
        acquireExecutionLease={acquireExecutionLease}
        executionAvailable={executionAvailable && executionOwner !== 'gemini'}
      />
    </div>
  );
}
