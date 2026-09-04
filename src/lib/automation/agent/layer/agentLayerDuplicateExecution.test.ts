import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';

import {
  agentDuplicableActiveRasterV1,
  agentLayerDuplicateAfterDocumentV1,
  agentLayerDuplicateNameV1,
  executeAgentLayerDuplicateV1,
} from './agentLayerDuplicateExecution';

/** A bridge that records the calls the composite is allowed to make. */
function bridge() {
  const calls: string[] = [];
  const stub = {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn((sourceId: string, target: Layer) => { calls.push(`duplicateLayer:${sourceId}->${target.id}`); }),
    disposeLayer: vi.fn((layerId: string) => { calls.push(`disposeLayer:${layerId}`); }),
    disposeBackup: vi.fn(),
    flipLayer: vi.fn(),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: vi.fn(),
    deleteMask: vi.fn(),
    copyLayer: vi.fn(),
    restoreLayer: vi.fn(),
    replaceLayer: vi.fn(),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    replaceMask: vi.fn(),
    uploadMask: vi.fn(),
    applyMask: vi.fn(),
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn(),
  } as unknown as LayerResourceBridge;
  return { stub, calls };
}

function fixture(overrides: Partial<Parameters<typeof createRasterLayer>[0]> = {}, revision = 4) {
  const backdrop = createRasterLayer({ id: 'backdrop-id', name: 'Backdrop', width: 20, height: 20 });
  const raster = createRasterLayer({ id: 'raster-id', name: 'Photo', width: 20, height: 20, ...overrides });
  const document = createDocument({
    id: 'document-id',
    name: 'Doc',
    width: 20,
    height: 20,
    layers: [backdrop, raster],
    activeLayerId: raster.id,
  });
  document.revision = revision;
  return document;
}

/** `layer-2` is the second layer in document order — the active raster. */
function layerBinding(documentId = 'document-id', revision = 4) {
  return { documentId, revision, handle: 'layer-2' };
}

function gate() {
  return new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'agent-duplicate-test' });
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('agentDuplicableActiveRasterV1', () => {
  it('admits an unlocked, visible, root, unmasked, normal, opaque raster', () => {
    const document = fixture();
    expect(agentDuplicableActiveRasterV1(document, 'raster-id')).toMatchObject({ id: 'raster-id' });
  });

  it('refuses every property whose duplicate compositing is unproven', () => {
    const cases: readonly [Partial<Parameters<typeof createRasterLayer>[0]>, string][] = [
      [{ locked: true }, 'target-locked'],
      [{ visible: false }, 'target-incompatible'],
      [{ hasMask: true }, 'target-masked'],
      [{ clipToBelow: true }, 'target-nested'],
      [{ blendMode: 'multiply' }, 'target-incompatible'],
      [{ opacity: 0.5 }, 'target-incompatible'],
    ];
    for (const [overrides, code] of cases) {
      expect(agentDuplicableActiveRasterV1(fixture(overrides), 'raster-id'), code).toBe(code);
    }
  });

  it('refuses a nested layer and a group', () => {
    const group = createGroupLayer({ id: 'group-id', name: 'Group', width: 20, height: 20 });
    const nested = createRasterLayer({ id: 'nested-id', name: 'Nested', width: 20, height: 20, parentId: 'group-id' });
    const document = createDocument({ id: 'd', name: 'd', width: 20, height: 20, layers: [group, nested], activeLayerId: nested.id });
    expect(agentDuplicableActiveRasterV1(document, 'nested-id')).toBe('target-nested');
    expect(agentDuplicableActiveRasterV1(document, 'group-id')).toBe('target-incompatible');
    expect(agentDuplicableActiveRasterV1(document, 'absent')).toBe('handle-invalid');
  });
});

describe('agentLayerDuplicateAfterDocumentV1', () => {
  it('places exactly one clone immediately above its source and makes it active', () => {
    const document = fixture();
    const source = document.layers[1]!;
    const after = agentLayerDuplicateAfterDocumentV1(document, source, 'clone-id', 'Photo copy');
    expect(after.layers.map((layer) => layer.id)).toEqual(['backdrop-id', 'raster-id', 'clone-id']);
    expect(after.activeLayerId).toBe('clone-id');
    expect(after.layers[2]!.name).toBe('Photo copy');
    expect(agentLayerDuplicateNameV1(source)).toBe('Photo copy');
  });

  it('copies the source effects rather than aliasing the same node objects', () => {
    const document = fixture();
    const source = { ...document.layers[1]!, effects: [{ id: 'e1', type: 'exposure', params: { exposure: 0.2 }, enabled: true, opacity: 1 }] } as Layer;
    const after = agentLayerDuplicateAfterDocumentV1({ ...document, layers: [document.layers[0]!, source] }, source, 'clone-id', 'Photo copy');
    expect(after.layers[2]!.effects[0]).not.toBe(source.effects[0]);
    expect(after.layers[2]!.effects[0]).toEqual(source.effects[0]);
  });
});

