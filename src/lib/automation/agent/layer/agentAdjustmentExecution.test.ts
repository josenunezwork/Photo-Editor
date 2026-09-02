import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState, pushCommand, type Command } from '@/state/history';
import { createFullSelection } from '@/model/Selection';

import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeAgentAddAdjustmentV1 } from './agentAdjustmentExecution';

function fixture(revision = 8) {
  const group = createGroupLayer({ id: 'group-private-id', name: 'Private group', width: 20, height: 20 });
  const raster = createRasterLayer({ id: 'raster-private-id', name: 'Confidential raster', width: 20, height: 20, parentId: group.id });
  const adjustment = createAdjustmentLayer({ id: 'adjustment-private-id', name: 'Private grade', width: 20, height: 20, parentId: group.id, effects: [] });
  const document = createDocument({ id: 'document-private-id', name: 'Sensitive document', width: 20, height: 20, layers: [group, raster, adjustment], activeLayerId: raster.id });
  document.revision = revision;
  return document;
}

function documentBinding(document = fixture()) {
  return { documentId: document.id, revision: document.revision };
}

function layerBinding(document = fixture()) {
  return { documentId: document.id, revision: document.revision, handle: 'layer-2' };
}

function gate() {
  return new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'agent-adjustment-test' });
}

function last<T>(items: readonly T[]): T | undefined {
  return items[items.length - 1];
}

function retainedCommand(label: string, memoryBytes = 0): Command {
  return { label, memoryBytes, do: () => undefined, undo: () => undefined };
}

