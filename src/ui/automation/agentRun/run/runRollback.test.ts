import { describe, expect, it } from 'vitest';

import {
  planAgentRunRewindV1,
  planAgentRunRollbackV1,
} from '@/lib/automation/agent/run/agentRunRollback';
import type { AgentJournalEntryV1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  buildAgentRunRewindLedgerV1,
  proveAgentRunRewindLedgerV1,
  type AgentRunRewindCheckpointV1,
  type AgentRunRewindLedgerV1,
} from '@/lib/automation/agent/run/agentRunRewindLedger';
import {
  buildRunRollbackPlanInput,
  nextRunRollbackContext,
  rehydratedRunRollbackContext,
  runRollbackPlanStage,
  type RunRollbackContextView,
  type RunRollbackDocumentWitness,
  type RunRollbackWorkspaceContext,
} from './runRollback';
import type { AgentRunStage } from '@/ui/automation/agentRun/workspace/types';

function mutationEntry(
  actionId: string,
  revisionBefore: number,
  overrides: Partial<AgentJournalEntryV1> = {},
): AgentJournalEntryV1 {
  return {
    turn: 1,
    actionId,
    kind: 'execution',
    tool: 'gimpshop.add_adjustment',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore,
    revisionAfter: revisionBefore + 1,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  };
}

function witness(revision: number): RunRollbackDocumentWitness {
  return { id: 'doc-1', revision };
}

function view(
  overrides: Partial<RunRollbackContextView>,
): RunRollbackContextView {
  const document = witness(6);
  return {
    journal: [mutationEntry('mutation-1', 5)],
    document,
    runDocument: document,
    epochSnapshot: { document, epoch: 7 },
    undoableCommandCount: 3,
    readGeneration: () => 11,
    ...overrides,
  };
}

