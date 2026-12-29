import { describe, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { createHistoryState, pushCommand, redoCommand, undoCommand, type Command, type HistoryState } from '@/state/history';
import { hasPendingRasterCommit, registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import {
  captureAgentMutationCheckpoint,
  consumeAgentMutationCheckpointSuccessorV1,
  revertAgentMutationCheckpoint,
  type AgentMutationCheckpointState,
} from './agentMutationCheckpoint';

const DIGEST = 'a'.repeat(64);

interface MutableRuntime {
  state: AgentMutationCheckpointState;
  undoCalls: number;
}

function documents(): { before: Document; after: Document } {
  const before = createBlankDocument(20, 20, 'Before');
  // Model-changing command: resource-only transitions are covered separately.
  return { before, after: { ...before, name: 'After', revision: before.revision + 1 } };
}

function command(label = 'Agent adjustment'): Command {
  return { label, do: vi.fn(), undo: vi.fn() };
}

function runtimeFor(before: Document, after: Document, history: HistoryState): MutableRuntime {
  const runtime: MutableRuntime = { state: { document: after, history, undo: () => undefined }, undoCalls: 0 };
  runtime.state = {
    document: after,
    history,
    undo: () => {
      runtime.undoCalls += 1;
      const result = undoCommand(runtime.state.history);
      if (!result.command) return;
      result.command.undo();
      runtime.state = { ...runtime.state, document: before, history: result.history };
    },
  };
  return runtime;
}

function checkpointFor(
  runtime: MutableRuntime,
  before: Document,
  after: Document,
  beforeHistory = createHistoryState(),
) {
  const expectedCommand = runtime.state.history.undoStack[runtime.state.history.undoStack.length - 1];
  if (!expectedCommand) throw new Error('Expected an undo command');
  const result = captureAgentMutationCheckpoint({
    beforeDocument: before,
    afterDocument: after,
    beforeHistory,
    state: runtime.state,
    expectedCommand,
    actionDigest: DIGEST,
  });
  if (!result.ok) throw new Error('Expected checkpoint: ' + result.reason);
  return result.checkpoint;
}

function immediateGate() {
  return { runExclusive: async <T>(work: () => T | Promise<T>) => work() };
}

describe('agent mutation checkpoint', () => {
  it('refuses generic and copied checkpoints at the publication-bound successor gate', () => {
    const { before, after } = documents();
    const cmd = command();
    const runtime = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    const checkpoint = checkpointFor(runtime, before, after);
    expect(consumeAgentMutationCheckpointSuccessorV1(checkpoint, { afterDocument: after, beforeDocument: before, direction: 'forward', expectedActionDigest: DIGEST })).toBe(false);
    expect(consumeAgentMutationCheckpointSuccessorV1({ ...checkpoint }, { afterDocument: after, beforeDocument: before, direction: 'forward', expectedActionDigest: DIGEST })).toBe(false);
  });
  it('reverts only the exact current mutation and returns a provider-safe receipt', async () => {
    const { before, after } = documents();
    const cmd = command();
    const runtime = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    const checkpoint = checkpointFor(runtime, before, after);

    await expect(revertAgentMutationCheckpoint(checkpoint, { getState: () => runtime.state, executionGate: immediateGate() }))
      .resolves.toEqual({ outcome: 'reverted', actionDigest: DIGEST, revisionAfter: before.revision, requiresVisualReview: true });
    expect(runtime.state.document).toBe(before);
    expect(runtime.state.history.undoStack).toHaveLength(0);
    expect(runtime.state.history.redoStack).toEqual([cmd]);
    expect(cmd.undo).toHaveBeenCalledOnce();
  });

  it('settles a queued Stop before its lock holder releases and never invokes undo', async () => {
    const { before, after } = documents();
    const cmd = command();
    const runtime = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    const checkpoint = checkpointFor(runtime, before, after);
    const gate = new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'checkpoint-abort-witness' });
    let release!: () => void;
    let acquired!: () => void;
    const acquiredLock = new Promise<void>((resolve) => { acquired = resolve; });
    const holder = gate.runExclusive(() => new Promise<void>((resolve) => { release = resolve; acquired(); }));
    await acquiredLock;
    const controller = new AbortController();
    const pending = revertAgentMutationCheckpoint(checkpoint, { getState: () => runtime.state, executionGate: gate, signal: controller.signal });
    controller.abort();
    await expect(pending).resolves.toMatchObject({ outcome: 'not-reverted', reason: 'run-no-longer-active' });
    expect(runtime.undoCalls).toBe(0);
    release(); await holder;
  });

  it('preserves resource-command ownership across revert and ordinary redo', async () => {
    const { before, after } = documents();
    const dispose = vi.fn();
    const cmd: Command = { ...command('Resource mutation'), dispose };
    const runtime = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    const checkpoint = checkpointFor(runtime, before, after);

    await revertAgentMutationCheckpoint(checkpoint, { getState: () => runtime.state, executionGate: immediateGate() });
    expect(dispose).not.toHaveBeenCalled();
    const redo = redoCommand(runtime.state.history);
    expect(redo.command).toBe(cmd);
    redo.command?.do();
    expect(dispose).not.toHaveBeenCalled();
  });

  it('fails closed before undo for an intervening document edit or history command', async () => {
    const { before, after } = documents();
    const cmd = command();
    const runtime = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    const checkpoint = checkpointFor(runtime, before, after);
    runtime.state = { ...runtime.state, document: { ...after } };

    await expect(revertAgentMutationCheckpoint(checkpoint, { getState: () => runtime.state, executionGate: immediateGate() }))
      .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'checkpoint-no-longer-current' });
    expect(runtime.undoCalls).toBe(0);

    const again = checkpointFor(runtimeFor(before, after, pushCommand(createHistoryState(), cmd)), before, after);
    const changed = runtimeFor(before, after, pushCommand(createHistoryState(), command('Human edit')));
    await expect(revertAgentMutationCheckpoint(again, { getState: () => changed.state, executionGate: immediateGate() }))
      .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'history-no-longer-current' });
  });

  it('rejects ABA clones, missing/trimmed history, invalid digest, and already-reverted handles', async () => {
    const { before, after } = documents();
    const cmd = command();
    const runtime = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    expect(captureAgentMutationCheckpoint({ beforeDocument: before, afterDocument: after, beforeHistory: createHistoryState(), state: { ...runtime.state, document: { ...after } }, expectedCommand: cmd, actionDigest: DIGEST }))
      .toEqual({ ok: false, reason: 'document-identity-mismatch' });
    expect(captureAgentMutationCheckpoint({ beforeDocument: before, afterDocument: after, beforeHistory: createHistoryState(), state: { ...runtime.state, history: createHistoryState() }, expectedCommand: cmd, actionDigest: DIGEST }))
      .toEqual({ ok: false, reason: 'top-history-command-missing' });
    expect(captureAgentMutationCheckpoint({ beforeDocument: before, afterDocument: after, beforeHistory: createHistoryState(), state: runtime.state, expectedCommand: cmd, actionDigest: 'not a digest' }))
      .toEqual({ ok: false, reason: 'invalid-action-digest' });
    expect(captureAgentMutationCheckpoint({ beforeDocument: before, afterDocument: after, beforeHistory: createHistoryState(), state: runtime.state, expectedCommand: cmd, actionDigest: 'A'.repeat(64) }))
      .toEqual({ ok: false, reason: 'invalid-action-digest' });

    const checkpoint = checkpointFor(runtime, before, after);
    await revertAgentMutationCheckpoint(checkpoint, { getState: () => runtime.state, executionGate: immediateGate() });
    await expect(revertAgentMutationCheckpoint(checkpoint, { getState: () => runtime.state, executionGate: immediateGate() }))
      .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'already-reverted' });
  });

  it('captures only an adjacent revision and a witnessed one-command history transition', () => {
    const { before, after } = documents();
    const cmd = command();
    const afterHistory = pushCommand(createHistoryState(), cmd);
    const state = { document: after, history: afterHistory };

    const skippedAfter = { ...after, revision: before.revision + 2 };
    expect(captureAgentMutationCheckpoint({
      beforeDocument: before,
      afterDocument: skippedAfter,
      beforeHistory: createHistoryState(),
      state: { ...state, document: skippedAfter },
      expectedCommand: cmd,
      actionDigest: DIGEST,
    })).toEqual({ ok: false, reason: 'revision-order-invalid' });

    const second = command('Reentrant command');
    expect(captureAgentMutationCheckpoint({
      beforeDocument: before,
      afterDocument: after,
      beforeHistory: createHistoryState(),
      state: { ...state, history: pushCommand(afterHistory, second) },
      expectedCommand: second,
      actionDigest: DIGEST,
    })).toEqual({ ok: false, reason: 'history-transition-invalid' });

    expect(captureAgentMutationCheckpoint({
      beforeDocument: before,
      afterDocument: after,
      beforeHistory: createHistoryState(),
      state,
      expectedCommand: command('Different object'),
      actionDigest: DIGEST,
    })).toEqual({ ok: false, reason: 'expected-command-mismatch' });
  });

  it('accepts only the retained suffix when max-depth or memory retention evicts oldest commands', async () => {
    const { before, after } = documents();
    const oldest = command('Oldest');
    const retained = command('Retained');
    const agent = command('Agent');
    const depthBefore = pushCommand(pushCommand(createHistoryState(2), oldest), retained);
    const depthAfter = pushCommand(depthBefore, agent);
    expect(depthAfter.undoStack).toEqual([retained, agent]);
    const depthRuntime = runtimeFor(before, after, depthAfter);
    const depthCheckpoint = checkpointFor(depthRuntime, before, after, depthBefore);

    await expect(revertAgentMutationCheckpoint(depthCheckpoint, { getState: () => depthRuntime.state, executionGate: immediateGate() }))
      .resolves.toMatchObject({ outcome: 'reverted' });
    expect(depthRuntime.state.history.undoStack).toEqual([retained]);
    expect(depthRuntime.state.history.redoStack).toEqual([agent]);

    const memoryOldest = { ...command('Memory oldest'), memoryBytes: 8 };
    const memoryRetained = { ...command('Memory retained'), memoryBytes: 8 };
    const memoryAgent = { ...command('Memory agent'), memoryBytes: 8 };
    const memoryBefore = pushCommand(
      pushCommand(createHistoryState(120, 16), memoryOldest),
      memoryRetained,
    );
    const memoryAfter = pushCommand(memoryBefore, memoryAgent);
    expect(memoryAfter.undoStack).toEqual([memoryRetained, memoryAgent]);
    const memoryRuntime = runtimeFor(before, after, memoryAfter);
    const memoryCheckpoint = checkpointFor(memoryRuntime, before, after, memoryBefore);

    await expect(revertAgentMutationCheckpoint(memoryCheckpoint, { getState: () => memoryRuntime.state, executionGate: immediateGate() }))
      .resolves.toMatchObject({ outcome: 'reverted' });
    expect(memoryRuntime.state.history.undoStack).toEqual([memoryRetained]);
    expect(memoryRuntime.state.history.redoStack).toEqual([memoryAgent]);
  });

  it('keeps the note when a full History drops a heavy step and keeps the cheap one below it', () => {
    const { before, after } = documents();
    const [cheap, heavy, agent] = [command('Cheap'), { ...command('Heavy'), memoryBytes: 8000 }, { ...command('Agent'), memoryBytes: 4000 }];
    const full = pushCommand(pushCommand(createHistoryState(120, 10000), cheap), heavy);
    const history = pushCommand(full, agent);
    expect(history.undoStack).toEqual([cheap, agent]);
    const capture = (undoStack: Command[], beforeHistory = full) => captureAgentMutationCheckpoint({ beforeDocument: before, afterDocument: after,
      beforeHistory, state: { document: after, history: { ...history, undoStack } }, expectedCommand: agent, actionDigest: DIGEST });
    expect(capture(history.undoStack)).toMatchObject({ ok: true });
    expect(capture([heavy, cheap, agent])).toEqual({ ok: false, reason: 'history-transition-invalid' });
    expect(capture([command('Foreign'), agent])).toEqual({ ok: false, reason: 'history-transition-invalid' });
  });

  it('never undoes after an ABA replacement or two intervening commands', async () => {
    const { before, after } = documents();
    const agentCommand = command();
    const originalHistory = pushCommand(createHistoryState(), agentCommand);
    const runtime = runtimeFor(before, after, originalHistory);
    const checkpoint = checkpointFor(runtime, before, after);

    // Same id/revision/content is not enough: the exact after object is the witness.
    runtime.state = { ...runtime.state, document: { ...after } };
    await expect(revertAgentMutationCheckpoint(checkpoint, { getState: () => runtime.state, executionGate: immediateGate() }))
      .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'checkpoint-no-longer-current' });
    expect(runtime.undoCalls).toBe(0);

    const fresh = runtimeFor(before, after, originalHistory);
    const second = pushCommand(fresh.state.history, command('Human edit one'));
    fresh.state = { ...fresh.state, history: pushCommand(second, command('Human edit two')) };
    const secondCheckpoint = checkpointFor(runtimeFor(before, after, originalHistory), before, after);
    await expect(revertAgentMutationCheckpoint(secondCheckpoint, { getState: () => fresh.state, executionGate: immediateGate() }))
      .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'history-no-longer-current' });
    expect(fresh.undoCalls).toBe(0);
  });

  it('treats unavailable locks, throwing undo, and reentrant post-undo changes as terminal uncertainty', async () => {
    const { before, after } = documents();
    const cmd = command();
    const runtime = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    const unavailable = checkpointFor(runtime, before, after);
    await expect(revertAgentMutationCheckpoint(unavailable, { getState: () => runtime.state, executionGate: { runExclusive: async () => { throw new Error('lock'); } } }))
      .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'execution-lock-unavailable' });

    const throwingRuntime = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    throwingRuntime.state = { ...throwingRuntime.state, undo: () => { throw new Error('partial'); } };
    await expect(revertAgentMutationCheckpoint(checkpointFor(throwingRuntime, before, after), { getState: () => throwingRuntime.state, executionGate: immediateGate() }))
      .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'undo-threw-or-state-uncertain' });

    const reentrant = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    const originalUndo = reentrant.state.undo;
    reentrant.state = { ...reentrant.state, undo: () => {
      originalUndo();
      reentrant.state = { ...reentrant.state, document: { ...before } };
    } };
    await expect(revertAgentMutationCheckpoint(checkpointFor(reentrant, before, after), { getState: () => reentrant.state, executionGate: immediateGate() }))
      .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'undo-postcondition-failed' });
  });

  it('checks run liveness after acquiring the gate and before native undo', async () => {
    const { before, after } = documents();
    const cmd = command();
    const runtime = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    const checkpoint = checkpointFor(runtime, before, after);

    await expect(revertAgentMutationCheckpoint(checkpoint, {
      getState: () => runtime.state,
      executionGate: immediateGate(),
      assertActive: () => false,
    })).resolves.toMatchObject({ outcome: 'not-reverted', reason: 'run-no-longer-active' });
    expect(runtime.undoCalls).toBe(0);
    await expect(revertAgentMutationCheckpoint(checkpoint, {
      getState: () => runtime.state,
      executionGate: immediateGate(),
      assertActive: () => true,
    })).resolves.toMatchObject({ outcome: 'not-reverted', reason: 'already-reverted' });
  });

  it('keeps document and history witnesses opaque across serialization, clone, spread, and prototype pollution', async () => {
    const { before, after } = documents();
    const cmd = command('Sensitive layer name');
    const runtime = runtimeFor(before, after, pushCommand(createHistoryState(), cmd));
    const checkpoint = checkpointFor(runtime, before, after);

    expect(Object.getPrototypeOf(checkpoint)).toBeNull();
    expect(Object.isFrozen(checkpoint)).toBe(true);
    expect(Object.keys(checkpoint)).toEqual([]);
    expect(JSON.stringify(checkpoint)).toBe('{}');
    expect({ ...checkpoint }).toEqual({});
    const cloned = structuredClone(checkpoint) as typeof checkpoint;
    expect(JSON.stringify(cloned)).toBe('{}');

    Object.defineProperty(Object.prototype, 'afterDocument', { value: after, configurable: true });
    try {
      await expect(revertAgentMutationCheckpoint(checkpoint, { getState: () => runtime.state, executionGate: immediateGate() }))
        .resolves.toMatchObject({ outcome: 'reverted', revisionAfter: before.revision });
      // A structured clone does not carry the private capability proof and can
      // therefore never trigger a second undo.
      await expect(revertAgentMutationCheckpoint(cloned, { getState: () => runtime.state, executionGate: immediateGate() }))
        .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'already-reverted' });
      expect(runtime.undoCalls).toBe(1);
    } finally {
      delete (Object.prototype as { afterDocument?: unknown }).afterDocument;
    }
  });

  it.each(['open stroke', 'step on disk'])('takes back only its own step, and says so only when it is done (%s)', async (kind) => {
    const previous = useEditorStore.getState();
    const before = createBlankDocument(20, 20, 'Before');
    const beforeHistory = createHistoryState();
    const commit = (from: Document, name: string) => {
      useEditorStore.getState().commitCompletedDocumentResourceCommand(name, from, { ...from, name }, () => {}, () => {});
      return useEditorStore.getState();
    };
    let unregister = () => {};
    try {
      useEditorStore.setState({ document: before, history: beforeHistory, dirty: false });
      const state = commit(before, 'Agent');
      const agent = state.history.undoStack[0]!;
      const captured = captureAgentMutationCheckpoint({ beforeDocument: before, afterDocument: state.document!, beforeHistory, state, expectedCommand: agent, actionDigest: DIGEST });
      if (!captured.ok) throw new Error(captured.reason);
      if (kind === 'open stroke') {
        unregister = registerPendingRasterCommit(() => { unregister(); commit(useEditorStore.getState().document!, 'Stroke'); });
      } else {
        let onDisk = true;
        agent.spill = { canSpill: () => false, residentMemoryBytes: () => 0, needsHydration: () => onDisk, beginSpill: async () => false,
          hydrate: async () => { await Promise.resolve(); onDisk = false; return true; } };
      }
      const receipt = await revertAgentMutationCheckpoint(captured.checkpoint, { getState: () => useEditorStore.getState(), executionGate: immediateGate() });
      const { history } = useEditorStore.getState();
      if (kind === 'open stroke') {
        expect(receipt).toMatchObject({ outcome: 'not-reverted', reason: 'history-no-longer-current' });
        expect(hasPendingRasterCommit()).toBe(true);
        expect(history.undoStack).toEqual([agent]);
      } else {
        expect(receipt).toMatchObject({ outcome: 'reverted' });
        expect(history.redoStack).toEqual([agent]);
      }
    } finally {
      unregister();
      useEditorStore.setState({ document: previous.document, history: previous.history, dirty: previous.dirty });
    }
  });

  it('reverts a real completed resource command through the store and proves the intentional undo revision bump', async () => {
    const previous = useEditorStore.getState();
    const before = createBlankDocument(20, 20, 'Resource checkpoint');
    const beforeHistory = createHistoryState();
    let resourceRestored = false;
    try {
      useEditorStore.setState({ document: before, history: beforeHistory, dirty: false });
      resourceRestored = true; // The resource mutation has already been applied before commit.
      const witness = useEditorStore.getState().commitCompletedResourceCommand(
        'Agent resource mutation',
        () => { resourceRestored = true; },
        () => { resourceRestored = false; },
      );
      const after = useEditorStore.getState().document;
      const command = useEditorStore.getState().history.undoStack[useEditorStore.getState().history.undoStack.length - 1];
      expect(witness?.revision).toBe(before.revision + 1);
      expect(after?.revision).toBe(before.revision + 1);
      expect(command).toBeDefined();
      if (!after || !command) throw new Error('Expected committed resource command.');
      const captured = captureAgentMutationCheckpoint({
        beforeDocument: before,
        afterDocument: after,
        beforeHistory,
        state: useEditorStore.getState(),
        expectedCommand: command,
        actionDigest: DIGEST,
      });
      if (!captured.ok) throw new Error('Expected resource checkpoint: ' + captured.reason);

      await expect(revertAgentMutationCheckpoint(captured.checkpoint, {
        getState: () => useEditorStore.getState(),
        executionGate: immediateGate(),
      })).resolves.toEqual({
        outcome: 'reverted', actionDigest: DIGEST, revisionAfter: before.revision + 2, requiresVisualReview: true,
      });
      expect(resourceRestored).toBe(false);
      expect(useEditorStore.getState().history.undoStack).toEqual([]);
      expect(useEditorStore.getState().history.redoStack).toEqual([command]);
      expect(useEditorStore.getState().document).toMatchObject({ id: before.id, revision: before.revision + 2 });
    } finally {
      useEditorStore.setState({ document: previous.document, history: previous.history, dirty: previous.dirty });
    }
  });

  it('reverts an exact raster-resource checkpoint from revision 7 to its revision-6 document identity', async () => {
    const previous = useEditorStore.getState();
    const before = createBlankDocument(20, 20, 'Exact raster checkpoint');
    before.revision = 6;
    const beforeHistory = createHistoryState();
    let pixels = 'before-flip';
    try {
      useEditorStore.setState({ document: before, history: beforeHistory, dirty: false });
      pixels = 'after-horizontal-flip'; // The exact raster write completed before history publication.
      const afterDraft = { ...before };
      const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
        'Agent Flip Horizontal',
        before,
        afterDraft,
        () => { pixels = 'after-horizontal-flip'; },
        () => { pixels = 'before-flip'; },
      );
      const state = useEditorStore.getState();
      const after = state.document;
      const command = state.history.undoStack[state.history.undoStack.length - 1];
      expect(witness).toMatchObject({ documentId: before.id, revision: 7 });
      expect(after?.revision).toBe(7);
      if (!after || !command) throw new Error('Expected exact raster resource command.');
      const captured = captureAgentMutationCheckpoint({
        beforeDocument: before,
        afterDocument: after,
        beforeHistory,
        state,
        expectedCommand: command,
        actionDigest: DIGEST,
      });
      if (!captured.ok) throw new Error('Expected exact raster checkpoint: ' + captured.reason);

      await expect(revertAgentMutationCheckpoint(captured.checkpoint, {
        getState: () => useEditorStore.getState(),
        executionGate: immediateGate(),
      })).resolves.toEqual({
        outcome: 'reverted', actionDigest: DIGEST, revisionAfter: 6, requiresVisualReview: true,
      });
      expect(pixels).toBe('before-flip');
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history.undoStack).toEqual([]);
      expect(useEditorStore.getState().history.redoStack).toEqual([command]);
    } finally {
      useEditorStore.setState({ document: previous.document, history: previous.history, dirty: previous.dirty });
    }
  });

  it('rejects a substituted revision-6 document after exact raster-resource undo', async () => {
    const before = createBlankDocument(20, 20, 'Exact raster identity');
    before.revision = 6;
    const after = { ...before, revision: 7 };
    const cmd = command('Agent Flip Horizontal');
    const history = pushCommand(createHistoryState(), cmd);
    const runtime: MutableRuntime = { state: { document: after, history, undo: () => undefined }, undoCalls: 0 };
    runtime.state = {
      ...runtime.state,
      undo: () => {
        runtime.undoCalls += 1;
        const result = undoCommand(runtime.state.history);
        result.command?.undo();
        // Same ID and revision cannot stand in for the captured document.
        runtime.state = { ...runtime.state, document: { ...before }, history: result.history };
      },
    };
    const checkpoint = checkpointFor(runtime, before, after);

    await expect(revertAgentMutationCheckpoint(checkpoint, {
      getState: () => runtime.state,
      executionGate: immediateGate(),
    })).resolves.toMatchObject({ outcome: 'not-reverted', reason: 'undo-postcondition-failed' });
    expect(runtime.undoCalls).toBe(1);
  });

  it('fails closed after resource undo if a callback corrupts the model or reenters history', async () => {
    const previous = useEditorStore.getState();
    const before = createBlankDocument(20, 20, 'Resource corruption');
    const beforeHistory = createHistoryState();
    try {
      useEditorStore.setState({ document: before, history: beforeHistory, dirty: false });
      const commit = (undo: () => void) => {
        useEditorStore.getState().commitCompletedResourceCommand('Corrupt resource', () => undefined, undo);
        const after = useEditorStore.getState().document;
        const command = useEditorStore.getState().history.undoStack[useEditorStore.getState().history.undoStack.length - 1];
        if (!after || !command) throw new Error('Expected resource command.');
        const captured = captureAgentMutationCheckpoint({
          beforeDocument: before, afterDocument: after, beforeHistory, state: useEditorStore.getState(), expectedCommand: command, actionDigest: DIGEST,
        });
        if (!captured.ok) throw new Error('Expected resource checkpoint: ' + captured.reason);
        return captured.checkpoint;
      };

      const corrupt = commit(() => {
        useEditorStore.setState((state) => ({ document: state.document ? { ...state.document, width: state.document.width + 1 } : null }));
      });
      await expect(revertAgentMutationCheckpoint(corrupt, { getState: () => useEditorStore.getState(), executionGate: immediateGate() }))
        .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'undo-postcondition-failed' });

      useEditorStore.setState({ document: before, history: beforeHistory, dirty: false });
      const reentrant = commit(() => {
        useEditorStore.getState().commitCompletedResourceCommand('Reentrant human edit', () => undefined, () => undefined);
      });
      await expect(revertAgentMutationCheckpoint(reentrant, { getState: () => useEditorStore.getState(), executionGate: immediateGate() }))
        .resolves.toMatchObject({ outcome: 'not-reverted', reason: 'undo-threw-or-state-uncertain' });
    } finally {
      useEditorStore.setState({ document: previous.document, history: previous.history, dirty: previous.dirty });
    }
  });
});
