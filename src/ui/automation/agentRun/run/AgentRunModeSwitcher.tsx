import type { KeyboardEvent, Ref } from 'react';

import type { AgentAuthorityProfileId } from '@/lib/automation/agent/trust/agentAuthorityProfile';

import { AgentRunModeTab, AgentRunModeTabList } from './AgentRunHeaderControls';
import {
  AGENT_PROJECT_L_EXECUTION_ROUTE_COPY,
  AGENT_RUN_MODE_LEASE_AUTHORITY_COPY,
} from '@/ui/automation/agentRun/workspace/copy';
import type {
  AgentExecutionOwner,
  AgentWorkspaceMode,
} from '@/ui/automation/agentRun/workspace/types';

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
    <>
      <AgentRunModeTabList ariaLabel="Agent automation mode">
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
      {/* F6-3 — the reason a mode is greyed out, delivered to somebody.
          It used to sit `sr-only` INSIDE the tablist, attached only as the
          disabled tab's `aria-describedby`. Three failures at once: a sighted
          operator saw a dimmed tab with no reason anywhere on screen; the tab is
          natively `disabled` with `tabIndex={-1}` when unselected, so it never
          takes focus and the description was never read out either; and a bare
          `<p>` is not a tab, where `role="tablist"` expects only tabs among its
          owned children. It is now a sibling directly beneath the control, in the
          surface's ordinary metadata treatment, and it renders only while a lease
          is actually held — the same condition that disables a tab. The id and
          both `describedBy` wirings are unchanged, so the relationship an
          assistive reader follows is exactly the one that shipped. */}
      {executionOwner !== null ? (
        <p className="mt-1 text-[11px] leading-4 text-secondary" id="agent-run-mode-lease-reason">
          {AGENT_RUN_MODE_LEASE_AUTHORITY_COPY}
        </p>
      ) : null}
    </>
  ) : (
    <section
      aria-label="Project L authority profile"
      className="mt-2 rounded border border-border bg-panel p-2 text-[11px] leading-4 text-secondary"
      role="status"
    >
      {AGENT_PROJECT_L_EXECUTION_ROUTE_COPY}
    </section>
  );
}
