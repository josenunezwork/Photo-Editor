import { lazy, type MutableRefObject, type ReactNode } from 'react';

import type {
  AgentOperationPolicyResolutionV1,
  AgentOperationPolicyV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import type { AgentOperationPolicyWriteResultV1 } from '@/lib/automation/agent/operation/agentOperationPolicyStore';
import type { AgentCapabilityStarterRouteV1 } from '@/lib/automation/agent/capability/agentCapabilityStarters';
import type { ActiveLayerOpacityCandidateSession } from '@/automationRuntime/parameterCandidateCoordinator';

import type {
  AgentCapabilityBrowserContext,
  AgentCapabilityBrowserProps,
  AgentCapabilityBrowserSelectionV1,
} from '@/ui/automation/agentRun/AgentCapabilityBrowser';
import type { AgentRunFocusTarget } from '@/ui/automation/agentRun/AgentRunWorkspace';
import { AgentRunDeferredSurface } from './AgentRunDeferredSurface';
import { AGENT_LOCAL_REGION_STARTER_GOAL_COPY } from '@/ui/automation/agentRun/workspace/copy';
import type { FocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';
import type { AgentWorkspaceMode, TimelineOutcome } from '@/ui/automation/agentRun/workspace/types';

const AgentCapabilityBrowser = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/AgentCapabilityBrowser')).AgentCapabilityBrowser,
}));

const AgentOperationPolicyEditor = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/AgentOperationPolicyEditor'))
    .AgentOperationPolicyEditor,
}));

interface AgentRunWorkspaceOverlaysProps {
  readonly addTimeline: (
    code: string,
    outcome: TimelineOutcome,
    turn?: number,
    detail?: string,
  ) => void;
  readonly capabilityBrowserContext: AgentCapabilityBrowserContext;
  readonly capabilityBrowserOpen: boolean;
  readonly capabilityHandoffFocusRef: MutableRefObject<
    'procedure' | 'candidate' | 'goal' | 'external' | null
  >;
  readonly children: ReactNode;
  readonly focus: FocusHandoffs<AgentRunFocusTarget>;
  readonly handleOperationPolicyChange: (
    policy: AgentOperationPolicyV1,
  ) => AgentOperationPolicyWriteResultV1;
  readonly handleOperationPolicyReset: () => AgentOperationPolicyWriteResultV1;
  readonly operationPolicy: AgentOperationPolicyResolutionV1;
  readonly operationPolicyOpen: boolean;
  readonly operationPolicyStates: AgentCapabilityBrowserProps['policyStates'];
  readonly selectWorkspaceTab: (next: AgentWorkspaceMode) => void;
  readonly setCandidateSession: (
    session: ActiveLayerOpacityCandidateSession | null,
  ) => void;
  readonly setCapabilityBrowserOpen: (open: boolean) => void;
  readonly setOperationPolicyOpen: (open: boolean) => void;
  readonly setStarterRoute: (
    route: AgentCapabilityStarterRouteV1 | null | undefined,
  ) => void;
  readonly updateGoal: (nextGoal: string) => void;
}

export function AgentRunWorkspaceOverlays({
  addTimeline,
  capabilityBrowserContext,
  capabilityBrowserOpen,
  capabilityHandoffFocusRef,
  children,
  focus,
  handleOperationPolicyChange,
  handleOperationPolicyReset,
  operationPolicy,
  operationPolicyOpen,
  operationPolicyStates,
  selectWorkspaceTab,
  setCandidateSession,
  setCapabilityBrowserOpen,
  setOperationPolicyOpen,
  setStarterRoute,
  updateGoal,
}: AgentRunWorkspaceOverlaysProps) {
  return (
    <div
      aria-labelledby="agent-run-gemini-tab"
      id="agent-run-gemini-workspace"
      role="tabpanel"
    >
      {/* Overlays, not a region: the capability browser and the operation
          policy editor are dialogs the regions open, so they sit above the
          three-region stack rather than inside any one of them. */}
      {capabilityBrowserOpen ? (
        <AgentRunDeferredSurface>
          <AgentCapabilityBrowser
            context={capabilityBrowserContext}
            onSelection={(selection: AgentCapabilityBrowserSelectionV1) => {
              const route = 'route' in selection ? selection.route : undefined;
              capabilityHandoffFocusRef.current =
                route === 'jobs'
                  ? 'external'
                  : route === 'candidate-comparison'
                    ? 'candidate'
                    : route === 'procedure-skill-library'
                      ? 'procedure'
                      : 'goal';
              if (selection.composerDraft) updateGoal(selection.composerDraft);
              setStarterRoute(route ?? null);
              setCandidateSession(null);
              if (route === 'local-region-review') {
                updateGoal(AGENT_LOCAL_REGION_STARTER_GOAL_COPY);
                addTimeline('local-region-review-required', 'ok');
              } else if (route === 'jobs') {
                window.dispatchEvent(
                  new CustomEvent('gimpshop:open-automation-jobs', {
                    detail: { opener: 'agent-capability' },
                  }),
                );
              } else if (route === 'procedure-skill-library') {
                selectWorkspaceTab('procedure');
              }
            }}
            onOpenChange={(open) => {
              setCapabilityBrowserOpen(open);
              if (!open)
                focus.afterFrame(() => {
                  const handoff = capabilityHandoffFocusRef.current;
                  capabilityHandoffFocusRef.current = null;
                  if (handoff === 'goal')
                    return { preventScroll: true, target: 'goalInput' };
                  if (handoff === 'candidate')
                    return {
                      preventScroll: true,
                      scrollIntoView: { block: 'nearest' },
                      target: 'candidateGenerateButton',
                    };
                  if (handoff === 'procedure')
                    return { preventScroll: true, target: 'procedureTab' };
                  // A route that left this workspace ("external") keeps focus
                  // where that route put it; only an unrouted close returns.
                  if (!handoff)
                    return {
                      preventScroll: true,
                      target: 'capabilityBrowserButton',
                    };
                  return null;
                });
            }}
            open={capabilityBrowserOpen}
            policyStates={operationPolicyStates}
          />
        </AgentRunDeferredSurface>
      ) : null}
      {operationPolicyOpen ? (
        <AgentRunDeferredSurface>
          <AgentOperationPolicyEditor
            onChange={handleOperationPolicyChange}
            onOpenChange={setOperationPolicyOpen}
            onReset={handleOperationPolicyReset}
            open={operationPolicyOpen}
            resolution={operationPolicy}
          />
        </AgentRunDeferredSurface>
      ) : null}
      {children}
    </div>
  );
}
