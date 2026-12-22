import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createSmartObjectContent, createTextContent } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createHistoryState, pushCommand } from '@/state/history';

import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/lookPresetSnapshots';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { readHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { mintHistoryRecipeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import { executeAgentAddTextLayerV1, executeAgentApplyPortableLookV1, executeAgentDocumentGeometryV1, executeAgentResizeCanvasV1, isAgentRecipeActionReceiptV1 } from './agentRecipeActionExecution';
import { buildAddTextLayerDocumentV1, buildAgentTextLayerV1, buildDocumentGeometryDocumentV1 } from './agentRecipeDocumentBuilders';

function fixture(revision = 8) {
  const raster = createRasterLayer({ id: 'raster-private-id', name: 'Private raster', width: 80, height: 40 });
  const document = createDocument({ id: 'document-private-id', name: 'Private document', width: 80, height: 40, layers: [raster], activeLayerId: raster.id });
  document.revision = revision;
  return document;
}
function binding(document: ReturnType<typeof fixture>) { return { documentId: document.id, revision: document.revision }; }
function layerBinding(document: ReturnType<typeof fixture>) { return { documentId: document.id, revision: document.revision, handle: 'layer-1' }; }
function gate() { return new AutomationExecutionGate({ fallbackMode: 'test-fifo', lockName: 'agent-recipe-action-test' }); }

beforeEach(() => useEditorStore.getState().setDocument(null));

