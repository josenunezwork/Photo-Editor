import type { KeyboardEvent } from 'react';

import type { ReviewedProcedureV3RunPresentation } from '@/automationRuntime/reviewedProcedureV3RunCoordinator';
import type { AgentAuthorityProfileId } from '@/lib/automation/agent/trust/agentAuthorityProfile';

import type {
  AgentRunFocusTarget,
} from '@/ui/automation/agentRun/AgentRunWorkspace';
import type { ReviewedProcedureExecutionLease } from '@/ui/automation/agentRun/autopilot/steps/ReviewedProcedureWorkspace';
import { AgentAuthorityProfileNotice } from '@/ui/automation/agentRun/workspace/AgentAuthorityProfileNotice';
import { AgentRunModeSwitcher } from './AgentRunModeSwitcher';
import type { FocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';
import { ReviewedProcedureRecoveryNotice } from '@/ui/automation/agentRun/autopilot/steps/ReviewedProcedureRecoveryNotice';
import { ReviewedProcedureWorkspaceMount } from '@/ui/automation/agentRun/reviewed/ReviewedProcedureWorkspaceMount';
import type { AgentExecutionOwner, AgentWorkspaceMode } from '@/ui/automation/agentRun/workspace/types';

interface AgentRunPreRunChromeProps {
  readonly acquireProcedureExecutionLease: () => ReviewedProcedureExecutionLease | null;
  readonly authorityProfile: AgentAuthorityProfileId;
  readonly executionAvailable: boolean;
  readonly executionOwner: AgentExecutionOwner;
  readonly focus: FocusHandoffs<AgentRunFocusTarget>;
  readonly onWorkspaceTabKeyDown: (
    event: KeyboardEvent<HTMLButtonElement>,
  ) => void;
  readonly presentation: 'boxed' | 'workspace';
  readonly procedureRecoveryBusy: boolean;
  readonly procedureRunPresentation: ReviewedProcedureV3RunPresentation;
  readonly revertDetachedProcedure: () => Promise<void>;
  readonly selectWorkspaceTab: (next: AgentWorkspaceMode) => void;
  readonly statusCode: string;
  readonly workspaceMode: AgentWorkspaceMode;
}

export function AgentRunPreRunChrome({
  acquireProcedureExecutionLease,
  authorityProfile,
  executionAvailable,
  executionOwner,
  focus,
  onWorkspaceTabKeyDown,
  presentation,
  procedureRecoveryBusy,
  procedureRunPresentation,
  revertDetachedProcedure,
  selectWorkspaceTab,
  statusCode,
  workspaceMode,
}: AgentRunPreRunChromeProps) {
  return (
    <div
      className={
        presentation === 'workspace'
          ? 'flex flex-col gap-3 border-b border-border p-4'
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
      <AgentRunModeSwitcher
        authorityProfile={authorityProfile}
        executionOwner={executionOwner}
        geminiTabRef={focus.bind('geminiTab')}
        onKeyDown={onWorkspaceTabKeyDown}
        onSelectGemini={() => selectWorkspaceTab('gemini')}
        onSelectProcedure={() => selectWorkspaceTab('procedure')}
        procedureTabRef={focus.bind('procedureTab')}
        workspaceMode={workspaceMode}
      />
      <ReviewedProcedureWorkspaceMount
        acquireExecutionLease={acquireProcedureExecutionLease}
        authorityProfile={authorityProfile}
        executionAvailable={executionAvailable}
        executionOwner={executionOwner}
        workspaceMode={workspaceMode}
      />
    </div>
  );
}
