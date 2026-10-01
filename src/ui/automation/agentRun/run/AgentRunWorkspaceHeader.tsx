import type { Ref } from 'react';
import { countNoun } from '@/lib/shell/copyFormat';

import { AGENT_CAPABILITY_CATALOG_SUMMARY_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import { AGENT_CAPABILITY_STARTERS_V1 } from '@/lib/automation/agent/capability/agentCapabilityStarters';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AgentOperationPolicySummaryV1 } from '@/lib/automation/agent/operation/agentOperationPolicy';

import {
  AgentRunHeaderDisclosure,
  AgentRunHeaderStatus,
} from './AgentRunHeaderControls';
import { GOAL_HELP_DISCLOSURE_ID } from '@/ui/automation/agentRun/workspace/GoalComposer';
import { AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY } from '@/ui/automation/agentRun/workspace/copy';
import {
  KEYLESS_LOCAL_PLANNER_INTENTS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_PLANS_SOURCE_V1,
  KEYLESS_LOCAL_PLANNER_STARTERS_V1,
} from '@/ui/automation/agentRun/workspace/keylessLocalPlannerPresentation';
import type { AgentRunSourcePresentationV1 } from './agentRunSourcePresentation';

export interface AgentRunWorkspaceHeaderProps {
  readonly presentation: 'boxed' | 'workspace';
  /** Exact active-route connectivity, shared with Run Settings & Privacy. */
  readonly providerConnected: boolean;
  /** True only while the active companion route itself is being checked. */
  readonly providerChecking: boolean;
  readonly sourcePresentation: AgentRunSourcePresentationV1;
}

/**
 * The title and the provider status. OAS M6 (root's review, finding 2): the
 * two reference disclosures that used to share this row sat above the prompt
 * and pushed it off the first screen; they are `AgentRunReferenceDisclosures`
 * now, mounted after the regions, so the prompt is the first thing under this
 * one line.
 */
export function AgentRunWorkspaceHeader({
  presentation,
  providerConnected,
  providerChecking,
  sourcePresentation,
}: AgentRunWorkspaceHeaderProps) {
  return (
    <div
      className={
        presentation === 'workspace'
          ? 'flex items-start justify-between gap-3 border-b border-border p-4'
          : 'flex items-start justify-between gap-2'
      }
    >
      <div className="min-w-0 py-0.5">
        <h2 className="text-[12px] font-medium text-primary">Agent Run</h2>
      </div>
      {/* IMP31 item 13 — the status readout is an indicator with no control
          chrome at all; see `AgentRunHeaderControls.tsx`. */}
      {
        // ADR 0029: a ready hosted transport gets an honest provider pill —
        // an "On-device" pill would contradict the hosted source it offers.
        sourcePresentation.kind === 'direct-provider' ? (
          <AgentRunHeaderStatus
            ariaLabel={`${sourcePresentation.sourceLabel} selected for a reviewed request`}
            tone="attention"
          >
            {sourcePresentation.sourceLabel}
          </AgentRunHeaderStatus>
        ) : sourcePresentation.kind === 'local' ? (
          <AgentRunHeaderStatus
            ariaLabel="Local planner runs on this device"
            tone="ready"
          >
            On-device
          </AgentRunHeaderStatus>
        ) : sourcePresentation.providerVariant === 'hosted' ? (
          <AgentRunHeaderStatus
            ariaLabel={
              providerConnected
                ? 'Gemini available through the hosted service'
                : 'Gemini hosted service unavailable'
            }
            tone={providerConnected ? 'ready' : 'attention'}
          >
            {providerConnected ? 'Hosted Gemini Ready' : 'Hosted Gemini Unavailable'}
          </AgentRunHeaderStatus>
        ) : sourcePresentation.providerVariant === 'companion' ? (
          <AgentRunHeaderStatus
            ariaLabel={
              providerConnected
                ? 'Gemini companion connected'
                : providerChecking
                  ? 'Checking Gemini companion'
                  : 'Gemini companion unavailable'
            }
            tone={
              providerConnected
                ? 'ready'
                : providerChecking
                  ? 'checking'
                  : 'attention'
            }
          >
            {providerConnected
              ? 'Gemini Ready'
              : providerChecking
                ? 'Checking…'
                : 'Gemini Offline'}
          </AgentRunHeaderStatus>
        ) : (
          <AgentRunHeaderStatus
            ariaLabel="Gemini provider is unavailable"
            tone="attention"
          >
            Gemini Unavailable
          </AgentRunHeaderStatus>
        )
      }
    </div>
  );
}

export interface AgentRunReferenceDisclosuresProps {
  readonly capabilityBrowserButtonRef: Ref<HTMLButtonElement>;
  readonly capabilityBrowserOpen: boolean;
  readonly draftRunSource: AgentRunSourceV1;
  readonly onExploreCapabilities: () => void;
  readonly onOpenOperationPolicy: () => void;
  readonly operationPolicyOpen: boolean;
  readonly operationPolicySummary: AgentOperationPolicySummaryV1;
  readonly operationPolicyUnreadable: boolean;
  readonly presentation: 'boxed' | 'workspace';
  readonly providerSourceOffered: boolean;
  readonly startersOpen: boolean;
}

/**
 * The two reference disclosures — the capability catalog and the operation
 * policy. They are reference, not intake: nothing here changes what the next
 * press does, so they sit BELOW the three regions (OAS M6, root's decision
 * 18 review), in the same weight as Run Settings & Privacy beside them.
 * IMP31 item 13's idiom (`AgentRunHeaderDisclosure`) is unchanged.
 */
export function AgentRunReferenceDisclosures({
  capabilityBrowserButtonRef,
  capabilityBrowserOpen,
  draftRunSource,
  onExploreCapabilities,
  onOpenOperationPolicy,
  operationPolicyOpen,
  operationPolicySummary,
  operationPolicyUnreadable,
  presentation,
  providerSourceOffered,
  startersOpen,
}: AgentRunReferenceDisclosuresProps) {
  return (
    <div
      className={
        presentation === 'workspace'
          ? 'flex min-w-0 flex-wrap items-stretch gap-2 border-t border-border p-4'
          : 'mt-2 flex min-w-0 flex-wrap items-stretch gap-2'
      }
      data-agent-run-reference-disclosures="true"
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
        ariaLabel={
          operationPolicyUnreadable
            ? `Agent Operation Policy: ${AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY}`
            : `Agent Operation Policy: ${operationPolicySummary.tightenedCount} of ${operationPolicySummary.totalCount} classes tightened`
        }
        detail={
          operationPolicyUnreadable
            ? AGENT_OPERATION_POLICY_UNREADABLE_DETAIL_COPY
            : operationPolicySummary.tightenedCount === 0
              ? 'No classes tightened'
              : `${operationPolicySummary.tightenedCount} of ${operationPolicySummary.totalCount} tightened`
        }
        expanded={operationPolicyOpen}
        label="Agent Operation Policy"
        onClick={onOpenOperationPolicy}
      />
    </div>
  );
}