describe('closed Agent recipe action execution', () => {
  it('inserts text after an active clipping base run without rebasing existing clipped siblings', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 80, height: 40 });
    const clipped = createRasterLayer({ id: 'clipped', name: 'Clipped', width: 80, height: 40, clipToBelow: true });
    const document = createDocument({ id: 'clip-document', name: 'Clip', width: 80, height: 40, layers: [base, clipped], activeLayerId: base.id });
    const text = buildAgentTextLayerV1(document, { content: 'Text' }, null);
    const after = buildAddTextLayerDocumentV1(document, text);
    expect(after.layers.map((layer) => layer.id)).toEqual([base.id, clipped.id, text.id]);
    expect(clippingBaseForLayer(after.layers, clipped.id)?.id).toBe(base.id);
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().commitDocumentChange('Add text layer', document, after);
    useEditorStore.getState().undo(); expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, clipped.id)?.id).toBe(base.id);
    useEditorStore.getState().redo(); expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, clipped.id)?.id).toBe(base.id);
  });

  it('keeps text as a child when the active layer is the destination group', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 80, height: 40 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 80, height: 40, parentId: group.id });
    const sibling = createRasterLayer({ id: 'sibling', name: 'Sibling', width: 80, height: 40 });
    const document = createDocument({ name: 'Grouped', width: 80, height: 40, layers: [group, child, sibling], activeLayerId: group.id });
    const text = buildAgentTextLayerV1(document, { content: 'Text' }, group.id);
    const after = buildAddTextLayerDocumentV1(document, text);
    // Text lands at the top of the active group, above its existing child.
    expect(after.layers.map((layer) => layer.id)).toEqual([group.id, child.id, text.id, sibling.id]);
    expect(after.layers[2]?.parentId).toBe(group.id);
  });

  it('builds exact bundled typography without changing the source document revision', () => {
    const document = fixture(12);
    const action = {
      content: 'Headline', fontFamily: 'Georgia, "Times New Roman", serif' as const,
      fontWeight: 550, fontStretch: 80, letterSpacing: 1.5, lineHeight: 1.6,
    };
    const layer = buildAgentTextLayerV1(document, action, null);
    expect(layer.text).toMatchObject({
      content: 'Headline', fontFamily: 'Georgia, "Times New Roman", serif', fontWeight: 550,
      fontStretch: 80, letterSpacing: 1.5, lineHeight: 1.6,
    });
    const after = buildAddTextLayerDocumentV1(document, layer);
    expect(document).toMatchObject({ revision: 12, layers: [{ id: 'raster-private-id' }] });
    expect(after.revision).toBe(12);
    expect(after.layers).toHaveLength(2);
  });

  it('finds the complete clipping run when its active layer is a clipped middle or tail member', () => {
    const base = createRasterLayer({ id: 'base-run', name: 'Base', width: 80, height: 40 });
    const clip1 = createRasterLayer({ id: 'clip-one', name: 'Clip 1', width: 80, height: 40, clipToBelow: true });
    const clip2 = createRasterLayer({ id: 'clip-two', name: 'Clip 2', width: 80, height: 40, clipToBelow: true });
    const document = createDocument({ id: 'clip-active-document', name: 'Clip active', width: 80, height: 40, layers: [base, clip1, clip2], activeLayerId: clip1.id });
    const text = buildAgentTextLayerV1(document, { content: 'After run' }, null);
    const after = buildAddTextLayerDocumentV1(document, text);
    expect(after.layers.map((layer) => layer.id)).toEqual([base.id, clip1.id, clip2.id, text.id]);
    expect(clippingBaseForLayer(after.layers, clip1.id)?.id).toBe(base.id);
    expect(clippingBaseForLayer(after.layers, clip2.id)?.id).toBe(base.id);
  });

  it('keeps a nested clipped-group sibling run intact and inserts after the run subtree', () => {
    const base = createRasterLayer({ id: 'root-base', name: 'Base', width: 80, height: 40 });
    const group = createGroupLayer({ id: 'clipped-group', name: 'Clipped group', width: 80, height: 40, clipToBelow: true });
    const child = createRasterLayer({ id: 'group-child', name: 'Child', width: 80, height: 40, parentId: group.id });
    const clip2 = createRasterLayer({ id: 'root-clip-two', name: 'Clip 2', width: 80, height: 40, clipToBelow: true });
    const document = createDocument({ id: 'nested-clip-document', name: 'Nested', width: 80, height: 40, layers: [base, group, child, clip2], activeLayerId: base.id });
    const text = buildAgentTextLayerV1(document, { content: 'After nested run' }, null);
    const after = buildAddTextLayerDocumentV1(document, text);
    expect(after.layers.map((layer) => layer.id)).toEqual([base.id, group.id, child.id, clip2.id, text.id]);
    expect(clippingBaseForLayer(after.layers, group.id)?.id).toBe(base.id);
    expect(clippingBaseForLayer(after.layers, clip2.id)?.id).toBe(base.id);
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().commitDocumentChange('Add text layer', document, after);
    useEditorStore.getState().undo(); expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, clip2.id)?.id).toBe(base.id);
    useEditorStore.getState().redo(); expect(clippingBaseForLayer(useEditorStore.getState().document!.layers, clip2.id)?.id).toBe(base.id);
  });
  it('resizes once, clears a mismatched selection, and supports undo/redo', async () => {
    const document = fixture();
    document.layoutFrames = [{ id: 'frame', name: 'Frame', x: 60, y: 10, width: 20, height: 20, columns: 1, gutter: 0, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true }];
    document.selection = createFullSelection(80, 40);
    useEditorStore.getState().setDocument(document);
    const outcome = await executeAgentResizeCanvasV1(binding(document), { width: 100, height: 40, anchor: 'center' }, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const });
    expect(outcome).toEqual({ code: 'committed', receipt: { revisionBefore: 8, revisionAfter: 9 } });
    expect(useEditorStore.getState().document).toMatchObject({ width: 100, height: 40, selection: null, layoutFrames: [expect.objectContaining({ x: 70 })] });
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document).toMatchObject({ width: 80, height: 40 });
    useEditorStore.getState().redo(); expect(useEditorStore.getState().document).toMatchObject({ width: 100, height: 40 });
  });

  it('refuses to resize under a look or a group with a mask, and changes nothing', async () => {
    const size = { width: 80, height: 40 };
    for (const layer of [{ ...createAdjustmentLayer({ id: 'masked', name: 'Look', ...size, effects: [] }), hasMask: true }, createGroupLayer({ id: 'masked', name: 'Group', ...size, hasMask: true })]) {
      const plain = fixture(), document = { ...plain, layers: [...plain.layers, layer] };
      useEditorStore.getState().setDocument(document);
      const outcome = await executeAgentResizeCanvasV1(binding(document), { width: 100, height: 40, anchor: 'center' }, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const });
      expect(outcome).toEqual({ code: 'capability-unavailable', receipt: null });
      expect(useEditorStore.getState().document).toBe(document);
    }
  });

  it('uses literal intersection geometry for an Agent-centered shrink and restores it through undo/redo', async () => {
    const document = fixture();
    document.layoutFrames = [
      { id: 'partial', name: 'Partial', x: 0, y: 4, width: 35, height: 20, columns: 1, gutter: 0, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true },
      { id: 'outside', name: 'Outside', x: 0, y: 4, width: 10, height: 10, columns: 1, gutter: 0, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true },
    ];
    useEditorStore.getState().setDocument(document);
    const outcome = await executeAgentResizeCanvasV1(binding(document), { width: 60, height: 40, anchor: 'center' }, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const });
    expect(outcome).toEqual({ code: 'committed', receipt: { revisionBefore: 8, revisionAfter: 9 } });
    expect(useEditorStore.getState().document?.layoutFrames).toEqual([
      expect.objectContaining({ id: 'partial', x: 0, y: 4, width: 25, height: 20 }),
    ]);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layoutFrames).toHaveLength(2);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layoutFrames).toEqual([
      expect.objectContaining({ id: 'partial', x: 0, y: 4, width: 25, height: 20 }),
    ]);
  });

  it('retires the unsafe recipe geometry executor so every operation fails closed without Canvas', async () => {
    for (const operation of ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw'] as const) {
      const document = fixture();
      document.layers[0]!.offset = { x: 7, y: 9 };
      document.layoutFrames = [{ id: 'frame', name: 'Frame', x: 8, y: 4, width: 30, height: 20, columns: 2, gutter: 4, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 0, right: 1, bottom: 2, left: 3 }, visible: true }];
      useEditorStore.getState().setDocument(document);
      const outcome = await executeAgentDocumentGeometryV1(binding(document), { operation }, { expectedDocument: document, gate: gate() });
      expect(outcome).toEqual({ code: 'capability-unavailable' });
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    }
  });

  it('makes flips and quarter turns their exact inverse cycles', () => {
    const document = fixture();
    const horizontal = buildDocumentGeometryDocumentV1(buildDocumentGeometryDocumentV1(document, 'flip-horizontal'), 'flip-horizontal');
    expect(horizontal).toEqual(document);
    let rotated = document;
    for (let count = 0; count < 4; count += 1) rotated = buildDocumentGeometryDocumentV1(rotated, 'rotate-90-cw');
    expect(rotated).toEqual(document);
  });

  it('applies Agent geometry to layout-frame coordinates and asymmetric insets literally', () => {
    const document = fixture();
    document.layoutFrames = [{ id: 'f', name: 'F', x: 10, y: 5, width: 30, height: 20, columns: 1, gutter: 0, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 5, right: 6, bottom: 7, left: 8 }, visible: true }];
    const flipped = buildDocumentGeometryDocumentV1(document, 'flip-horizontal');
    expect(flipped.layoutFrames[0]).toMatchObject({ x: 40, margin: { left: 2, right: 4 }, safeArea: { left: 6, right: 8 } });
    const rotated = buildDocumentGeometryDocumentV1(document, 'rotate-90-cw');
    expect(rotated.layoutFrames[0]).toMatchObject({ x: 15, y: 10, width: 20, height: 30, margin: { top: 4, right: 1, bottom: 2, left: 3 } });
  });

  it('requires immutable audited snapshots and exactly the opaque active handle', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const snapshot = captureLookPresetSnapshotV1({ id: 'vivid', label: 'Vivid', nodes: [{ type: 'vibrance', params: { vibrance: .2, saturation: .1 } }] });
    const outcome = await executeAgentApplyPortableLookV1(binding(document), layerBinding(document), { layer: 'layer-1', presetId: 'vivid' }, snapshot, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const });
    expect(outcome.code).toBe('committed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers[0]?.effects[0]).toMatchObject({ type: 'vibrance', params: { vibrance: .2, saturation: .1 } });
    const recordedCommand = useEditorStore.getState().history.undoStack[0]!;
    const recorded = readHistoryRecipeMintWitnessV1(recordedCommand.recipeMintWitness, recordedCommand);
    expect(recorded?.step).toMatchObject({ type: 'apply-look-preset', presetId: 'vivid', snapshot, snapshotDigest: expect.stringMatching(/^[a-f0-9]{64}$/) });
    (snapshot.nodes[0]!.params.vibrance as number) = .9;
    expect(useEditorStore.getState().document?.layers[0]?.effects[0]).toMatchObject({ params: { vibrance: .2, saturation: .1 } });
    useEditorStore.getState().undo(); expect(useEditorStore.getState().document?.layers[0]?.effects).toHaveLength(0);
    expect((await executeAgentApplyPortableLookV1(binding(document), layerBinding(document), { layer: 'layer-1', presetId: 'vivid' }, { ...snapshot, id: 'wrong' }, { gate: gate(), assessLiveCapability: () => 'ok' as const })).code).toBe('snapshot-invalid');
  });

  it.each(['text', 'vector'] as const)('refuses a portable look on live %s content without mutating the document', async (contentKind) => {
    const document = fixture();
    const layer = document.layers[0]!;
    if (contentKind === 'text') layer.text = createTextContent(80, 40);
    else layer.vector = { shapes: [] };
    useEditorStore.getState().setDocument(document);
    const snapshot = captureLookPresetSnapshotV1({ id: 'vivid', label: 'Vivid', nodes: [{ type: 'vibrance', params: { vibrance: .2, saturation: .1 } }] });

    const outcome = await executeAgentApplyPortableLookV1(
      binding(document),
      layerBinding(document),
      { layer: 'layer-1', presetId: 'vivid' },
      snapshot,
      { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const },
    );

    expect(outcome).toEqual({ code: 'target-incompatible' });
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().document?.revision).toBe(8);
    expect(useEditorStore.getState().document?.layers[0]?.effects).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('keeps non-destructive portable looks available for Smart Objects', async () => {
    const document = fixture();
    document.layers[0]!.smartObject = createSmartObjectContent('Private source');
    useEditorStore.getState().setDocument(document);
    const snapshot = captureLookPresetSnapshotV1({ id: 'vivid', label: 'Vivid', nodes: [{ type: 'vibrance', params: { vibrance: .2, saturation: .1 } }] });

    const outcome = await executeAgentApplyPortableLookV1(
      binding(document),
      layerBinding(document),
      { layer: 'layer-1', presetId: 'vivid' },
      snapshot,
      { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const },
    );

    expect(outcome.code).toBe('committed');
    expect(useEditorStore.getState().document?.layers[0]?.smartObject).toEqual(document.layers[0]!.smartObject);
    expect(useEditorStore.getState().document?.layers[0]?.effects).toHaveLength(1);
  });

  it.each(['text', 'vector'] as const)('keeps add-text sibling insertion available when live %s content is selected', async (contentKind) => {
    const document = fixture();
    const layer = document.layers[0]!;
    if (contentKind === 'text') layer.text = createTextContent(80, 40);
    else layer.vector = { shapes: [] };
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().setResourceBridge(new Proxy({} as LayerResourceBridge, {
      get: (_target, key) => key === 'installLayerPixelsChecked' ? () => true : () => undefined,
    }));

    const outcome = await executeAgentAddTextLayerV1(
      binding(document),
      layerBinding(document),
      { content: 'New sibling' },
      { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const },
    );

    expect(outcome.code).toBe('committed');
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    expect(useEditorStore.getState().document?.layers[1]?.text?.content).toBe('New sibling');
  });

  it('rejects a portable look while a document selection is active, then commits after it clears', async () => {
    const document = fixture(); document.selection = createFullSelection(80, 40); useEditorStore.getState().setDocument(document);
    const snapshot = captureLookPresetSnapshotV1({ id: 'vivid', label: 'Vivid', nodes: [{ type: 'vibrance', params: { vibrance: .2, saturation: .1 } }] });
    const input = { layer: 'layer-1', presetId: 'vivid' };
    await expect(executeAgentApplyPortableLookV1(binding(document), layerBinding(document), input, snapshot, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' }))
      .resolves.toEqual({ code: 'selection-active' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    document.selection = null;
    await expect(executeAgentApplyPortableLookV1(binding(document), layerBinding(document), input, snapshot, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' }))
      .resolves.toMatchObject({ code: 'committed' });
  });

  it('fails closed before history mutation for accessor, toJSON, and proxy-trapped look snapshots', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const good = captureLookPresetSnapshotV1({ id: 'vivid', label: 'Vivid', nodes: [{ type: 'vibrance', params: { vibrance: .2, saturation: .1 } }] });
    const assertNoMutation = () => {
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    };

    let accessorReads = 0;
    const accessor = { ...good };
    Object.defineProperty(accessor, 'nodes', { enumerable: true, get() { accessorReads += 1; return good.nodes; } });
    expect((await executeAgentApplyPortableLookV1(binding(document), layerBinding(document), { layer: 'layer-1', presetId: 'vivid' }, accessor, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const })).code).toBe('snapshot-invalid');
    expect(accessorReads).toBe(0); assertNoMutation();

    let toJsonCalls = 0;
    const hooked = { ...good, nodes: good.nodes.map((node) => ({ ...node, params: { ...node.params, toJSON() { toJsonCalls += 1; return {}; } } })) };
    expect((await executeAgentApplyPortableLookV1(binding(document), layerBinding(document), { layer: 'layer-1', presetId: 'vivid' }, hooked, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const })).code).toBe('snapshot-invalid');
    expect(toJsonCalls).toBe(0); assertNoMutation();

    let trapCalls = 0;
    const trapped = new Proxy(good, { ownKeys() { trapCalls += 1; throw new Error('blocked'); } });
    expect((await executeAgentApplyPortableLookV1(binding(document), layerBinding(document), { layer: 'layer-1', presetId: 'vivid' }, trapped, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const })).code).toBe('snapshot-invalid');
    expect(trapCalls).toBeGreaterThan(0); assertNoMutation();
  });

  it('resolves layer bindings through own data descriptors without invoking proxy gets', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const snapshot = captureLookPresetSnapshotV1({ id: 'vivid', label: 'Vivid', nodes: [{ type: 'vibrance', params: { vibrance: .2, saturation: .1 } }] });
    let getCalls = 0;
    const bindingProxy = new Proxy(layerBinding(document), { get() { getCalls += 1; throw new Error('must not read binding properties'); } });
    const outcome = await executeAgentApplyPortableLookV1(binding(document), bindingProxy, { layer: 'layer-1', presetId: 'vivid' }, snapshot, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const });
    expect(outcome.code).toBe('committed');
    expect(getCalls).toBe(0);

    const second = fixture(); useEditorStore.getState().setDocument(second);
    let accessorReads = 0;
    const accessorBinding = { documentId: second.id, revision: second.revision };
    Object.defineProperty(accessorBinding, 'handle', { enumerable: true, get() { accessorReads += 1; return 'layer-1'; } });
    const rejected = await executeAgentApplyPortableLookV1(binding(second), accessorBinding, { layer: 'layer-1', presetId: 'vivid' }, snapshot, { expectedDocument: second, gate: gate(), assessLiveCapability: () => 'ok' as const });
    expect(rejected.code).toBe('handle-invalid');
    expect(accessorReads).toBe(0);
    expect(useEditorStore.getState().document).toBe(second);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('adds exact local text without provider coordinates and fails closed for locks, stale state, ABA, and no-op resize', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    useEditorStore.getState().setResourceBridge(new Proxy({} as LayerResourceBridge, {
      get: (_target, key) => key === 'installLayerPixelsChecked' ? () => true : () => undefined,
    }));
    const exactContent = '  Keep exact\r\ncopy  ';
    const text = await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: exactContent, align: 'right', color: '#FF0000' }, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const });
    expect(text.code).toBe('committed');
    const layers = useEditorStore.getState().document?.layers ?? [];
    const added = layers[layers.length - 1];
    expect(added?.text).toMatchObject({ content: exactContent, align: 'right', color: '#ff0000', x: 6, y: 15 });
    expect(mintHistoryRecipeV1(useEditorStore.getState().history.undoStack, { startIndex: 0, endIndex: 0 }, { name: 'Text', description: 'Exact local text.' }).recipe?.steps).toMatchObject([
      { type: 'add-text-layer', text: { content: exactContent, align: 'right', color: '#ff0000' } },
    ]);
    expect((await executeAgentResizeCanvasV1({ documentId: document.id, revision: 9 }, { width: 80, height: 40, anchor: 'center' }, { gate: gate(), assessLiveCapability: () => 'ok' as const })).code).toBe('no-op');
    const replacement = { ...useEditorStore.getState().document!, layers: [...useEditorStore.getState().document!.layers], activeLayerId: 'raster-private-id' };
    expect((await executeAgentAddTextLayerV1({ documentId: replacement.id, revision: replacement.revision }, { documentId: replacement.id, revision: replacement.revision, handle: 'layer-1' }, { content: 'x' }, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const })).code).toBe('document-changed');
    useEditorStore.getState().setDocument(replacement);
    replacement.layers[0]!.locked = true;
    expect((await executeAgentAddTextLayerV1({ documentId: replacement.id, revision: replacement.revision }, { documentId: replacement.id, revision: replacement.revision, handle: 'layer-1' }, { content: 'x' }, { gate: gate(), assessLiveCapability: () => 'ok' as const })).code).toBe('target-locked');
  });

  it('recognizes only provider-safe adjacent-revision receipts', () => {
    expect(isAgentRecipeActionReceiptV1(Object.assign(Object.create(null), { revisionBefore: 2, revisionAfter: 3 }))).toBe(true);
    expect(isAgentRecipeActionReceiptV1({ revisionBefore: 2, revisionAfter: 4 })).toBe(false);
    expect(isAgentRecipeActionReceiptV1({ revisionBefore: 2, revisionAfter: 3, historyEntriesBefore: 4 })).toBe(false);
  });

  it('commits the exact outer resize while rejecting a synchronous subscriber mutation', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    let reentered = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!reentered && state.document?.revision === (previous.document?.revision ?? -1) + 1) {
        reentered = true;
        useEditorStore.getState().commitCompletedResourceCommand('Unexpected follow-up', () => undefined, () => undefined);
      }
    });
    const outcome = await executeAgentResizeCanvasV1(binding(document), { width: 81, height: 40, anchor: 'center' }, { gate: gate(), assessLiveCapability: () => 'ok' as const });
    unsubscribe();
    expect(outcome).toMatchObject({ code: 'committed', receipt: { revisionBefore: 8, revisionAfter: 9 } });
    expect(reentered).toBe(true);
    expect(useEditorStore.getState().document?.revision).toBe(9);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack.some((command) => command.label === 'Unexpected follow-up')).toBe(false);
  });

  it('accepts a cap-trimmed history only when it retains the exact prior suffix and creates a new top command', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const old = { label: 'Old retained command', do: () => undefined, undo: () => undefined, memoryBytes: 1 };
    const history = pushCommand(createHistoryState(1, 1), old);
    useEditorStore.setState({ history });
    const outcome = await executeAgentResizeCanvasV1(binding(document), { width: 81, height: 40, anchor: 'center' }, { expectedDocument: document, gate: gate(), assessLiveCapability: () => 'ok' as const });
    expect(outcome.code).toBe('committed');
    const after = useEditorStore.getState().history;
    expect(after.undoStack).toHaveLength(1);
    expect(after.undoStack[0]).not.toBe(old);
    expect(after.undoStack[0]?.label).toContain('Canvas');
  });

  it('checks Stop state inside the queued lock before it touches the store', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const queuedGate = gate();
    let release!: () => void;
    let acquired!: () => void;
    const acquiredLock = new Promise<void>((resolve) => { acquired = resolve; });
    const held = queuedGate.runExclusive(() => new Promise<void>((resolve) => { release = resolve; acquired(); }));
    await acquiredLock;
    const controller = new AbortController();
    const pending = executeAgentResizeCanvasV1(binding(document), { width: 81, height: 40, anchor: 'center' }, {
      expectedDocument: document,
      gate: queuedGate,
      signal: controller.signal,
      assertActive: () => !controller.signal.aborted,
    });
    controller.abort();
    // Cancellation while queued resolves before a held predecessor releases.
    expect((await pending).code).toBe('aborted');
    release(); await held;
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('admits resize and text only through the inside-lock live capability seam before resources or history change', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const calls: string[] = [];
    const capability = () => { calls.push('checked'); return 'unsafe' as const; };
    expect((await executeAgentResizeCanvasV1(binding(document), { width: 81, height: 40, anchor: 'center' }, { gate: gate(), assessLiveCapability: capability })).code).toBe('unsafe');
    expect((await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'x' }, { gate: gate(), assessLiveCapability: capability })).code).toBe('unsafe');
    expect(calls).toEqual(['checked', 'checked']);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('fails closed when a resize or text action has no live capability assessor', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    expect((await executeAgentResizeCanvasV1(binding(document), { width: 81, height: 40, anchor: 'center' }, { gate: gate() })).code).toBe('capability-unavailable');
    expect((await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'x' }, { gate: gate() })).code).toBe('capability-unavailable');
    expect(useEditorStore.getState().document).toBe(document);
  });

  it('rejects missing or false initial checked installs before publishing document/history and cleans partial allocation', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    useEditorStore.getState().setResourceBridge({} as LayerResourceBridge);
    expect((await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'x' }, { gate: gate(), assessLiveCapability: () => 'ok' })).code).toBe('capability-unavailable');
    const disposed = vi.fn();
    useEditorStore.getState().setResourceBridge({ installLayerPixelsChecked: vi.fn(() => false), disposeLayer: disposed } as unknown as LayerResourceBridge);
    expect((await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'x' }, { gate: gate(), assessLiveCapability: () => 'ok' })).code).toBe('commit-failed');
    // The checked installer owns its provisional cleanup on false; executor
    // must not issue a second dispose against the same ID.
    expect(disposed).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('fails before allocation/history when a browser canvas cannot rasterize approved nonblank text', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const install = vi.fn(() => true);
    useEditorStore.getState().setResourceBridge({ installLayerPixelsChecked: install, disposeLayer: vi.fn() } as unknown as LayerResourceBridge);
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });
    try {
      const outcome = await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'Visible text' }, { gate: gate(), assessLiveCapability: () => 'ok' });
      expect(outcome.code).toBe('commit-failed');
    } finally {
      vi.unstubAllGlobals();
    }
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('rejects a resize whose shifted layer offset would no longer be provider-graph representable', async () => {
    const document = fixture(); document.layers[0]!.offset.x = 1_000_000; useEditorStore.getState().setDocument(document);
    const result = await executeAgentResizeCanvasV1(binding(document), { width: 82, height: 40, anchor: 'right' }, { gate: gate(), assessLiveCapability: () => 'ok' as const });
    expect(result.code).toBe('commit-failed');
    expect(useEditorStore.getState().document).toBe(document);
  });

  it('retains a committed text resource while rejecting a synchronous subscriber mutation', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const disposed = vi.fn();
    useEditorStore.getState().setResourceBridge(new Proxy({} as LayerResourceBridge, {
      get: (_target, key) => key === 'disposeLayer' ? disposed : key === 'installLayerPixelsChecked' ? () => true : () => undefined,
    }));
    let reentered = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!reentered && state.document?.revision === (previous.document?.revision ?? -1) + 1) {
        reentered = true;
        useEditorStore.getState().commitCompletedResourceCommand('Reentrant mutation', () => undefined, () => undefined);
        throw new Error('subscriber after reentry');
      }
    });
    const outcome = await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'Retain me' }, {
      gate: gate(), assessLiveCapability: () => 'ok',
    });
    unsubscribe();
    expect(outcome).toMatchObject({ code: 'committed', receipt: { revisionBefore: 8, revisionAfter: 9 } });
    const added = useEditorStore.getState().document?.layers.find((layer) => layer.text?.content === 'Retain me');
    expect(added).toBeDefined();
    expect(disposed).not.toHaveBeenCalledWith(added?.id);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack.some((command) => command.label === 'Reentrant mutation')).toBe(false);
  });

  it('re-homes exact text bytes onto a bridge synchronously swapped during publication', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const firstUploads: unknown[][] = []; const secondUploads: unknown[][] = [];
    const first = { createLayer: vi.fn(), applyImage: vi.fn((...args: unknown[]) => firstUploads.push(args)), installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge;
    const second = { createLayer: vi.fn(), applyImage: vi.fn((...args: unknown[]) => secondUploads.push(args)), installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge;
    useEditorStore.getState().setResourceBridge(first);
    let swapped = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!swapped && state.document?.revision === (previous.document?.revision ?? -1) + 1) {
        swapped = true; useEditorStore.getState().setResourceBridge(second);
      }
    });
    const outcome = await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'Bridge exact' }, { gate: gate(), assessLiveCapability: () => 'ok' });
    unsubscribe();
    expect(outcome.code).toBe('committed');
    const secondInstall = (second as unknown as { installLayerPixelsChecked: ReturnType<typeof vi.fn> }).installLayerPixelsChecked;
    const firstInstall = (first as unknown as { installLayerPixelsChecked: ReturnType<typeof vi.fn> }).installLayerPixelsChecked;
    expect(secondInstall).toHaveBeenCalledTimes(1);
    expect(secondInstall.mock.calls[0]?.[3]).toBeInstanceOf(Uint8Array);
    expect(secondInstall.mock.calls[0]?.[3]).toEqual(firstInstall.mock.calls[0]?.[3]);
    expect((first as unknown as { disposeLayer: ReturnType<typeof vi.fn> }).disposeLayer).toHaveBeenCalled();
  });

  it('releases stale A and returns a committed renderer-recovery receipt when publication swaps A to null', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const first = { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge;
    useEditorStore.getState().setResourceBridge(first);
    let swapped = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!swapped && state.document?.revision === (previous.document?.revision ?? -1) + 1) {
        swapped = true; useEditorStore.getState().setResourceBridge(null);
      }
    });
    const outcome = await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'Recover later' }, { gate: gate(), assessLiveCapability: () => 'ok' });
    unsubscribe();
    expect(outcome).toMatchObject({ code: 'committed-renderer-unavailable', receipt: { revisionBefore: 8, revisionAfter: 9 } });
    expect((first as unknown as { disposeLayer: ReturnType<typeof vi.fn> }).disposeLayer).toHaveBeenCalledTimes(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.text?.content === 'Recover later')).toBe(false);
  });

  it('fails closed and cleans a partial replacement allocation when bridge re-home upload fails', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const first = { createLayer: vi.fn(), applyImage: vi.fn(), installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge;
    const second = { createLayer: vi.fn(), applyImage: vi.fn(() => { throw new Error('replacement upload failed'); }), installLayerPixelsChecked: vi.fn(() => false), disposeLayer: vi.fn() } as unknown as LayerResourceBridge;
    useEditorStore.getState().setResourceBridge(first);
    let swapped = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!swapped && state.document?.revision === (previous.document?.revision ?? -1) + 1) {
        swapped = true; useEditorStore.getState().setResourceBridge(second);
      }
    });
    const outcome = await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'Keep journalled' }, { gate: gate(), assessLiveCapability: () => 'ok' });
    unsubscribe();
    expect(outcome).toMatchObject({ code: 'committed-renderer-unavailable', receipt: { revisionBefore: 8, revisionAfter: 9 } });
    expect((second as unknown as { disposeLayer: ReturnType<typeof vi.fn> }).disposeLayer).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.text?.content === 'Keep journalled')).toBe(true);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.text?.content === 'Keep journalled')).toBe(false);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  });

  it('re-homes again when the first replacement bridge synchronously changes to a second bridge', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const first = { createLayer: vi.fn(), applyImage: vi.fn(), installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge;
    const thirdUploads: unknown[][] = [];
    const third = { createLayer: vi.fn(), applyImage: vi.fn((...args: unknown[]) => thirdUploads.push(args)), installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge;
    const second = { createLayer: vi.fn(), applyImage: vi.fn(), installLayerPixelsChecked: vi.fn(() => { useEditorStore.getState().setResourceBridge(third); return false; }), disposeLayer: vi.fn() } as unknown as LayerResourceBridge;
    useEditorStore.getState().setResourceBridge(first);
    let swapped = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!swapped && state.document?.revision === (previous.document?.revision ?? -1) + 1) {
        swapped = true; useEditorStore.getState().setResourceBridge(second);
      }
    });
    const outcome = await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'A B C bridge' }, { gate: gate(), assessLiveCapability: () => 'ok' });
    unsubscribe();
    expect(outcome.code).toBe('committed');
    expect((third as unknown as { installLayerPixelsChecked: ReturnType<typeof vi.fn> }).installLayerPixelsChecked).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().resourceBridge).toBe(third);
    expect((first as unknown as { disposeLayer: ReturnType<typeof vi.fn> }).disposeLayer).toHaveBeenCalled();
  });

  it('treats a subscriber throw after atomic publication as a committed resize with an undoable command', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    let thrown = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!thrown && state.document?.revision === (previous.document?.revision ?? -1) + 1) {
        thrown = true;
        throw new Error('subscriber failure');
      }
    });
    const outcome = await executeAgentResizeCanvasV1(binding(document), { width: 81, height: 40, anchor: 'center' }, { gate: gate(), assessLiveCapability: () => 'ok' as const });
    unsubscribe();
    expect(outcome.code).toBe('committed');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.width).toBe(80);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.width).toBe(81);
    expect(useEditorStore.getState().document?.revision).toBe(9);
  });

  it('stops as commit-state-uncertain when a real resize publication loses its witness', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const state = useEditorStore.getState();
    const publish = state.commitDocumentChange;
    vi.spyOn(state, 'commitDocumentChange').mockImplementation((...args) => {
      publish(...args);
      return null;
    });
    const outcome = await executeAgentResizeCanvasV1(binding(document), { width: 81, height: 40, anchor: 'center' }, { gate: gate(), assessLiveCapability: () => 'ok' as const });
    expect(outcome).toEqual({ code: 'commit-state-uncertain' });
    expect(useEditorStore.getState().document).toMatchObject({ width: 81, revision: 9 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.width).toBe(80);
  });

  it('stops as commit-state-uncertain when a real portable-look publication throws after commit', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const snapshot = captureLookPresetSnapshotV1({ id: 'vivid', label: 'Vivid', nodes: [{ type: 'vibrance', params: { vibrance: .2, saturation: .1 } }] });
    const state = useEditorStore.getState();
    const publish = state.commitDocumentChange;
    vi.spyOn(state, 'commitDocumentChange').mockImplementation((...args) => {
      publish(...args);
      throw new Error('lost receipt after publication');
    });
    const outcome = await executeAgentApplyPortableLookV1(binding(document), layerBinding(document), { layer: 'layer-1', presetId: 'vivid' }, snapshot, { gate: gate(), assessLiveCapability: () => 'ok' as const });
    expect(outcome).toEqual({ code: 'commit-state-uncertain' });
    expect(useEditorStore.getState().document?.layers[0]?.effects).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers[0]?.effects).toHaveLength(0);
  });

  it('retains published text resources and reports uncertainty when its completed-resource witness throws', async () => {
    const document = fixture(); useEditorStore.getState().setDocument(document);
    const disposed = vi.fn();
    useEditorStore.getState().setResourceBridge({ installLayerPixelsChecked: vi.fn(() => true), disposeLayer: disposed } as unknown as LayerResourceBridge);
    const state = useEditorStore.getState();
    const publish = state.commitCompletedDocumentResourceCommand;
    vi.spyOn(state, 'commitCompletedDocumentResourceCommand').mockImplementation((...args) => {
      publish(...args);
      throw new Error('lost resource receipt after publication');
    });
    const outcome = await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'Keep ownership' }, { gate: gate(), assessLiveCapability: () => 'ok' });
    expect(outcome).toEqual({ code: 'commit-state-uncertain' });
    const added = useEditorStore.getState().document?.layers.find((layer) => layer.text?.content === 'Keep ownership');
    expect(added).toBeDefined();
    expect(disposed).not.toHaveBeenCalledWith(added?.id);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(disposed).toHaveBeenCalledWith(added?.id);
  });

  it('rejects groups as active targets', async () => {
    const group = createGroupLayer({ id: 'group-id', name: 'Private group', width: 80, height: 40 });
    const document = createDocument({ id: 'document-private-id', name: 'Private document', width: 80, height: 40, layers: [group], activeLayerId: group.id }); document.revision = 8;
    useEditorStore.getState().setDocument(document);
    expect((await executeAgentAddTextLayerV1(binding(document), layerBinding(document), { content: 'x' }, { gate: gate(), assessLiveCapability: () => 'ok' as const })).code).toBe('target-incompatible');
  });
});