describe('nextRunRollbackContext', () => {
  it('captures the fence and stack depth while witnessing the first proven commit', () => {
    const document = witness(6);
    const context = nextRunRollbackContext(
      null,
      view({ document, runDocument: document, epochSnapshot: { document, epoch: 7 } }),
    );
    expect(context).toEqual({
      origin: 'witnessed',
      runDocument: document,
      fence: { documentId: 'doc-1', epoch: 7, generation: 11 },
      firstMutationActionId: 'mutation-1',
      lastMutationActionId: 'mutation-1',
      undoDepthAfterFirstMutation: 3,
    });
    expect(context?.runDocument).toBe(document);
    expect(Object.isFrozen(context)).toBe(true);
  });

  it('clears the context when the proven ledger is empty (a new run may begin)', () => {
    const prior = nextRunRollbackContext(null, view({}));
    expect(nextRunRollbackContext(prior, view({ journal: [] }))).toBeNull();
  });

  it('never captures without the exact live-run successor object', () => {
    const document = witness(6);
    const stranger = witness(6);
    expect(
      nextRunRollbackContext(
        null,
        view({ document, runDocument: stranger, epochSnapshot: { document, epoch: 7 } }),
      ),
    ).toBeNull();
  });

  it('never captures when the epoch tracker names a different document', () => {
    const document = witness(6);
    const stale = witness(6);
    expect(
      nextRunRollbackContext(
        null,
        view({ document, epochSnapshot: { document: stale, epoch: 7 } }),
      ),
    ).toBeNull();
  });

  it('never captures when the revision does not match the last proven commit', () => {
    const document = witness(9);
    expect(
      nextRunRollbackContext(
        null,
        view({ document, runDocument: document, epochSnapshot: { document, epoch: 7 } }),
      ),
    ).toBeNull();
  });

  it('stays unproven forever when the first commit was never witnessed', () => {
    const document = witness(7);
    expect(
      nextRunRollbackContext(
        null,
        view({
          journal: [mutationEntry('mutation-1', 5), mutationEntry('mutation-2', 6)],
          document,
          runDocument: document,
          epochSnapshot: { document, epoch: 9 },
        }),
      ),
    ).toBeNull();
  });

  it('advances the fence at each further proven commit, keeping the first depth', () => {
    const first = witness(6);
    const captured = nextRunRollbackContext(
      null,
      view({ document: first, runDocument: first, epochSnapshot: { document: first, epoch: 7 } }),
    );
    const second = witness(7);
    const advanced = nextRunRollbackContext(captured, {
      journal: [mutationEntry('mutation-1', 5), mutationEntry('mutation-2', 6)],
      document: second,
      runDocument: second,
      epochSnapshot: { document: second, epoch: 9 },
      undoableCommandCount: 4,
      readGeneration: () => 12,
    });
    expect(advanced).toEqual({
      origin: 'witnessed',
      runDocument: second,
      fence: { documentId: 'doc-1', epoch: 9, generation: 12 },
      firstMutationActionId: 'mutation-1',
      lastMutationActionId: 'mutation-2',
      undoDepthAfterFirstMutation: 3,
    });
  });

  it('keeps the stale fence when a later commit cannot be witnessed exactly', () => {
    const first = witness(6);
    const captured = nextRunRollbackContext(
      null,
      view({ document: first, runDocument: first, epochSnapshot: { document: first, epoch: 7 } }),
    );
    const second = witness(7);
    const kept = nextRunRollbackContext(captured, {
      journal: [mutationEntry('mutation-1', 5), mutationEntry('mutation-2', 6)],
      document: second,
      runDocument: first,
      epochSnapshot: { document: second, epoch: 9 },
      undoableCommandCount: 4,
      readGeneration: () => 12,
    });
    expect(kept).toBe(captured);
  });

  it('never re-anchors to a truncated journal with a different first mutation', () => {
    const captured = nextRunRollbackContext(null, view({}));
    const document = witness(9);
    const kept = nextRunRollbackContext(captured, {
      journal: [mutationEntry('mutation-evicted', 8)],
      document,
      runDocument: document,
      epochSnapshot: { document, epoch: 12 },
      undoableCommandCount: 5,
      readGeneration: () => 20,
    });
    expect(kept).toBe(captured);
  });

  it('refreshes only the epoch for the exact same settled object, else keeps the fence', () => {
    const document = witness(6);
    const captured = nextRunRollbackContext(
      null,
      view({ document, runDocument: document, epochSnapshot: { document, epoch: 7 } }),
    );
    // A settled disposable branch republished the same object twice.
    const refreshed = nextRunRollbackContext(captured, {
      journal: [mutationEntry('mutation-1', 5)],
      document,
      runDocument: null,
      epochSnapshot: { document, epoch: 9 },
      undoableCommandCount: 3,
      readGeneration: () => 11,
    });
    expect(refreshed).toEqual({
      origin: 'witnessed',
      runDocument: document,
      fence: { documentId: 'doc-1', epoch: 9, generation: 11 },
      firstMutationActionId: 'mutation-1',
      lastMutationActionId: 'mutation-1',
      undoDepthAfterFirstMutation: 3,
    });
    // A same-id, same-revision clone is a different object: the fence stays.
    const clone = witness(6);
    const kept = nextRunRollbackContext(refreshed, {
      journal: [mutationEntry('mutation-1', 5)],
      document: clone,
      runDocument: null,
      epochSnapshot: { document: clone, epoch: 11 },
      undoableCommandCount: 3,
      readGeneration: () => 30,
    });
    expect(kept).toBe(refreshed);
    // An unchanged epoch returns the identical context object.
    const unchanged = nextRunRollbackContext(refreshed, {
      journal: [mutationEntry('mutation-1', 5)],
      document,
      runDocument: null,
      epochSnapshot: { document, epoch: 9 },
      undoableCommandCount: 3,
      readGeneration: () => 99,
    });
    expect(unchanged).toBe(refreshed);
  });
});

