import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_LIVE_REWIND_REFUSAL_COPY,
  admitAgentRunLiveRewindStepV1,
  discardAgentRunLiveRewindProofV1,
  planAgentRunLiveRewindV1,
  settleAgentRunLiveRewindV1,
  type AgentRunLiveRewindInputV1,
  type AgentRunLiveRewindObservedCommandV1,
  type AgentRunLiveRewindRefusalCodeV1,
  type AgentRunLiveRewindTokenV1,
} from './agentRunLiveRewind';
import { planAgentRunRewindV1 } from './agentRunRollback';

const PARENT = 'parent-session-1';
const CHILD = 'child-run-1';
const DOCUMENT = 'doc-1';

function mark(index: number) {
  return {
    actionId: `action-${index.toString()}`,
    historyCommandId: `agent-history-${index.toString()}`,
    revisionBefore: 10 + index,
    revisionAfter: 11 + index,
  };
}

function observed(index: number): AgentRunLiveRewindObservedCommandV1 {
  return {
    historyCommandId: `agent-history-${index.toString()}`,
    provenance: {
      actionId: `action-${index.toString()}`,
      childRunId: CHILD,
      parentSessionId: PARENT,
      windowIndex: 2,
    },
  };
}

/** A four-edit window, quiescent, fenced, with an empty redo stack. */
function admissible(overrides: Partial<AgentRunLiveRewindInputV1> = {}): AgentRunLiveRewindInputV1 {
  const marks = [mark(0), mark(1), mark(2), mark(3)];
  return {
    current: {
      childRunId: CHILD,
      documentEpoch: 4,
      documentGeneration: 7,
      documentId: DOCUMENT,
      revision: marks[marks.length - 1]!.revisionAfter,
      windowIndex: 2,
    },
    executionOwnerActive: false,
    fence: {
      childRunId: CHILD,
      documentEpoch: 4,
      documentGeneration: 7,
      documentId: DOCUMENT,
      parentSessionId: PARENT,
      windowIndex: 2,
    },
    history: {
      redoDepth: 0,
      topCommands: [observed(0), observed(1), observed(2), observed(3)],
      undoDepth: 9,
    },
    marks,
    posture: 'instant',
    quiescent: true,
    ...overrides,
  };
}

function reasonOf(proof: ReturnType<typeof planAgentRunLiveRewindV1>): string | null {
  return proof.status === 'unavailable' ? proof.reason : null;
}

describe('the live Instant rewind proof — the offer', () => {
  it('offers exactly the contiguous suffix above the selected checkpoint', () => {
    const proof = planAgentRunLiveRewindV1(admissible(), 1);
    expect(proof.status).toBe('available');
    if (proof.status !== 'available') return;
    expect(proof.undoSteps).toBe(3);
    expect(proof.actionIds).toEqual(['action-1', 'action-2', 'action-3']);
    expect(proof.fromRevision).toBe(14);
    expect(proof.toRevision).toBe(11);
    discardAgentRunLiveRewindProofV1(proof.token);
  });

  it('offers the whole window at checkpoint 0 and refuses the current state', () => {
    const whole = planAgentRunLiveRewindV1(admissible(), 0);
    expect(whole.status === 'available' && whole.undoSteps).toBe(4);
    if (whole.status === 'available') discardAgentRunLiveRewindProofV1(whole.token);
    expect(reasonOf(planAgentRunLiveRewindV1(admissible(), 4))).toBe('checkpoint-not-reachable');
  });

  it('mints a fresh one-use token per plan', () => {
    const first = planAgentRunLiveRewindV1(admissible(), 0);
    const second = planAgentRunLiveRewindV1(admissible(), 0);
    expect(first.status === 'available' && second.status === 'available'
      && first.token !== second.token).toBe(true);
    if (first.status === 'available') discardAgentRunLiveRewindProofV1(first.token);
    if (second.status === 'available') discardAgentRunLiveRewindProofV1(second.token);
  });
});

