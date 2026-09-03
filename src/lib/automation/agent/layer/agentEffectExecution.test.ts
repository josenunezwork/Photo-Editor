import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeAgentManageEffectV1 } from './agentEffectExecution';

function fixture() { const layer = createRasterLayer({ id: 'private-layer', name: 'Private', width: 20, height: 20 }); const document = createDocument({ id: 'private-document', name: 'Private', width: 20, height: 20, layers: [layer], activeLayerId: layer.id }); document.revision = 8; return document; }
function gate() { return new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'agent-effect-test' }); }
function bindings(document: ReturnType<typeof fixture>) { return [{ documentId: document.id, revision: document.revision }, { documentId: document.id, revision: document.revision, handle: 'layer-1' }] as const; }
beforeEach(() => useEditorStore.getState().setDocument(null));

describe('agent effect execution', () => {
  it('adds, updates, sets the requested enabled state, and removes exactly one non-destructive effect with undo/redo', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const run = (input: unknown) => { const current = useEditorStore.getState().document!; const [doc, layer] = bindings(current); return executeAgentManageEffectV1(doc, layer, input, { expectedDocument: current, gate: gate() }); };
    expect((await run({ action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: .2 } })).code).toBe('committed');
    expect((await run({ action: 'update', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', params: { saturation: .3 }, opacityBps: 8000 })).code).toBe('committed');
    expect((await run({ action: 'toggle', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', enabled: false })).code).toBe('committed');
    expect(useEditorStore.getState().document?.layers[0]?.effects[0]).toMatchObject({ enabled: false, opacity: .8, params: { vibrance: .2, saturation: .3 } });
    expect((await run({ action: 'remove', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance' })).code).toBe('committed');
    expect(useEditorStore.getState().document?.layers[0]?.effects).toHaveLength(0); useEditorStore.getState().undo(); expect(useEditorStore.getState().document?.layers[0]?.effects).toHaveLength(1); useEditorStore.getState().redo(); expect(useEditorStore.getState().document?.layers[0]?.effects).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack.every((entry) => entry.label === 'Manage Agent Effect')).toBe(true);
  });

  it('rejects a redundant desired state without publishing and never inverts a stale toggle', async () => {
    const document = fixture(); document.layers[0]!.effects = [createAdjustmentNode('vibrance')]; useEditorStore.getState().setDocument(document);
    const [doc, layer] = bindings(document);
    const disable = { action: 'toggle', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', enabled: false };
    expect((await executeAgentManageEffectV1(doc, layer, disable, { gate: gate() })).code).toBe('committed');
    const current = useEditorStore.getState().document!;
    const [currentDoc, currentLayer] = bindings(current);
    const historyBefore = useEditorStore.getState().history.undoStack.length;
    expect(await executeAgentManageEffectV1(currentDoc, currentLayer, disable, { gate: gate() })).toEqual({ code: 'no-op' });
    expect(useEditorStore.getState().document?.layers[0]?.effects[0]?.enabled).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBefore);
    expect((await executeAgentManageEffectV1(doc, layer, { ...disable, enabled: true }, { gate: gate() })).code).toBe('revision-changed');
    expect(useEditorStore.getState().document?.layers[0]?.effects[0]?.enabled).toBe(false);
  });

  it('fails closed for selection, stale/ABA bindings, lock, cancellation, no-op, and mismatched index/op', async () => {
    const document = fixture(); document.layers[0]!.effects = [createAdjustmentNode('vibrance')]; useEditorStore.getState().setDocument(document); const [doc, layer] = bindings(document);
    const update = { action: 'update', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', params: { vibrance: 0 } };
    // An update must name at least one parameter, so an empty payload is refused
    // at parse rather than reaching the planner and settling as a no-op.
    expect((await executeAgentManageEffectV1(doc, layer, { ...update, params: {} }, { gate: gate() })).code).toBe('invalid-effect');
    expect((await executeAgentManageEffectV1(doc, layer, update, { gate: gate() })).code).toBe('no-op');
    document.selection = createFullSelection(20, 20); expect((await executeAgentManageEffectV1(doc, layer, update, { gate: gate() })).code).toBe('selection-active'); document.selection = null;
    expect((await executeAgentManageEffectV1({ ...doc, revision: 7 }, layer, update, { gate: gate() })).code).toBe('revision-changed');
    expect((await executeAgentManageEffectV1(doc, layer, { ...update, op: 'exposure', params: { exposure: 0 } }, { gate: gate() })).code).toBe('handle-invalid');
    expect((await executeAgentManageEffectV1(doc, layer, update, { gate: new AutomationExecutionGate() })).code).toBe('lock-unavailable');
    expect((await executeAgentManageEffectV1(doc, layer, update, { gate: gate(), assertActive: () => false })).code).toBe('cancelled');
    useEditorStore.getState().setDocument({ ...document, layers: [...document.layers] }); expect((await executeAgentManageEffectV1(doc, layer, update, { expectedDocument: document, gate: gate() })).code).toBe('document-changed');
  });

  it('requires exact plain own-data document and layer bindings', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const [doc, layer] = bindings(document);
    const input = { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: .1 } };
    const prototypeDocument = Object.assign(Object.create({}), doc);
    const hiddenDocument = Object.defineProperty({ ...doc }, 'hidden', { value: true });
    let documentReads = 0; const accessorDocument = Object.assign(Object.create(null), { revision: doc.revision }); Object.defineProperty(accessorDocument, 'documentId', { enumerable: true, get: () => { documentReads += 1; return doc.documentId; } });
    for (const binding of [prototypeDocument, hiddenDocument, accessorDocument]) expect((await executeAgentManageEffectV1(binding, layer, input, { gate: gate() })).code).toBe('document-changed');
    expect(documentReads).toBe(0);
    const prototypeLayer = Object.assign(Object.create({}), layer);
    const hiddenLayer = Object.defineProperty({ ...layer }, 'hidden', { value: true });
    let layerReads = 0; const accessorLayer = Object.assign(Object.create(null), { documentId: layer.documentId, revision: layer.revision }); Object.defineProperty(accessorLayer, 'handle', { enumerable: true, get: () => { layerReads += 1; return layer.handle; } });
    for (const binding of [prototypeLayer, hiddenLayer, accessorLayer]) expect((await executeAgentManageEffectV1(doc, binding, input, { gate: gate() })).code).toBe('handle-invalid');
    expect(layerReads).toBe(0);
    expect((await executeAgentManageEffectV1(doc, { ...layer, revision: 7 }, input, { gate: gate() })).code).toBe('revision-changed');
    document.layers[0]!.locked = true;
    expect((await executeAgentManageEffectV1(doc, layer, input, { gate: gate() })).code).toBe('target-locked');
  });

  it('keeps receipts private', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const [doc, layer] = bindings(document);
    const result = await executeAgentManageEffectV1(doc, layer, { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: .1 } }, { gate: gate() });
    expect(result.receipt).toEqual({ action: 'add', op: 'vibrance', target: 'layer', revisionBefore: 8, revisionAfter: 9 }); expect(JSON.stringify(result.receipt)).not.toContain('private'); expect(JSON.stringify(result.receipt)).not.toContain('params');
  });

  it('reports only the exact witnessed publication object', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const [doc, layer] = bindings(document);
    const onExactPublication = vi.fn();
    const input = { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: .1 } };

    await expect(executeAgentManageEffectV1(doc, layer, input, {
      expectedDocument: document,
      gate: gate(),
      onExactPublication,
    })).resolves.toMatchObject({ code: 'committed' });

    const published = useEditorStore.getState().document;
    expect(onExactPublication).toHaveBeenCalledTimes(1);
    expect(onExactPublication.mock.calls[0]?.[0].published).toBe(published);

    const replacementSource = fixture();
    useEditorStore.getState().setDocument(replacementSource);
    const [replacementDoc, replacementLayer] = bindings(replacementSource);
    const replacedPublication = vi.fn();
    let replaced = false;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (replaced || state.document === replacementSource || state.document?.revision !== 9) return;
      replaced = true;
      useEditorStore.setState({ document: { ...state.document } });
    });
    try {
      await expect(executeAgentManageEffectV1(replacementDoc, replacementLayer, input, {
        expectedDocument: replacementSource,
        gate: gate(),
        onExactPublication: replacedPublication,
      })).resolves.toEqual({ code: 'commit-state-uncertain' });
      expect(replacedPublication).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('reports uncertain state if a substituted witness follows an actual publication', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document); const [doc, layer] = bindings(document); const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({ commitDocumentChange: (label, before, after, options) => { original(label, before, after, options); return { documentId: 'wrong', revision: before.revision + 1 }; } });
    try {
      await expect(executeAgentManageEffectV1(doc, layer, { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: .1 } }, { gate: gate() })).resolves.toEqual({ code: 'commit-state-uncertain' });
      expect(useEditorStore.getState().document?.revision).toBe(9); expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally { useEditorStore.setState({ commitDocumentChange: original }); }
  });

  it('distinguishes a throw before publication from a throw after publication', async () => {
    const input = { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: .1 } };
    const beforeDocument = fixture(); useEditorStore.getState().setDocument(beforeDocument); const [beforeBinding, beforeLayer] = bindings(beforeDocument); const original = useEditorStore.getState().commitDocumentChange;
    useEditorStore.setState({ commitDocumentChange: () => { throw new Error('before'); } });
    try { await expect(executeAgentManageEffectV1(beforeBinding, beforeLayer, input, { gate: gate() })).resolves.toEqual({ code: 'commit-failed' }); expect(useEditorStore.getState().document).toBe(beforeDocument); } finally { useEditorStore.setState({ commitDocumentChange: original }); }
    const afterDocument = fixture(); useEditorStore.getState().setDocument(afterDocument); const [afterBinding, afterLayer] = bindings(afterDocument);
    useEditorStore.setState({ commitDocumentChange: (label, before, after, options) => { original(label, before, after, options); throw new Error('after'); } });
    try { await expect(executeAgentManageEffectV1(afterBinding, afterLayer, input, { gate: gate() })).resolves.toEqual({ code: 'commit-state-uncertain' }); expect(useEditorStore.getState().document?.revision).toBe(9); } finally { useEditorStore.setState({ commitDocumentChange: original }); }
  });
});
