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
          // live run's locked goal is never replaced from history.
          if (goalLocked) {
            setCheckpointStatus(
              CHECKPOINT_STATUS_COPY['goal-locked-by-live-run'],
            );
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
