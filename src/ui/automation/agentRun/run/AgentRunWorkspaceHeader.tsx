import type { Ref } from 'react';
import { countNoun } from '@/lib/shell/copyFormat';

import { AGENT_CAPABILITY_CATALOG_SUMMARY_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import { AGENT_CAPABILITY_STARTERS_V1 } from '@/lib/automation/agent/capability/agentCapabilityStarters';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AgentOperationPolicySummaryV1 } from '@/lib/automation/agent/operation/agentOperationPolicy';

import {
  AgentRunHeaderDisclosure,
  AgentRunHeaderRail,
  AgentRunHeaderStatus,
} from './AgentRunHeaderControls';
import { AGENT_RUN_HEADER_SUMMARY_COPY } from '@/ui/automation/agentRun/workspace/copy';
import { GOAL_HELP_DISCLOSURE_ID } from '@/ui/automation/agentRun/workspace/GoalComposer';
import {
  KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_STARTERS_V1,
} from '@/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation';
import type { CompanionState } from '@/ui/automation/agentRun/workspace/types';

export interface AgentRunWorkspaceHeaderProps {
  readonly capabilityBrowserButtonRef: Ref<HTMLButtonElement>;
  readonly capabilityBrowserOpen: boolean;
  readonly companionState: CompanionState;
  readonly draftRunSource: AgentRunSourceV1;
  readonly localAiCompanionEnabled: boolean;
  readonly onExploreCapabilities: () => void;
  readonly onOpenOperationPolicy: () => void;
  readonly operationPolicyOpen: boolean;
  readonly operationPolicySummary: AgentOperationPolicySummaryV1;
  readonly operationPolicyUnreadable: boolean;
  readonly presentation: 'boxed' | 'workspace';
  readonly providerSourceOffered: boolean;
  readonly providerTransportKind: 'companion' | 'hosted' | null;
  readonly startersOpen: boolean;
}

/** The title, provider status, and two reference disclosures. */
export function AgentRunWorkspaceHeader({
  capabilityBrowserButtonRef,
  capabilityBrowserOpen,
  companionState,
  draftRunSource,
  localAiCompanionEnabled,
  onExploreCapabilities,
  onOpenOperationPolicy,
  operationPolicyOpen,
  operationPolicySummary,
  operationPolicyUnreadable,
  presentation,
  providerSourceOffered,
  providerTransportKind,
  startersOpen,
}: AgentRunWorkspaceHeaderProps) {
  return (
    <div
      className={
        presentation === 'workspace'
          ? 'flex items-start justify-between gap-3 border-b border-border p-4'
          : 'flex items-start justify-between gap-2'
      }
    >
      <div className="min-w-0">
        <h2 className="text-[12px] font-medium text-primary">Agent Run</h2>
        <p className="mt-0.5 text-[11px] leading-4 text-muted">
          {AGENT_RUN_HEADER_SUMMARY_COPY}
        </p>
      </div>
      {/* IMP31 item 13 — the header's four control idioms, harmonized.
          The rail speaks one language in three weights: the mode control
          below is the heaviest, these two dialog openers are the reference
          tier, and the status readout is an indicator with no control
          chrome at all. See `AgentRunHeaderControls.tsx`. */}
      <AgentRunHeaderRail
        status={
          // ADR 0029: a ready hosted transport gets an honest provider pill —
          // an "On-device" pill would contradict the hosted source it offers.
          providerTransportKind === 'hosted' ? (
            <AgentRunHeaderStatus
              ariaLabel="Gemini available through the hosted service"
              tone="ready"
            >
              Hosted Gemini Ready
            </AgentRunHeaderStatus>
          ) : localAiCompanionEnabled ? (
            <AgentRunHeaderStatus
              ariaLabel={
                companionState === 'ready'
                  ? 'Gemini companion connected'
                  : companionState === 'checking'
                    ? 'Checking Gemini companion'
                    : 'Gemini companion unavailable'
              }
              tone={
                companionState === 'ready'
                  ? 'ready'
                  : companionState === 'checking'
                    ? 'checking'
                    : 'attention'
              }
            >
              {companionState === 'ready'
                ? 'Gemini Ready'
                : companionState === 'checking'
                  ? 'Checking…'
                  : 'Gemini Offline'}
            </AgentRunHeaderStatus>
          ) : (
            <AgentRunHeaderStatus
              ariaLabel="Local planner runs on this device"
              tone="ready"
            >
              On-device
            </AgentRunHeaderStatus>
          )
        }
      >
        <AgentRunHeaderDisclosure
          ariaLabel={
            !providerSourceOffered
              ? `Explore Local Planner: ${countNoun(KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length, 'supported bounded edit')}, ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans, and ${KEYLESS_LOCAL_PLANNER_STARTERS_V1.length} drafting starters`
              : draftRunSource === 'local-planner'
                ? `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities. Local planner selected: ${countNoun(KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length, 'supported bounded edit')}, ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans, and ${KEYLESS_LOCAL_PLANNER_STARTERS_V1.length} drafting starters`
                : `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities: ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun} ready in Agent Run and ${AGENT_CAPABILITY_STARTERS_V1.length} guided starters`
          }
          buttonRef={capabilityBrowserButtonRef}
          controls={providerSourceOffered ? undefined : GOAL_HELP_DISCLOSURE_ID}
          detail={
            !providerSourceOffered
              ? `${countNoun(KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length, 'single edit')} · ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans`
              : draftRunSource === 'local-planner'
                ? `Local selected · ${countNoun(KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1.length, 'single edit')} · ${KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1.length} reviewed plans`
                : `${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun} ready · ${AGENT_CAPABILITY_STARTERS_V1.length} guided starters`
          }
          expanded={providerSourceOffered ? capabilityBrowserOpen : startersOpen}
          label={
            providerSourceOffered
              ? `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total} Capabilities`
              : 'Explore Local Planner'
          }
          onClick={onExploreCapabilities}
          popup={providerSourceOffered ? 'dialog' : false}
        />
        <AgentRunHeaderDisclosure
          ariaLabel={`Agent Operation Policy: ${operationPolicySummary.tightenedCount} of ${operationPolicySummary.totalCount} classes tightened`}
          detail={
            operationPolicyUnreadable
              ? 'Unreadable \u00b7 reviewing everything'
              : operationPolicySummary.tightenedCount === 0
                ? 'No classes tightened'
                : `${operationPolicySummary.tightenedCount} of ${operationPolicySummary.totalCount} tightened`
          }
          expanded={operationPolicyOpen}
          label="Agent Operation Policy"
          onClick={onOpenOperationPolicy}
        />
      </AgentRunHeaderRail>
    </div>
  );
}
