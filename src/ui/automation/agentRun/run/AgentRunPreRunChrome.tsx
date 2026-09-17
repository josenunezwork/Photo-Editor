import type { ReviewedProcedureV3RunPresentation } from '@/automationRuntime/reviewedProcedureV3RunCoordinator';
import type { AgentAuthorityProfileId } from '@/lib/automation/agent/trust/agentAuthorityProfile';

import { AgentAuthorityProfileNotice } from '@/ui/automation/agentRun/workspace/AgentAuthorityProfileNotice';
import { AGENT_PROJECT_L_EXECUTION_ROUTE_COPY } from '@/ui/automation/agentRun/workspace/copy';
import { ReviewedProcedureRecoveryNotice } from '@/ui/automation/agentRun/autopilot/steps/ReviewedProcedureRecoveryNotice';

interface AgentRunPreRunChromeProps {
  readonly authorityProfile: AgentAuthorityProfileId;
  readonly presentation: 'boxed' | 'workspace';
  readonly procedureRecoveryBusy: boolean;
  readonly procedureRunPresentation: ReviewedProcedureV3RunPresentation;
  readonly revertDetachedProcedure: () => Promise<void>;
  readonly statusCode: string;
}

/**
 * The pre-run chrome: the procedure recovery notice, the authority-profile
 * notice, and the Project L route notice.
 *
 * OAS M4c (ADR 0088, ruling 5c) — the Interactive Run / Reviewed Procedure
 * tabs and the procedure tab mount used to render here. A step list is now
 * opened from the prompt (the intake's Steps host, M3's route), so there is
 * one surface and nothing to switch between; `procedure-m` is declared by an
 * admitted step list at the one minting site, never chosen from a control.
 */
export function AgentRunPreRunChrome({
  authorityProfile,
  presentation,
  procedureRecoveryBusy,
  procedureRunPresentation,
  revertDetachedProcedure,
  statusCode,
}: AgentRunPreRunChromeProps) {
  return (
    <div
      /*
        OAS M6 (root's review, finding 8) — `empty:hidden` is load-bearing:
        with no recovery notice, no profile notice and no Project L route this
        block is empty, and its padding and rule were the blank band between
        the header and the intake. Same rule as the region body.
      */
      className={
        presentation === 'workspace'
          ? 'flex flex-col gap-3 border-b border-border p-4 empty:hidden'
          : 'contents'
      }
    >
      <ReviewedProcedureRecoveryNotice
        busy={procedureRecoveryBusy}
        onRevert={() => void revertDetachedProcedure()}
        presentation={procedureRunPresentation}
      />
      <AgentAuthorityProfileNotice
        authorityProfile={authorityProfile}
        statusCode={statusCode}
      />
      {authorityProfile === 'project-l' ? (
        <section
          aria-label="Project L authority profile"
          className="mt-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary"
          role="status"
        >
          {AGENT_PROJECT_L_EXECUTION_ROUTE_COPY}
        </section>
      ) : null}
    </div>
  );
}