describe('executeAgentLayerDuplicateV1', () => {
  it('commits one History entry and one independent GPU copy', async () => {
    const document = fixture();
    const { stub, calls } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });

    const outcome = await executeAgentLayerDuplicateV1(layerBinding(), {
      expectedDocument: document,
      gate: gate(),
      duplicateLayerId: 'clone-id',
    });

    expect(outcome).toMatchObject({
      code: 'committed',
      receipt: { duplicateLayerId: 'clone-id', revisionBefore: 4, revisionAfter: 5, cloneCount: 1, placedImmediatelyAbove: true },
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const after = useEditorStore.getState().document!;
    expect(after.layers.map((layer) => layer.id)).toEqual(['backdrop-id', 'raster-id', 'clone-id']);
    expect(after.activeLayerId).toBe('clone-id');
    // Exactly one duplicateLayer call, from the source to the clone id.
    expect(calls).toEqual(['duplicateLayer:raster-id->clone-id']);
  });

  it('is exactly reversible: undo disposes the clone and restores the document', async () => {
    const document = fixture();
    const { stub, calls } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    await executeAgentLayerDuplicateV1(layerBinding(), { expectedDocument: document, gate: gate(), duplicateLayerId: 'clone-id' });

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.id)).toEqual(['backdrop-id', 'raster-id']);
    expect(calls).toContain('disposeLayer:clone-id');

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(3);
    expect(calls.filter((call) => call.startsWith('duplicateLayer'))).toHaveLength(2);
  });

  it('refuses with zero mutation when no resource bridge exists', async () => {
    const document = fixture();
    useEditorStore.getState().setDocument(document);
    await expect(executeAgentLayerDuplicateV1(layerBinding(), { expectedDocument: document, gate: gate() }))
      .resolves.toEqual({ code: 'resource-bridge-unavailable' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document!.layers).toHaveLength(2);
  });

  it('refuses an unsupported target before any command exists', async () => {
    for (const [overrides, code] of [
      [{ locked: true }, 'target-locked'],
      [{ hasMask: true }, 'target-masked'],
      [{ blendMode: 'multiply' as const }, 'target-incompatible'],
    ] as const) {
      const document = fixture(overrides);
      const { stub, calls } = bridge();
      useEditorStore.getState().setDocument(document);
      useEditorStore.setState({ resourceBridge: stub });
      await expect(executeAgentLayerDuplicateV1(layerBinding(), { expectedDocument: document, gate: gate() }), code)
        .resolves.toEqual({ code });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(calls).toEqual([]);
    }
  });

  it('refuses a replaced document and an invalid handle', async () => {
    const document = fixture();
    const { stub } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub });
    await expect(executeAgentLayerDuplicateV1(layerBinding(), { expectedDocument: fixture(), gate: gate() }))
      .resolves.toEqual({ code: 'document-changed' });
    await expect(executeAgentLayerDuplicateV1({ ...layerBinding(), handle: 'layer-9' }, { expectedDocument: document, gate: gate() }))
      .resolves.toEqual({ code: 'handle-invalid' });
    await expect(executeAgentLayerDuplicateV1({ ...layerBinding(), revision: 3 }, { expectedDocument: document, gate: gate() }))
      .resolves.toEqual({ code: 'revision-changed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('never touches a second layer, even when several are selected', async () => {
    const document = fixture();
    const { stub, calls } = bridge();
    useEditorStore.getState().setDocument(document);
    useEditorStore.setState({ resourceBridge: stub, selectedLayerIds: ['backdrop-id', 'raster-id'] });

    await executeAgentLayerDuplicateV1(layerBinding(), { expectedDocument: document, gate: gate(), duplicateLayerId: 'clone-id' });

    // The store's own Duplicate Layer would clone the whole selected forest.
    // This executor is active-layer-only by construction.
    expect(calls).toEqual(['duplicateLayer:raster-id->clone-id']);
    expect(useEditorStore.getState().document!.layers).toHaveLength(3);
  });
});
