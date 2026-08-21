import type { KeyboardEvent, Ref } from 'react';

import type { AgentAuthorityProfileId } from '@/lib/automation/agent/agentAuthorityProfile';

import { AgentRunModeTab, AgentRunModeTabList } from './AgentRunHeaderControls';
import type {
  AgentExecutionOwner,
  AgentWorkspaceMode,
} from './types';

export interface AgentRunModeSwitcherProps {
  readonly authorityProfile: AgentAuthorityProfileId;
  readonly executionOwner: AgentExecutionOwner;
  readonly geminiTabRef: Ref<HTMLButtonElement>;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  readonly onSelectGemini: () => void;
  readonly onSelectProcedure: () => void;
  readonly procedureTabRef: Ref<HTMLButtonElement>;
  readonly workspaceMode: AgentWorkspaceMode;
}

/** The execution-mode tabs, or the Project L route notice. */
export function AgentRunModeSwitcher({
  authorityProfile,
  executionOwner,
  geminiTabRef,
  onKeyDown,
  onSelectGemini,
  onSelectProcedure,
  procedureTabRef,
  workspaceMode,
}: AgentRunModeSwitcherProps) {
  return authorityProfile !== 'project-l' ? (
    <AgentRunModeTabList ariaLabel="Agent automation mode">
      <p className="sr-only" id="agent-run-mode-lease-reason">
        The other automation mode is unavailable while the current action holds
        the shared execution lease.
      </p>
      <AgentRunModeTab
        buttonRef={geminiTabRef}
        controls="agent-run-gemini-workspace"
        describedBy={
          executionOwner === 'procedure'
            ? 'agent-run-mode-lease-reason'
            : undefined
        }
        disabled={executionOwner === 'procedure'}
        id="agent-run-gemini-tab"
        onClick={onSelectGemini}
        onKeyDown={onKeyDown}
        selected={workspaceMode === 'gemini'}
      >
        {/* The visible label names the MODE, not the vendor: every build
            says "Interactive Run". ADR 0024's keyless build runs this
            mode with the on-device local planner, and a configured
            companion build runs it with Gemini — the run-source
            disclosure and the header status pill carry that
            distinction, so a vendor name here would contradict the
            "On-device" pill for keyless users. The element id
            `agent-run-gemini-tab`, the `geminiTab` focus name, and the
            internal mode value "gemini" are wire/test identity, not
            user-facing copy, and deliberately stay unchanged. */}
        Interactive Run
      </AgentRunModeTab>
      <AgentRunModeTab
        buttonRef={procedureTabRef}
        controls="agent-run-procedure-workspace"
        describedBy={
          executionOwner === 'gemini'
            ? 'agent-run-mode-lease-reason'
            : undefined
        }
        disabled={executionOwner === 'gemini'}
        id="agent-run-procedure-tab"
        onClick={onSelectProcedure}
        onKeyDown={onKeyDown}
        selected={workspaceMode === 'procedure'}
      >
        Reviewed Procedure
      </AgentRunModeTab>
    </AgentRunModeTabList>
  ) : (
    <section
      aria-label="Project L authority profile"
      className="mt-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary"
      role="status"
    >
      Project L is a durable Jobs route. Interactive Gemini and Reviewed
      Procedure execution are unavailable here. Open Jobs to plan or monitor
      Batch Treatment.
    </section>
  );
}
