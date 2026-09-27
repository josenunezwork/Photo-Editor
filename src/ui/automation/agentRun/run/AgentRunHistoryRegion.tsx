import type { Dispatch, MutableRefObject, SetStateAction } from 'react';

import { defaultAgentRunHistoryStore } from '@/lib/automation/agent/run/agentRunHistoryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import type {
  AgentRunFocusTarget,
  AgentRunWorkspaceHistoryStore,
} from '@/ui/automation/agentRun/AgentRunWorkspace';
import { CHECKPOINT_STATUS_COPY } from '@/ui/automation/agentRun/workspace/copy';
import type { FocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';
import { AgentRunLedgerRegion } from './AgentRunRegion';
import {
  AgentRunRestorePoint,
  type AgentRunRestorePointProps,
} from './AgentRunRestorePoint';
import { RunHistoryDisclosure } from './RunHistoryDisclosure';
import type { AgentRunStage } from '@/ui/automation/agentRun/workspace/types';
import type { AgentRunHistoryGoalOutcome } from '@/ui/automation/agentRun/agentRunHistoryGoalCopy';

interface AgentRunHistoryRegionProps {
  readonly focus: FocusHandoffs<AgentRunFocusTarget>;
  readonly goalLocked: boolean;
  readonly historyStore: AgentRunWorkspaceHistoryStore | undefined;
  readonly now: () => number;
  readonly setCheckpointStatus: Dispatch<SetStateAction<string | null>>;
  readonly updateGoal: (nextGoal: string) => void;
  /**
   * AX21, all three OPTIONAL — the restore-point trigger's run facts. This
   * region mounts OUTSIDE the run-core context provider (the provider scopes
   * to the gemini region stack), so these ride plain props exactly like the
   * auxiliary regions' `stage` does. Until the workspace mount passes them
   * (the AX19 handoff), the trigger renders nothing and mints nothing.
   */
  readonly stage?: AgentRunStage;
  readonly runIdRef?: MutableRefObject<string | null>;
  readonly captureLibrarySnapshot?: CanvasActions['captureLibrarySnapshot'];
  /**
   * CR4-restore § 11.25 — the restore point an Instant admission already
   * minted for a given run id, passed straight through to the trigger. This
   * region decides nothing about it; it is a prop route, exactly like the
   * three above.
   */
  readonly readAdmittedRestorePoint?: AgentRunRestorePointProps['readAdmittedRestorePoint'];
}

export function AgentRunHistoryRegion({
  focus,
  goalLocked,
  historyStore,
  now,
  setCheckpointStatus,
  updateGoal,
  stage,
  runIdRef,
  captureLibrarySnapshot,
  readAdmittedRestorePoint,
}: AgentRunHistoryRegionProps) {
  return (
    <>
      {/* AX21: the notice renders in place at the workspace foot — outside
          the ledger portal, so run-time protection status is never hidden
          inside a collapsed drawer. */}
      <AgentRunRestorePoint
        capture={captureLibrarySnapshot}
        historyStore={historyStore}
        now={now}
        readAdmittedRestorePoint={readAdmittedRestorePoint}
        runIdRef={runIdRef}
        stage={stage}
      />
      <AgentRunLedgerRegion>
        <RunHistoryDisclosure
          now={now}
          onUseAsGoal={(goalText) => {
            // Drafting only: no run starts, no consent is granted, and a
            // live run's locked goal is never replaced from history. While a
            // run is live the goal now queues as a brief (AX5) instead of
            // bouncing; queueing starts nothing, and a failed enqueue falls
            // back to the original locked refusal, which stays true.
            if (goalLocked) {
              return (async (): Promise<AgentRunHistoryGoalOutcome> => {
                try {
                  const [pump, copy] = await Promise.all([
                    import('@/lib/automation/agent/brief/agentBriefPump'),
                    import('@/lib/automation/agent/brief/agentBriefCopy'),
                  ]);
                  const queued = pump.queueAgentBriefV1({
                    origin: 'run-history',
                    goalText,
                  });
                  setCheckpointStatus(
                    queued.ok
                      ? copy.AGENT_BRIEF_QUEUE_COPY['goal-queued-while-run-live']
                      : CHECKPOINT_STATUS_COPY['goal-locked-by-live-run'],
                  );
                  return queued.ok ? 'queued' : 'refused';
                } catch {
                  setCheckpointStatus(
                    CHECKPOINT_STATUS_COPY['goal-locked-by-live-run'],
                  );
                  return 'refused';
                }
              })();
            }
            updateGoal(goalText);
            focus.afterFrame({ preventScroll: true, target: 'goalInput' });
            return 'drafted';
          }}
          store={historyStore ?? defaultAgentRunHistoryStore()}
        />
      </AgentRunLedgerRegion>
    </>
  );
}