describe('buildRunRollbackPlanInput', () => {
  function capturedContext(document: RunRollbackDocumentWitness): RunRollbackWorkspaceContext {
    const context = nextRunRollbackContext(
      null,
      view({ document, runDocument: document, epochSnapshot: { document, epoch: 7 } }),
    );
    if (!context) throw new Error('expected a captured context');
    return context;
  }

  it('produces an available plan for the settled, untouched terminal run', () => {
    const document = witness(6);
    const context = capturedContext(document);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ['a', 'b', 'c'], redoStack: [] },
        journal: [mutationEntry('mutation-1', 5)],
        stage: 'finished',
      }),
    );
    expect(plan).toEqual({
      status: 'available',
      undoSteps: 1,
      fromRevision: 6,
      toRevision: 5,
      mutationCount: 1,
      actionIds: ['mutation-1'],
    });
  });

  it('reads a missing document as a changed identity', () => {
    const document = witness(6);
    const context = capturedContext(document);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document: null,
        epochSnapshot: { document: null, epoch: 7 },
        history: { undoStack: ['a', 'b', 'c'], redoStack: [] },
        journal: [mutationEntry('mutation-1', 5)],
        stage: 'finished',
      }),
    );
    expect(plan).toEqual({ status: 'unavailable', reason: 'document-identity-changed' });
  });

  it('reads a lagging epoch snapshot as one further publication', () => {
    const document = witness(6);
    const context = capturedContext(document);
    const other = witness(6);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document: other, epoch: 7 },
        history: { undoStack: ['a', 'b', 'c'], redoStack: [] },
        journal: [mutationEntry('mutation-1', 5)],
        stage: 'finished',
      }),
    );
    expect(plan).toEqual({ status: 'unavailable', reason: 'document-epoch-changed' });
  });

  it('reads a same-id clone as a later generation', () => {
    const document = witness(6);
    const context = capturedContext(document);
    const clone = witness(6);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document: clone,
        epochSnapshot: { document: clone, epoch: 7 },
        history: { undoStack: ['a', 'b', 'c'], redoStack: [] },
        journal: [mutationEntry('mutation-1', 5)],
        stage: 'finished',
      }),
    );
    expect(plan).toEqual({ status: 'unavailable', reason: 'document-generation-changed' });
  });

  it('counts foreign commands stacked above the run from the captured depth', () => {
    const document = witness(6);
    const context = capturedContext(document);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ['a', 'b', 'c', 'foreign'], redoStack: [] },
        journal: [mutationEntry('mutation-1', 5)],
        stage: 'finished',
      }),
    );
    expect(plan).toEqual({ status: 'unavailable', reason: 'foreign-commands-after-run' });
  });

  it('reads a trimmed undo stack as history shallower than the run', () => {
    const document = witness(6);
    const context = capturedContext(document);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ['b', 'c'], redoStack: [] },
        journal: [mutationEntry('mutation-1', 5)],
        stage: 'finished',
      }),
    );
    expect(plan).toEqual({ status: 'unavailable', reason: 'history-shallower-than-run' });
  });

  it('passes the run stage through so a live run stays unavailable', () => {
    const document = witness(6);
    const context = capturedContext(document);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ['a', 'b', 'c'], redoStack: [] },
        journal: [mutationEntry('mutation-1', 5)],
        stage: 'executing',
      }),
    );
    expect(plan).toEqual({ status: 'unavailable', reason: 'run-not-terminal' });
  });

  it('refuses fence-unproven when no context was ever captured', () => {
    const document = witness(6);
    const plan = planAgentRunRollbackV1(
      buildRunRollbackPlanInput({
        context: null,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ['a', 'b', 'c'], redoStack: [] },
        journal: [mutationEntry('mutation-1', 5)],
        stage: 'finished',
      }),
    );
    expect(plan).toEqual({ status: 'unavailable', reason: 'run-fence-unproven' });
  });

  it('is deterministic over identical snapshots', () => {
    const document = witness(6);
    const context = capturedContext(document);
    const snapshot = () =>
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 7 },
        history: { undoStack: ['a', 'b', 'c'], redoStack: ['z'] },
        journal: [mutationEntry('mutation-1', 5)],
        stage: 'stopped',
      });
    expect(snapshot()).toEqual(snapshot());
    expect(Object.isFrozen(snapshot())).toBe(true);
    expect(snapshot().history).toEqual({
      totalDepth: 4,
      undoableCommandCount: 3,
      commandsAboveFirstRunMutation: 0,
    });
  });
});

