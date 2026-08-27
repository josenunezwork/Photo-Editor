import type { Dispatch, SetStateAction } from 'react';

import { defaultAgentRunHistoryStore } from '@/lib/automation/agent/agentRunHistoryStore';

import type {
  AgentRunFocusTarget,
  AgentRunWorkspaceHistoryStore,
} from '../AgentRunWorkspace';
import { CHECKPOINT_STATUS_COPY } from './copy';
import type { FocusHandoffs } from './focusHandoff';
import { AgentRunLedgerRegion } from './AgentRunRegion';
import { RunHistoryDisclosure } from './RunHistoryDisclosure';

interface AgentRunHistoryRegionProps {
  readonly focus: FocusHandoffs<AgentRunFocusTarget>;
  readonly goalLocked: boolean;
  readonly historyStore: AgentRunWorkspaceHistoryStore | undefined;
  readonly now: () => number;
  readonly setCheckpointStatus: Dispatch<SetStateAction<string | null>>;
  readonly updateGoal: (nextGoal: string) => void;
}

export function AgentRunHistoryRegion({
  focus,
  goalLocked,
  historyStore,
  now,
  setCheckpointStatus,
  updateGoal,
}: AgentRunHistoryRegionProps) {
  return (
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
            void (async () => {
              try {
                const [pump, copy] = await Promise.all([
                  import('@/lib/automation/agent/agentBriefPump'),
                  import('@/lib/automation/agent/agentBriefCopy'),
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
              } catch {
                setCheckpointStatus(
                  CHECKPOINT_STATUS_COPY['goal-locked-by-live-run'],
                );
              }
            })();
            return;
          }
          updateGoal(goalText);
          focus.afterFrame({ preventScroll: true, target: 'goalInput' });
        }}
        store={historyStore ?? defaultAgentRunHistoryStore()}
      />
    </AgentRunLedgerRegion>
  );
}