describe('the live Instant rewind proof — every refusal, one conjunct at a time', () => {
  const cases: readonly (readonly [AgentRunLiveRewindRefusalCodeV1, Partial<AgentRunLiveRewindInputV1>])[] = [
    ['run-not-instant', { posture: 'ask' }],
    ['run-not-quiescent', { quiescent: false }],
    ['execution-owner-active', { executionOwnerActive: true }],
    ['window-drifted', { current: { ...admissible().current, childRunId: 'child-run-2' } }],
    ['window-drifted', { current: { ...admissible().current, windowIndex: 3 } }],
    ['document-drifted', { current: { ...admissible().current, documentId: 'doc-2' } }],
    ['document-drifted', { current: { ...admissible().current, documentEpoch: 5 } }],
    ['document-drifted', { current: { ...admissible().current, documentGeneration: 8 } }],
    ['document-drifted', { current: { ...admissible().current, revision: 99 } }],
    ['redo-not-empty', { history: { ...admissible().history, redoDepth: 1 } }],
    ['checkpoint-not-reachable', { marks: [], history: { ...admissible().history, topCommands: [] } }],
    ['history-trimmed', { history: { ...admissible().history, undoDepth: 3 } }],
    ['history-trimmed', { history: { ...admissible().history, topCommands: [observed(0), observed(1)] } }],
    [
      'foreign-command-boundary',
      {
        history: {
          ...admissible().history,
          topCommands: [observed(0), observed(1), observed(2), { historyCommandId: null, provenance: null }],
        },
      },
    ],
    [
      'foreign-command-boundary',
      {
        history: {
          ...admissible().history,
          topCommands: [
            observed(0),
            observed(1),
            observed(2),
            { ...observed(3), provenance: { ...observed(3).provenance!, windowIndex: 1 } },
          ],
        },
      },
    ],
    [
      'command-not-witnessed',
      {
        history: {
          ...admissible().history,
          topCommands: [observed(0), observed(1), observed(2), { ...observed(3), historyCommandId: null }],
        },
      },
    ],
    [
      'command-not-witnessed',
      {
        history: {
          ...admissible().history,
          topCommands: [observed(0), observed(1), observed(2), { ...observed(3), historyCommandId: 'agent-history-99' }],
        },
      },
    ],
    [
      'action-id-mismatch',
      {
        history: {
          ...admissible().history,
          topCommands: [
            observed(0),
            observed(1),
            observed(2),
            { ...observed(3), provenance: { ...observed(3).provenance!, actionId: 'action-9' } },
          ],
        },
      },
    ],
  ];

  it.each(cases)('refuses with %s', (reason, override) => {
    const proof = planAgentRunLiveRewindV1(admissible(override), 0);
    expect(proof.status).toBe('unavailable');
    expect(reasonOf(proof)).toBe(reason);
  });

  it('refuses malformed input rather than throwing', () => {
    const bad = { ...admissible(), marks: 'not-an-array' } as unknown as AgentRunLiveRewindInputV1;
    expect(reasonOf(planAgentRunLiveRewindV1(bad, 0))).toBe('proof-malformed');
    expect(reasonOf(planAgentRunLiveRewindV1(admissible(), Number.NaN))).toBe('checkpoint-not-reachable');
  });

  it('has copy for every refusal code, and none of it blames the operator', () => {
    for (const [, copy] of Object.entries(AGENT_RUN_LIVE_REWIND_REFUSAL_COPY)) {
      expect(copy.length).toBeGreaterThan(0);
      expect(copy).not.toMatch(/\byou (?:broke|should have)\b/iu);
    }
  });
});

describe('the live proof does not weaken the terminal planner', () => {
  it('leaves run-not-terminal in force for a live ordinary run', () => {
    const terminal = planAgentRunRewindV1(
      {
        current: { fence: { documentId: DOCUMENT, epoch: 4, generation: 7 }, revision: 14 },
        history: { commandsAboveFirstRunMutation: 3, totalDepth: 9, undoableCommandCount: 9 },
        ledger: [0, 1, 2, 3].map((index) => ({
          actionId: `action-${index.toString()}`,
          revisionBefore: 10 + index,
          revisionAfter: 11 + index,
          sideEffect: 'mutation' as const,
          tool: 'gimpshop.add_adjustment',
        })),
        run: {
          fence: { documentId: DOCUMENT, epoch: 4, generation: 7 },
          firstMutationActionId: 'action-0',
          lastMutationActionId: 'action-3',
        },
        runStage: 'paused',
      },
      0,
    );
    expect(terminal).toEqual({ reason: 'run-not-terminal', status: 'unavailable' });
  });
});

