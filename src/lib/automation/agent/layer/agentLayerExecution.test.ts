import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { executeAgentSetLayerPropertiesV1 } from './agentLayerExecution';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';

function fixture() {
  const group = createGroupLayer({ id: 'group-private-id', name: 'Private group', width: 20, height: 20 });
  const raster = createRasterLayer({ id: 'raster-private-id', name: 'Private raster', width: 20, height: 20, parentId: group.id });
  const adjustment = createAdjustmentLayer({
    id: 'adjustment-private-id', name: 'Private adjustment', width: 20, height: 20, parentId: group.id,
    effects: [{ id: 'effect-private-id', type: 'brightness-contrast', enabled: true, params: { brightness: 0, contrast: 0 } }],
  });
  const document = createDocument({ id: 'document-private-id', name: 'Private document', width: 20, height: 20, layers: [group, raster, adjustment] });
  document.revision = 8;
  return document;
}

function binding(document = fixture()) {
  return { documentId: document.id, revision: document.revision, handle: 'layer-2' };
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
});

describe('agent layer execution', () => {
  it('commits multiple properties atomically with one history entry and a provider-safe witness', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);

    const outcome = await executeAgentSetLayerPropertiesV1(binding(document), {
      layer: 'layer-2', visible: false, opacityBps: 1250, blendMode: 'screen',
    });

    expect(outcome).toEqual({ code: 'committed', receipt: { documentId: document.id, revisionBefore: 8, revisionAfter: 9 } });
    expect(JSON.stringify(outcome)).not.toContain('raster-private-id');
    expect(useEditorStore.getState().document?.layers[1]).toMatchObject({ visible: false, locked: false, opacity: .125, blendMode: 'screen' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Set Layer Properties');

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers[1]).toMatchObject({ visible: true, opacity: 1, blendMode: 'normal' });
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers[1]).toMatchObject({ visible: false, opacity: .125, blendMode: 'screen' });
  });

  it('quarantines a real publication when a patched commit returns no witness', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const original = useEditorStore.getState().commitDocumentChange;
    const publishThenReturnNull: typeof original = (...args) => {
      original(...args);
      return null as unknown as ReturnType<typeof original>;
    };
    useEditorStore.setState({ commitDocumentChange: publishThenReturnNull });

    try {
      await expect(executeAgentSetLayerPropertiesV1(binding(document), { layer: 'layer-2', visible: false }))
        .resolves.toEqual({ code: 'commit-state-uncertain' });
      expect(useEditorStore.getState().document?.revision).toBe(9);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Set Layer Properties');
    } finally {
      useEditorStore.setState({ commitDocumentChange: original });
    }
  });

  it('quarantines a real publication when a patched commit throws after publishing', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    const original = useEditorStore.getState().commitDocumentChange;
    const publishThenThrow: typeof original = (...args) => {
      original(...args);
      throw new Error('witness-lost-after-publication');
    };
    useEditorStore.setState({ commitDocumentChange: publishThenThrow });

    try {
      await expect(executeAgentSetLayerPropertiesV1(binding(document), { layer: 'layer-2', visible: false }))
        .resolves.toEqual({ code: 'commit-state-uncertain' });
      expect(useEditorStore.getState().document?.revision).toBe(9);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Set Layer Properties');
    } finally {
      useEditorStore.setState({ commitDocumentChange: original });
    }
  });

  it('fails closed for stale bindings, malformed DTOs, semantic constraints, and no-ops', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);

    await expect(executeAgentSetLayerPropertiesV1({ ...binding(document), revision: 7 }, { layer: 'layer-2', visible: false })).resolves.toEqual({ code: 'revision-changed' });
    await expect(executeAgentSetLayerPropertiesV1(binding(document), { layer: 'layer-2', opacityBps: 10001 })).resolves.toEqual({ code: 'invalid-properties' });
    await expect(executeAgentSetLayerPropertiesV1({ ...binding(document), handle: 'layer-3' }, { layer: 'layer-3', blendMode: 'screen' })).resolves.toEqual({ code: 'semantic-constraint' });
    await expect(executeAgentSetLayerPropertiesV1(binding(document), { layer: 'layer-2', visible: true })).resolves.toEqual({ code: 'no-op' });
  });

  it('rejects an ABA-equivalent document object even when id and revision match', async () => {
    const observed = fixture();
    const replacement = { ...observed, layers: [...observed.layers] };
    useEditorStore.getState().setDocument(replacement);

    await expect(executeAgentSetLayerPropertiesV1(binding(observed), { layer: 'layer-2', visible: false }, { expectedDocument: observed })).resolves.toEqual({ code: 'document-changed' });
    expect(useEditorStore.getState().document?.layers[1]?.visible).toBe(true);
  });

  it('commits the exact outer edit while rejecting a synchronous subscriber follow-up', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    let reentered = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!reentered && state.document?.revision === (previous.document?.revision ?? -1) + 1) {
        reentered = true;
        useEditorStore.getState().commitCompletedResourceCommand('Follow-up', () => undefined, () => undefined);
      }
    });

    const outcome = await executeAgentSetLayerPropertiesV1(binding(document), { layer: 'layer-2', opacityBps: 5000 });
    unsubscribe();

    expect(outcome).toEqual({
      code: 'committed',
      receipt: { documentId: document.id, revisionBefore: 8, revisionAfter: 9 },
    });
    expect(reentered).toBe(true);
    expect(useEditorStore.getState().document?.revision).toBe(9);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack.some((command) => command.label === 'Follow-up')).toBe(false);
  });

  it('settles cancellation while queued before a holder releases', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const gate = new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'layer-execution-abort' });
    let release!: () => void; let acquired!: () => void;
    const acquiredLock = new Promise<void>((resolve) => { acquired = resolve; });
    const holder = gate.runExclusive(() => new Promise<void>((resolve) => { release = resolve; acquired(); }));
    await acquiredLock;
    const controller = new AbortController();
    const pending = executeAgentSetLayerPropertiesV1(binding(document), { layer: 'layer-2', visible: false }, { gate, signal: controller.signal, expectedDocument: document });
    controller.abort();
    await expect(pending).resolves.toEqual({ code: 'cancelled' });
    expect(useEditorStore.getState().document).toBe(document);
    release(); await holder;
  });

  it('rechecks an initial valid binding after queued concurrent document replacement', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const gate = new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'layer-execution-stale' });
    let release!: () => void; let acquired!: () => void;
    const acquiredLock = new Promise<void>((resolve) => { acquired = resolve; });
    const holder = gate.runExclusive(() => new Promise<void>((resolve) => { release = resolve; acquired(); }));
    await acquiredLock;
    const pending = executeAgentSetLayerPropertiesV1(binding(document), { layer: 'layer-2', visible: false }, { gate, expectedDocument: document });
    useEditorStore.getState().setDocument({ ...document, layers: [...document.layers] });
    release(); await holder;
    await expect(pending).resolves.toEqual({ code: 'document-changed' });
  });
});
