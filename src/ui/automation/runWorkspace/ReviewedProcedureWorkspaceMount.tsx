import type { AgentAuthorityProfileId } from "@/lib/automation/agent/agentAuthorityProfile";

import {
  ReviewedProcedureWorkspace,
  type ReviewedProcedureExecutionLease,
} from "../ReviewedProcedureWorkspace";
import type { AgentExecutionOwner, AgentWorkspaceMode } from "./types";

type ReviewedProcedureWorkspaceMountProps = Readonly<{
  acquireExecutionLease: () => ReviewedProcedureExecutionLease | null;
  authorityProfile: AgentAuthorityProfileId;
  executionAvailable: boolean;
  executionOwner: AgentExecutionOwner;
  workspaceMode: AgentWorkspaceMode;
}>;

/** Keeps the inactive Procedure tab mounted while the Gemini workspace is active. */
export function ReviewedProcedureWorkspaceMount({
  acquireExecutionLease,
  authorityProfile,
  executionAvailable,
  executionOwner,
  workspaceMode,
}: ReviewedProcedureWorkspaceMountProps) {
  const active =
    workspaceMode === "procedure" && authorityProfile === "procedure-m";

  return (
    <div
      aria-hidden={!active}
      aria-labelledby="agent-run-procedure-tab"
      {...(active ? {} : { inert: "" })}
      hidden={!active}
      id="agent-run-procedure-workspace"
      role="tabpanel"
    >
      <ReviewedProcedureWorkspace
        acquireExecutionLease={acquireExecutionLease}
        executionAvailable={executionAvailable && executionOwner !== "gemini"}
      />
    </div>
  );
}