describe('per-step re-admission and settlement', () => {
  function proofToken(): AgentRunLiveRewindTokenV1 {
    const proof = planAgentRunLiveRewindV1(admissible(), 2);
    if (proof.status !== 'available') throw new Error('expected an available proof');
    return proof.token;
  }

  it('admits each step only while the exact command is still on top', () => {
    const token = proofToken();
    expect(admitAgentRunLiveRewindStepV1(token, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 0,
      topCommand: observed(3),
      topCommandActionId: 'action-3',
    })).toEqual({ remainingAfter: 1, status: 'undo' });
    expect(admitAgentRunLiveRewindStepV1(token, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 1,
      topCommand: observed(2),
      topCommandActionId: 'action-2',
    })).toEqual({ remainingAfter: 0, status: 'undo' });
    expect(settleAgentRunLiveRewindV1(token, {
      documentId: DOCUMENT,
      expectedDocumentId: DOCUMENT,
      revision: 12,
      undoStepsTaken: 2,
    })).toEqual({ status: 'rewound', toRevision: 12, undoSteps: 2 });
  });

  it('stops mid-sequence rather than undoing the next command', () => {
    const token = proofToken();
    admitAgentRunLiveRewindStepV1(token, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 0,
      topCommand: observed(3),
      topCommandActionId: 'action-3',
    });
    // A foreign command arrived on top between steps.
    expect(admitAgentRunLiveRewindStepV1(token, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 1,
      topCommand: { historyCommandId: null, provenance: null },
      topCommandActionId: null,
    })).toEqual({ reason: 'foreign-command-boundary', status: 'refused' });
    expect(settleAgentRunLiveRewindV1(token, {
      documentId: DOCUMENT,
      expectedDocumentId: DOCUMENT,
      revision: 13,
      undoStepsTaken: 1,
    })).toMatchObject({ reason: 'history-trimmed', status: 'rewind-unverified' });
  });

  it('refuses a step that lost the shared execution gate, and an interleaved foreign undo', () => {
    const gateLost = proofToken();
    expect(admitAgentRunLiveRewindStepV1(gateLost, {
      executionOwnerActive: true,
      redoDepthBeforeStep: 0,
      topCommand: observed(3),
      topCommandActionId: 'action-3',
    })).toEqual({ reason: 'execution-owner-active', status: 'refused' });
    discardAgentRunLiveRewindProofV1(gateLost);

    const interleaved = proofToken();
    expect(admitAgentRunLiveRewindStepV1(interleaved, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 2,
      topCommand: observed(3),
      topCommandActionId: 'action-3',
    })).toEqual({ reason: 'redo-not-empty', status: 'refused' });
    discardAgentRunLiveRewindProofV1(interleaved);
  });

  it('retires the token on settlement, so one plan cannot execute twice', () => {
    const token = proofToken();
    admitAgentRunLiveRewindStepV1(token, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 0,
      topCommand: observed(3),
      topCommandActionId: 'action-3',
    });
    admitAgentRunLiveRewindStepV1(token, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 1,
      topCommand: observed(2),
      topCommandActionId: 'action-2',
    });
    settleAgentRunLiveRewindV1(token, {
      documentId: DOCUMENT,
      expectedDocumentId: DOCUMENT,
      revision: 12,
      undoStepsTaken: 2,
    });
    expect(admitAgentRunLiveRewindStepV1(token, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 0,
      topCommand: observed(3),
      topCommandActionId: 'action-3',
    })).toEqual({ reason: 'proof-malformed', status: 'refused' });
  });

  it('reports an unverified rewind when the document did not return to the planned revision', () => {
    const token = proofToken();
    admitAgentRunLiveRewindStepV1(token, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 0,
      topCommand: observed(3),
      topCommandActionId: 'action-3',
    });
    admitAgentRunLiveRewindStepV1(token, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 1,
      topCommand: observed(2),
      topCommandActionId: 'action-2',
    });
    expect(settleAgentRunLiveRewindV1(token, {
      documentId: DOCUMENT,
      expectedDocumentId: DOCUMENT,
      revision: 13,
      undoStepsTaken: 2,
    })).toMatchObject({ observedRevision: 13, reason: 'document-drifted', status: 'rewind-unverified' });
  });

  it('refuses a discarded proof', () => {
    const token = proofToken();
    discardAgentRunLiveRewindProofV1(token);
    expect(admitAgentRunLiveRewindStepV1(token, {
      executionOwnerActive: false,
      redoDepthBeforeStep: 0,
      topCommand: observed(3),
      topCommandActionId: 'action-3',
    })).toEqual({ reason: 'proof-malformed', status: 'refused' });
  });
});
