import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { Command } from '@/state/history';

import { executeExactAgentResourceCommand, type AgentExactResourceAdapter, type AgentExactResourcePlan } from './agentExactResourceCommand';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';

function fixture() {
  const layer = createRasterLayer({ id: 'private-layer', name: 'Private', width: 8, height: 8 });
  const document = createDocument({ id: 'private-document', name: 'Private', width: 8, height: 8, layers: [layer], activeLayerId: layer.id });
  document.revision = 6;
  return document;
}
function gate() { return new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'exact-agent-resource-test' }); }
type Snapshot = Readonly<{ source: string; mask: string }>;

function harness(document: ReturnType<typeof fixture>, overrides: Partial<AgentExactResourceAdapter<{ direction: string }, Snapshot>> = {}) {
  const binding = Object.freeze({ local: true }); const runtime = Object.freeze({ renderer: true });
  let pixels: Snapshot = { source: 'source-before', mask: 'mask-before' };
  const disposed: Snapshot[] = [];
  const adapter: AgentExactResourceAdapter<{ direction: string }, Snapshot> = {
    resolveBinding: () => binding,
    currentRuntimeIdentity: () => runtime,
    editSessionIsIdle: () => true,
    assessTarget: () => 'ok',
    estimateSnapshotBytes: () => 32,
    capture: () => ({ ...pixels }),
    snapshotBytes: () => 32,
    apply: () => { pixels = { source: 'source-after', mask: 'mask-after' }; },
    captureAfter: () => ({ ...pixels }),
    verify: (_plan, before, after) => before.source !== after.source && before.mask !== after.mask,
    restoreChecked: (_plan, before) => { pixels = { ...before }; },
    snapshotsEqual: (left, right) => left.source === right.source && left.mask === right.mask,
    disposeUnowned: (snapshot) => { disposed.push(snapshot); },
    ...overrides,
  };
  const plan: AgentExactResourcePlan<{ direction: string }> = {
    operation: 'flip-horizontal', localPlan: { direction: 'horizontal' }, binding, runtimeIdentity: runtime,
    after: { ...document }, label: 'Agent Flip Horizontal', maxSnapshotBytes: 64,
    selectionPolicy: 'empty',
  };
  return { adapter, plan, pixels: () => pixels, disposed };
}

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('exact agent resource command', () => {
  it('commits a source-and-mask transaction and only returns an inert review receipt', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const fake = harness(document);
    const outcome = await executeExactAgentResourceCommand({ expectedDocument: document, plan: fake.plan, adapter: fake.adapter, gate: gate() });
    expect(outcome).toEqual({ code: 'committed', receipt: { operation: 'flip-horizontal', revisionBefore: 6, revisionAfter: 7, requiresVisualReview: true } });
    expect(Object.isFrozen(outcome.receipt)).toBe(true); expect(JSON.stringify(outcome)).not.toContain('private');
    expect(fake.pixels()).toEqual({ source: 'source-after', mask: 'mask-after' });
    // Only the final verification copy is disposable; history retains exact
    // before and after snapshots for native undo/redo.
    expect(fake.disposed).toHaveLength(1);
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(64);
    useEditorStore.getState().undo(); expect(fake.pixels()).toEqual({ source: 'source-before', mask: 'mask-before' });
    useEditorStore.getState().redo(); expect(fake.pixels()).toEqual({ source: 'source-after', mask: 'mask-after' });
    const undoStack = useEditorStore.getState().history.undoStack;
    const retainedCommand = undoStack[undoStack.length - 1]!;
    useEditorStore.getState().clearHistory();
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(0);
    expect(() => retainedCommand.undo()).toThrow('retired');
    expect(() => retainedCommand.do()).toThrow('retired');
  });

  it('accepts an exact resource command after manual Clear retains its Undo selection buffer', async () => {
    const document = fixture();
    document.selection = createFullSelection(8, 8);
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().selectNone();
    const cleared = useEditorStore.getState().document!;
    const fake = harness(cleared);

    await expect(executeExactAgentResourceCommand({ expectedDocument: cleared, plan: fake.plan, adapter: fake.adapter, gate: gate() }))
      .resolves.toMatchObject({ code: 'committed' });
    // Clear retires the mask, so History holds it as one 8-bit snapshot (ADR 0258) beside this command's 64 bytes.
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(8 * 8 * Uint8Array.BYTES_PER_ELEMENT + 64);
    useEditorStore.getState().undo();
    expect(fake.pixels()).toEqual({ source: 'source-before', mask: 'mask-before' });
    expect(useEditorStore.getState().document!.selection).toBeNull();
    useEditorStore.getState().undo();
    const restored = useEditorStore.getState().document!.selection!;
    expect(restored.bounds).toEqual({ x: 0, y: 0, w: 8, h: 8 });
    expect([...restored.data]).toEqual(Array.from({ length: 64 }, () => 1));
  });

  it('reports a clean commit while older steps are still being written to disk', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const fake = harness(document);
    const paint = (index: number): Command => ({ label: `Paint ${index}`, do: () => {}, undo: () => {}, memoryBytes: 1000, spill: {
      canSpill: () => true, residentMemoryBytes: () => 1000, needsHydration: () => false, beginSpill: () => new Promise(() => {}), hydrate: async () => true } });
    const undoStack = Array.from({ length: 20 }, (_, index) => paint(index));
    useEditorStore.setState({ history: { ...useEditorStore.getState().history, undoStack, maxMemoryBytes: 20030, estimatedMemoryBytes: 20000 } });
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: fake.plan, adapter: fake.adapter, gate: gate() }))
      .resolves.toMatchObject({ code: 'committed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(21);
  });

  it('fences stale state while queued and cancellation before resource capture', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const fake = harness(document);
    let release!: () => void; const held = new Promise<void>((resolve) => { release = resolve; }); const queued = gate(); const holder = queued.runExclusive(() => held);
    const pending = executeExactAgentResourceCommand({ expectedDocument: document, plan: fake.plan, adapter: fake.adapter, gate: queued });
    useEditorStore.getState().setDocument({ ...document, layers: [...document.layers] }); release(); await holder;
    await expect(pending).resolves.toEqual({ code: 'stale' });
    const current = fixture(); useEditorStore.getState().setDocument(current); const abort = new AbortController(); abort.abort();
    await expect(executeExactAgentResourceCommand({ expectedDocument: current, plan: harness(current).plan, adapter: harness(current).adapter, gate: gate(), signal: abort.signal })).resolves.toEqual({ code: 'cancelled' });
  });

  it('rejects budget, selection, edit session, target and renderer eligibility before capture', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); let captured = 0;
    const oversized = harness(document, { estimateSnapshotBytes: () => 65, capture: () => { captured += 1; return { source: 'x', mask: 'x' }; } });
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: oversized.plan, adapter: oversized.adapter, gate: gate() })).resolves.toEqual({ code: 'capability' }); expect(captured).toBe(0);
    document.selection = createFullSelection(8, 8); const selection = harness(document);
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: selection.plan, adapter: selection.adapter, gate: gate() })).resolves.toEqual({ code: 'selection' }); document.selection = null;
    const session = harness(document, { editSessionIsIdle: () => false });
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: session.plan, adapter: session.adapter, gate: gate() })).resolves.toEqual({ code: 'edit-session' });
    const locked = harness(document, { assessTarget: () => 'locked' }); const lockedPlan = locked.plan;
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: lockedPlan, adapter: locked.adapter, gate: gate() })).resolves.toEqual({ code: 'locked' });
  });

  it('rolls back partial writes and distinguishes failed rollback integrity', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); let pixels: Snapshot = { source: 'before', mask: 'before-mask' };
    const partial = harness(document, {
      apply: () => { pixels = { source: 'partial', mask: 'partial-mask' }; throw new Error('partial'); },
      capture: () => ({ source: 'before', mask: 'before-mask' }), captureAfter: () => ({ ...pixels }),
      restoreChecked: () => { pixels = { source: 'before', mask: 'before-mask' }; },
    });
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: partial.plan, adapter: partial.adapter, gate: gate() })).resolves.toEqual({ code: 'prepare-failed' }); expect(pixels).toEqual({ source: 'before', mask: 'before-mask' });
    const bad = harness(document, { verify: () => false, restoreChecked: () => undefined, captureAfter: () => ({ source: 'different', mask: 'different' }) });
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: bad.plan, adapter: bad.adapter, gate: gate() })).resolves.toEqual({ code: 'rollback-integrity-failed' });
  });

  it('never cleans up or rolls back an uncertain publication, and reports renderer recovery separately', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const fake = harness(document); const original = useEditorStore.getState().commitCompletedDocumentResourceCommand;
    useEditorStore.setState({ commitCompletedDocumentResourceCommand: (...args) => { const witness = original(...args); return { documentId: 'wrong', revision: witness?.revision ?? 0 }; } });
    try {
      await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: fake.plan, adapter: fake.adapter, gate: gate() })).resolves.toEqual({ code: 'commit-state-uncertain' });
      expect(fake.pixels()).toEqual({ source: 'source-after', mask: 'mask-after' }); expect(fake.disposed).toHaveLength(0); expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally { useEditorStore.setState({ commitCompletedDocumentResourceCommand: original }); }
    const next = useEditorStore.getState().document!; const rehome = harness(next); const swapped = Object.freeze({ renderer: 'new' });
    const changing = { ...rehome.adapter, currentRuntimeIdentity: () => swapped };
    // The plan intentionally expects the old runtime and proves that a committed resource remains undoable but unavailable.
    const plan = { ...rehome.plan, runtimeIdentity: rehome.plan.runtimeIdentity };
    // Preflight must pass; use a runtime that flips only after apply.
    let calls = 0; const afterCommit = { ...changing, currentRuntimeIdentity: () => (++calls < 4 ? plan.runtimeIdentity : swapped), restoreChecked: () => { throw new Error('new renderer rejected exact restore'); } };
    await expect(executeExactAgentResourceCommand({ expectedDocument: next, plan, adapter: afterCommit, gate: gate() })).resolves.toMatchObject({ code: 'committed-renderer-unavailable' });
  });

  it('uses the captured postcondition for redo, never replays a non-idempotent apply, and rolls back a prepublication commit failure', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); let calls = 0; let pixels: Snapshot = { source: 'source-before', mask: 'mask-before' };
    const fake = harness(document, {
      apply: () => { calls += 1; pixels = { source: `operation-${calls}`, mask: `mask-${calls}` }; },
      capture: () => ({ ...pixels }), captureAfter: () => ({ ...pixels }),
      restoreChecked: (_plan, snapshot) => { pixels = { ...snapshot }; },
    });
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: fake.plan, adapter: fake.adapter, gate: gate() })).resolves.toMatchObject({ code: 'committed' });
    expect(pixels).toEqual({ source: 'operation-1', mask: 'mask-1' }); useEditorStore.getState().undo(); expect(pixels).toEqual({ source: 'source-before', mask: 'mask-before' }); useEditorStore.getState().redo(); expect(pixels).toEqual({ source: 'operation-1', mask: 'mask-1' }); expect(calls).toBe(1);
    const next = fixture(); useEditorStore.getState().setDocument(next); const failed = harness(next); const original = useEditorStore.getState().commitCompletedDocumentResourceCommand;
    useEditorStore.setState({ commitCompletedDocumentResourceCommand: () => { throw new Error('before publish'); } });
    try {
      await expect(executeExactAgentResourceCommand({ expectedDocument: next, plan: failed.plan, adapter: failed.adapter, gate: gate() })).resolves.toEqual({ code: 'commit-failed' });
      expect(failed.pixels()).toEqual({ source: 'source-before', mask: 'mask-before' });
    } finally { useEditorStore.setState({ commitCompletedDocumentResourceCommand: original }); }
  });

  it('proves final bytes after publication, rehomes a changed renderer, and rejects an oversized after snapshot', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); let live: Snapshot = { source: 'before', mask: 'before-mask' };
    const changed = harness(document, {
      capture: () => ({ ...live }), captureAfter: () => ({ ...live }),
      apply: () => { live = { source: 'after', mask: 'after-mask' }; }, restoreChecked: (_plan, snapshot) => { live = { ...snapshot }; },
    });
    const original = useEditorStore.getState().commitCompletedDocumentResourceCommand;
    useEditorStore.setState({ commitCompletedDocumentResourceCommand: (...args) => { const witness = original(...args); live = { source: 'subscriber-write', mask: 'subscriber-mask' }; return witness; } });
    try {
      await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: changed.plan, adapter: changed.adapter, gate: gate() })).resolves.toMatchObject({ code: 'committed' });
      expect(live).toEqual({ source: 'after', mask: 'after-mask' });
    } finally { useEditorStore.setState({ commitCompletedDocumentResourceCommand: original }); }

    const next = fixture(); useEditorStore.getState().setDocument(next); let runtime: object = Object.freeze({ renderer: 'old' }); let moved: Snapshot = { source: 'before', mask: 'before-mask' };
    const rehome = harness(next, {
      currentRuntimeIdentity: () => runtime, capture: () => ({ ...moved }), captureAfter: () => ({ ...moved }),
      apply: () => { moved = { source: 'after', mask: 'after-mask' }; }, restoreChecked: (_plan, snapshot) => { moved = { ...snapshot }; },
    });
    const rehomePlan = { ...rehome.plan, runtimeIdentity: runtime };
    useEditorStore.setState({ commitCompletedDocumentResourceCommand: (...args) => { const witness = original(...args); runtime = Object.freeze({ renderer: 'new' }); moved = { source: 'lost', mask: 'lost-mask' }; return witness; } });
    try {
      await expect(executeExactAgentResourceCommand({ expectedDocument: next, plan: rehomePlan, adapter: rehome.adapter, gate: gate() })).resolves.toMatchObject({ code: 'committed' });
      expect(moved).toEqual({ source: 'after', mask: 'after-mask' });
    } finally { useEditorStore.setState({ commitCompletedDocumentResourceCommand: original }); }

    const final = fixture(); useEditorStore.getState().setDocument(final); let byteCalls = 0;
    const oversizedAfter = harness(final, { snapshotBytes: () => ++byteCalls === 1 ? 32 : 65 });
    await expect(executeExactAgentResourceCommand({ expectedDocument: final, plan: oversizedAfter.plan, adapter: oversizedAfter.adapter, gate: gate() })).resolves.toEqual({ code: 'postcondition-failed' });

    const overLimit = fixture(); useEditorStore.getState().setDocument(overLimit); let captured = 0; const tooLargePlan = harness(overLimit, { capture: () => { captured += 1; return { source: 'x', mask: 'y' }; } });
    await expect(executeExactAgentResourceCommand({ expectedDocument: overLimit, plan: { ...tooLargePlan.plan, maxSnapshotBytes: 64 * 1024 * 1024 + 1 }, adapter: tooLargePlan.adapter, gate: gate() })).resolves.toEqual({ code: 'capability' }); expect(captured).toBe(0);

    const retained = fixture(); useEditorStore.getState().setDocument(retained); const retainedLimit = harness(retained, { snapshotBytes: () => 64 * 1024 * 1024 });
    await expect(executeExactAgentResourceCommand({ expectedDocument: retained, plan: { ...retainedLimit.plan, memoryBytes: 1 }, adapter: retainedLimit.adapter, gate: gate() })).resolves.toEqual({ code: 'capability' });
  });

  it('reassesses live target and selection eligibility at each resource fence', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); let status: 'ok' | 'locked' | 'incompatible' | 'selection' = 'ok';
    const beforeWrite = harness(document, { assessTarget: () => status, capture: () => { status = 'locked'; return { source: 'before', mask: 'before-mask' }; } });
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: beforeWrite.plan, adapter: beforeWrite.adapter, gate: gate() })).resolves.toEqual({ code: 'locked' });

    const afterApplyDocument = fixture(); useEditorStore.getState().setDocument(afterApplyDocument); status = 'ok';
    const afterApply = harness(afterApplyDocument, { assessTarget: () => status, apply: () => { status = 'incompatible'; }, verify: () => true });
    await expect(executeExactAgentResourceCommand({ expectedDocument: afterApplyDocument, plan: afterApply.plan, adapter: afterApply.adapter, gate: gate() })).resolves.toEqual({ code: 'incompatible' });

    const selectionDocument = fixture(); useEditorStore.getState().setDocument(selectionDocument);
    const selection = harness(selectionDocument, { capture: () => { selectionDocument.selection = createFullSelection(8, 8); return { source: 'before', mask: 'before-mask' }; } });
    await expect(executeExactAgentResourceCommand({ expectedDocument: selectionDocument, plan: selection.plan, adapter: selection.adapter, gate: gate() })).resolves.toEqual({ code: 'selection' });
  });

  it('rejects model smuggling before any resource write and never performs an unsafe third byte read before publication', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); let applied = 0;
    const smuggled = harness(document, { apply: () => { applied += 1; } });
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: { ...smuggled.plan, after: { ...document, name: 'smuggled-model-edit' } }, adapter: smuggled.adapter, gate: gate() })).resolves.toEqual({ code: 'incompatible' }); expect(applied).toBe(0);

    const next = fixture(); useEditorStore.getState().setDocument(next); let byteCalls = 0; let callsAtCommit = -1;
    const thirdThrow = harness(next, { snapshotBytes: () => { byteCalls += 1; if (byteCalls >= 3) throw new Error('final verification readback failed'); return 32; } });
    const original = useEditorStore.getState().commitCompletedDocumentResourceCommand;
    useEditorStore.setState({ commitCompletedDocumentResourceCommand: (...args) => { callsAtCommit = byteCalls; return original(...args); } });
    try {
      await expect(executeExactAgentResourceCommand({ expectedDocument: next, plan: thirdThrow.plan, adapter: thirdThrow.adapter, gate: gate() })).resolves.toEqual({ code: 'committed-renderer-unavailable' });
      expect(callsAtCommit).toBe(2); expect(useEditorStore.getState().history.undoStack).toHaveLength(1); expect(thirdThrow.pixels()).toEqual({ source: 'source-after', mask: 'mask-after' });
    } finally { useEditorStore.setState({ commitCompletedDocumentResourceCommand: original }); }
  });

  it('rejects adversarial resource-only drafts without reading or applying pixels', async () => {
    const mutations: readonly [string, (document: ReturnType<typeof fixture>) => object][] = [
      ['deleted property', (document) => { const after = { ...document } as Record<string, unknown>; delete after.name; return after; }],
      ['substituted layers', (document) => ({ ...document, layers: document.layers.map((layer) => ({ ...layer, parentId: 'smuggled-parent' })) })],
      ['hidden property', (document) => Object.defineProperty({ ...document }, 'hidden', { value: true })],
      ['symbol property', (document) => Object.assign({ ...document }, { [Symbol('smuggled')]: true })],
      ['accessor property', (document) => { const after = { ...document }; Object.defineProperty(after, 'name', { enumerable: true, get: () => { throw new Error('must not read'); } }); return after; }],
      ['prototype mismatch', (document) => Object.assign(Object.create({ smuggled: true }), document)],
    ];
    for (const [_name, mutate] of mutations) {
      const document = fixture(); useEditorStore.getState().setDocument(document); let captured = 0; let applied = 0;
      const fake = harness(document, { capture: () => { captured += 1; return { source: 'before', mask: 'before-mask' }; }, apply: () => { applied += 1; } });
      await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: { ...fake.plan, after: mutate(document) as ReturnType<typeof fixture> }, adapter: fake.adapter, gate: gate() })).resolves.toEqual({ code: 'incompatible' });
      expect(captured).toBe(0); expect(applied).toBe(0);
    }
  });

  it('honors cancellation triggered by the final prewrite runtime fence before apply', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const controller = new AbortController(); let runtimeCalls = 0; let applied = 0;
    const base = harness(document);
    const adapter = {
      ...base.adapter,
      currentRuntimeIdentity: () => { runtimeCalls += 1; if (runtimeCalls === 2) controller.abort(); return base.plan.runtimeIdentity; },
      apply: () => { applied += 1; },
    };
    await expect(executeExactAgentResourceCommand({ expectedDocument: document, plan: base.plan, adapter, gate: gate(), signal: controller.signal })).resolves.toEqual({ code: 'cancelled' });
    expect(applied).toBe(0); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