async function withFaultyCommitWitness(
  witnessFor: (beforeRevision: number, documentId: string) => unknown,
): Promise<Awaited<ReturnType<typeof executeAgentAddAdjustmentV1>>> {
  const document = fixture();
  useEditorStore.getState().setDocument(document);
  const original = useEditorStore.getState().commitDocumentChange;
  useEditorStore.setState({
    commitDocumentChange: (label, before, after, options) => {
      original(label, before, after, options);
      return witnessFor(before.revision, before.id) as never;
    },
  });
  try {
    return await executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), {
      action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 },
    }, { expectedDocument: document, gate: gate() });
  } finally {
    useEditorStore.setState({ commitDocumentChange: original });
  }
}

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('agent adjustment execution', () => {
  it.each(['document', 'layer'] as const)('rejects a live selection at the acquired fence for %s adjustments', async (target) => {
    const document = fixture();
    document.selection = createFullSelection(document.width, document.height);
    useEditorStore.getState().setDocument(document);
    const input = target === 'document'
      ? { action: 'add', target, op: 'exposure', params: { exposure: .2 } }
      : { action: 'add', target, layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 } };
    await expect(executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), input, { expectedDocument: document, gate: gate() }))
      .resolves.toEqual({ code: 'selection-active' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    document.selection = null;
    await expect(executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), input, { expectedDocument: document, gate: gate() }))
      .resolves.toMatchObject({ code: 'committed' });
  });

  it('adds a layer effect atomically with one history entry, a private receipt, and undo/redo', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const outcome = await executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), {
      action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .3, saturation: .1 }, opacityBps: 8500,
    }, { expectedDocument: document, gate: gate() });

    expect(outcome).toEqual({ code: 'committed', receipt: { target: 'layer', op: 'vibrance', revisionBefore: 8, revisionAfter: 9 } });
    expect(JSON.stringify(outcome)).not.toContain('private');
    expect(last(useEditorStore.getState().document?.layers[1]?.effects ?? [])).toMatchObject({ type: 'vibrance', params: { vibrance: .3, saturation: .1 }, opacity: .85 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Add Agent Adjustment');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers[1]?.effects).toHaveLength(0);
    useEditorStore.getState().redo();
    expect(last(useEditorStore.getState().document?.layers[1]?.effects ?? [])?.type).toBe('vibrance');
  });

  it('adds a document adjustment layer without disturbing the active layer', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const outcome = await executeAgentAddAdjustmentV1(documentBinding(document), null, {
      action: 'add', target: 'document', op: 'exposure', params: { exposure: 1 },
    }, { expectedDocument: document, gate: gate() });
    expect(outcome.code).toBe('committed');
    expect(useEditorStore.getState().document?.activeLayerId).toBe('raster-private-id');
    expect(last(useEditorStore.getState().document?.layers ?? [])).toMatchObject({ type: 'adjustment', adjustmentScope: 'backdrop', effects: [{ type: 'exposure', params: { exposure: 1, blackLevel: 0 } }] });
  });

  it('fails closed for stale, ABA, locked, incompatible, invalid, and unavailable cases', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const input = { action: 'add', target: 'layer', layer: 'layer-2', op: 'sharpen', params: { scale: 1 } };
    expect((await executeAgentAddAdjustmentV1({ ...documentBinding(document), revision: 7 }, layerBinding(document), input, { gate: gate() })).code).toBe('revision-changed');
    expect((await executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), { ...input, op: 'levels' }, { gate: gate() })).code).toBe('invalid-adjustment');
    document.layers[1]!.locked = true;
    expect((await executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), input, { gate: gate() })).code).toBe('target-locked');
    document.layers[1]!.locked = false;
    expect((await executeAgentAddAdjustmentV1(documentBinding(document), { ...layerBinding(document), handle: 'layer-3' }, { ...input, layer: 'layer-3' }, { gate: gate() })).code).toBe('target-incompatible');

    const replacement = { ...document, layers: [...document.layers] };
    useEditorStore.getState().setDocument(replacement);
    expect((await executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), input, { expectedDocument: document, gate: gate() })).code).toBe('document-changed');
    expect((await executeAgentAddAdjustmentV1(documentBinding(replacement), layerBinding(replacement), input, { gate: new AutomationExecutionGate() })).code).toBe('lock-unavailable');
  });

  it('rejects an opaque binding whose handle does not exactly match the requested action handle', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const outcome = await executeAgentAddAdjustmentV1(documentBinding(document), {
      ...layerBinding(document),
      handle: 'layer-1',
    }, {
      action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 },
    }, { expectedDocument: document, gate: gate() });

    expect(outcome).toEqual({ code: 'handle-invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('rechecks state after lock acquisition before committing', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let release: (() => void) | undefined;
    const manager = {
      request: async <T>(_name: string, _options: { mode: 'exclusive' }, callback: () => Promise<T> | T): Promise<T> => {
        await new Promise<void>((resolve) => { release = resolve; });
        return callback();
      },
    };
    const pending = executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), {
      action: 'add', target: 'layer', layer: 'layer-2', op: 'color-temperature', params: { temperature: .2 },
    }, { expectedDocument: document, gate: new AutomationExecutionGate({ lockManager: manager }) });
    await Promise.resolve();
    useEditorStore.getState().setDocument({ ...document, layers: [...document.layers] });
    release?.();
    await expect(pending).resolves.toEqual({ code: 'document-changed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('does not mutate when the caller cancels while work is queued for the lock', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let release: (() => void) | undefined;
    let active = true;
    const manager = {
      request: async <T>(_name: string, _options: { mode: 'exclusive' }, callback: () => Promise<T> | T): Promise<T> => {
        await new Promise<void>((resolve) => { release = resolve; });
        return callback();
      },
    };
    const pending = executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), {
      action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 },
    }, {
      expectedDocument: document,
      assertActive: () => active,
      gate: new AutomationExecutionGate({ lockManager: manager }),
    });
    await Promise.resolve();
    active = false;
    release?.();

    await expect(pending).resolves.toEqual({ code: 'cancelled' });
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('settles an AbortSignal cancellation before a queued lock holder releases', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const queuedGate = new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'adjustment-abort-witness' });
    let release!: () => void;
    let acquired!: () => void;
    const acquiredLock = new Promise<void>((resolve) => { acquired = resolve; });
    const holder = queuedGate.runExclusive(() => new Promise<void>((resolve) => { release = resolve; acquired(); }));
    await acquiredLock;
    const controller = new AbortController();
    const pending = executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), {
      action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 },
    }, { expectedDocument: document, gate: queuedGate, signal: controller.signal });
    controller.abort();
    await expect(pending).resolves.toEqual({ code: 'cancelled' });
    expect(useEditorStore.getState().document).toBe(document);
    release(); await holder;
  });

  it.each([
    ['a witness for another document', (revision: number, _documentId: string) => ({ documentId: 'another-document', revision: revision + 1 })],
    ['a stale witness revision', (revision: number, documentId: string) => ({ documentId, revision })],
    ['a skipped witness revision', (revision: number, documentId: string) => ({ documentId, revision: revision + 2 })],
    ['no witness', () => null],
  ])('reports uncertain state without a receipt when a real store commit publishes but the witness is invalid for %s', async (_name, faultyWitness) => {
    const outcome = await withFaultyCommitWitness(faultyWitness);

    expect(outcome).toEqual({ code: 'commit-state-uncertain' });
    expect(outcome).not.toHaveProperty('receipt');
    // The fault injection delegates to the genuine store commit first; the
    // executor must not misreport that state as an agent-confirmed commit.
    expect(useEditorStore.getState().document?.revision).toBe(9);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('reports uncertain state when the real store commits and the wrapper throws afterwards', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({
      commitDocumentChange: (label, before, after, options) => {
        original(label, before, after, options);
        throw new Error('published then threw');
      },
    });
    try {
      const outcome = await executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), {
        action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 },
      }, { expectedDocument: document, gate: gate() });
      expect(outcome).toEqual({ code: 'commit-state-uncertain' });
      expect(useEditorStore.getState().document?.revision).toBe(9);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally {
      useEditorStore.setState({ commitDocumentChange: original });
    }
  });

  it('reports a true prepublication throw as commit-failed', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({ commitDocumentChange: () => { throw new Error('before publication'); } });
    try {
      await expect(executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), {
        action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 },
      }, { expectedDocument: document, gate: gate() })).resolves.toEqual({ code: 'commit-failed' });
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally {
      useEditorStore.setState({ commitDocumentChange: original });
    }
  });

  it('rejects a valid-looking N+1 witness/history when the published document is not the planned adjustment', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({
      commitDocumentChange: (label, before, _after, options) => original(label, before, { ...before, layers: before.layers }, options),
    });
    try {
      const outcome = await executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), {
        action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 },
      }, { expectedDocument: document, gate: gate() });
      expect(outcome).toEqual({ code: 'commit-state-uncertain' });
      expect(useEditorStore.getState().document?.revision).toBe(9);
      expect(useEditorStore.getState().document?.layers[1]?.effects).toHaveLength(0);
    } finally { useEditorStore.setState({ commitDocumentChange: original }); }
  });

  it('accepts a valid adjacent commit when the 120-entry depth cap trims the oldest command', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let history = createHistoryState(120);
    for (let index = 0; index < 120; index += 1) history = pushCommand(history, retainedCommand(`Earlier ${index}`));
    const oldestBefore = history.undoStack[0];
    const nextOldestBefore = history.undoStack[1];
    useEditorStore.setState({ history });

    const outcome = await executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), {
      action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 },
    }, { expectedDocument: document, gate: gate() });

    expect(outcome).toEqual({ code: 'committed', receipt: { target: 'layer', op: 'vibrance', revisionBefore: 8, revisionAfter: 9 } });
    const undo = useEditorStore.getState().history.undoStack;
    expect(undo).toHaveLength(120);
    expect(undo).not.toContain(oldestBefore);
    expect(undo[0]).toBe(nextOldestBefore);
    expect(last(undo)?.label).toBe('Add Agent Adjustment');
  });

  it('accepts a valid adjacent commit when memory trimming removes an oldest prefix', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    // A lowered cap can leave retained history temporarily over budget until
    // the next completed command runs its normal trim pass.
    const first = retainedCommand('Earlier large 1', 80);
    const second = retainedCommand('Earlier large 2', 80);
    const history = { ...createHistoryState(120, 100), undoStack: [first, second], estimatedMemoryBytes: 160 };
    useEditorStore.setState({ history });

    const outcome = await executeAgentAddAdjustmentV1(documentBinding(document), layerBinding(document), {
      action: 'add', target: 'layer', layer: 'layer-2', op: 'vibrance', params: { vibrance: .2 },
    }, { expectedDocument: document, gate: gate() });

    expect(outcome.code).toBe('committed');
    const undo = useEditorStore.getState().history.undoStack;
    expect(undo).toEqual([second, expect.objectContaining({ label: 'Add Agent Adjustment' })]);
  });
});