// IMP18 lane D — witnessed and rehydrated contexts stay distinguishable.
describe('rehydratedRunRollbackContext', () => {
  const SESSION = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

  function storedLedger(count = 2): AgentRunRewindLedgerV1 {
    const checkpoints: AgentRunRewindCheckpointV1[] = [];
    for (let index = 0; index < count; index += 1) {
      checkpoints.push({
        actionId: `mutation-${index + 1}`,
        tool: 'gimpshop.add_adjustment',
        revisionBefore: 5 + index,
        revisionAfter: 6 + index,
        undoCommandId: `agent-history-${index + 1}`,
      });
    }
    const built = buildAgentRunRewindLedgerV1({
      pageSessionId: SESSION,
      documentId: 'doc-1',
      generation: 11,
      checkpoints,
      undoDepthAfterFirstMutation: 3,
    });
    if (!built) throw new Error('expected a ledger');
    return built;
  }

  function proven(document: RunRollbackDocumentWitness, epoch = 0) {
    return rehydratedRunRollbackContext(
      proveAgentRunRewindLedgerV1(storedLedger(), {
        pageSessionId: SESSION,
        documentId: 'doc-1',
        generation: 11,
        epoch,
        topUndoCommandIds: ['agent-history-1', 'agent-history-2'],
      }),
      document,
    );
  }

  it('marks its origin, carries its own ledger, and re-anchors the epoch', () => {
    const document = witness(7);
    // The persisted row holds NO epoch: a fresh tracker restarts at 0, so the
    // rehydrated fence takes the live tracker's count instead.
    const context = proven(document, 0);
    expect(context).not.toBeNull();
    expect(context!.origin).toBe('rehydrated');
    expect(context!.fence).toEqual({ documentId: 'doc-1', epoch: 0, generation: 11 });
    expect(context!.runDocument).toBe(document);
    expect(context!.ledger).toHaveLength(2);
    expect(Object.isFrozen(context)).toBe(true);
    expect(proven(document, 4)!.fence.epoch).toBe(4);
  });

  it('plans from its own ledger when the remounted workspace has no journal', () => {
    const document = witness(7);
    const context = proven(document, 0)!;
    const input = buildRunRollbackPlanInput({
      context,
      document,
      epochSnapshot: { document, epoch: 0 },
      history: { undoStack: ['a', 'b', 'c', 'd'], redoStack: [] },
      journal: [],
      stage: 'stopped',
    });
    expect(input.ledger).toHaveLength(2);
    expect(planAgentRunRollbackV1(input)).toEqual({
      status: 'available',
      undoSteps: 2,
      fromRevision: 7,
      toRevision: 5,
      mutationCount: 2,
      actionIds: ['mutation-1', 'mutation-2'],
    });
    expect(planAgentRunRewindV1(input, 1)).toEqual({
      status: 'available',
      undoSteps: 1,
      fromRevision: 7,
      toRevision: 6,
      mutationCount: 1,
      actionIds: ['mutation-2'],
    });
  });

  it('stands on generation equality where a witnessed context stands on object identity', () => {
    const document = witness(7);
    const context = proven(document, 0)!;
    // A different object with the same id and revision is a NEW publication,
    // so the plan-time generation translation reads one generation later.
    const clone = witness(7);
    const input = buildRunRollbackPlanInput({
      context,
      document: clone,
      epochSnapshot: { document: clone, epoch: 0 },
      history: { undoStack: ['a', 'b', 'c', 'd'], redoStack: [] },
      journal: [],
      stage: 'stopped',
    });
    expect(input.current.fence.generation).toBe(12);
    expect(planAgentRunRollbackV1(input)).toEqual({
      status: 'unavailable',
      reason: 'document-generation-changed',
    });
  });

  it('reads an idle workspace as terminal, but never a workspace running its own run', () => {
    const document = witness(7);
    const context = proven(document, 0)!;
    const inputAt = (stage: AgentRunStage) =>
      buildRunRollbackPlanInput({
        context,
        document,
        epochSnapshot: { document, epoch: 0 },
        history: { undoStack: ['a', 'b', 'c', 'd'], redoStack: [] },
        journal: [],
        stage,
      });
    // The rehydrated run ended in an earlier mount, so this instance's `idle`
    // is that run's terminal state.
    expect(runRollbackPlanStage(context, 'idle')).toBe('stopped');
    expect(inputAt('idle').runStage).toBe('stopped');
    expect(planAgentRunRewindV1(inputAt('idle'), 1).status).toBe('available');
    // Every non-terminal stage passes through, so a stale offer cannot stay
    // pressable across the start of a NEW run and detach its authority.
    for (const stage of [
      'preparing-preview',
      'awaiting-consent',
      'requesting',
      'executing',
      'paused',
    ] as const) {
      expect(runRollbackPlanStage(context, stage)).toBe(stage);
      expect(inputAt(stage).runStage).toBe(stage);
      expect(planAgentRunRewindV1(inputAt(stage), 1)).toEqual({
        status: 'unavailable',
        reason: 'run-not-terminal',
      });
    }
    // A witnessed context is never translated at all.
    const witnessed = nextRunRollbackContext(null, view({}))!;
    expect(runRollbackPlanStage(witnessed, 'idle')).toBe('idle');
    expect(runRollbackPlanStage(null, 'idle')).toBe('idle');
  });

  it('is never constructed from a refused proof, and is never upgraded', () => {
    const document = witness(7);
    for (const observed of [
      { pageSessionId: 'ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee' },
      { generation: 12 },
      { documentId: 'doc-2' },
      { topUndoCommandIds: ['agent-history-8', 'agent-history-9'] },
    ]) {
      expect(
        rehydratedRunRollbackContext(
          proveAgentRunRewindLedgerV1(storedLedger(), {
            pageSessionId: SESSION,
            documentId: 'doc-1',
            generation: 11,
            epoch: 0,
            topUndoCommandIds: ['agent-history-1', 'agent-history-2'],
            ...observed,
          }),
          document,
        ),
      ).toBeNull();
    }
    // The advance path is typed to witnessed contexts alone; a rehydrated one
    // has no route into it, and a witnessed capture never claims the other tag.
    const witnessed = nextRunRollbackContext(null, view({}));
    expect(witnessed?.origin).toBe('witnessed');
  });
});
