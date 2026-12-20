import { beforeEach, describe, expect, it } from 'vitest';

import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import { detachLayerStylePreset } from '@/lib/layer/layerStylePresetCapture';
import type { LayerStyleSelectionRequest } from '@/state/slices/layerStyleSelectionSlice';

import { useEditorStore, type LayerBatchNamingRequest } from './editorStore';

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null, customLayerStylePresets: [] });
  const layers = ['First', 'Second', 'Unselected'].map((name, index) => ({
    ...createRasterLayer({ id: name, name, width: 10, height: 8 }), offset: { x: index + 2, y: index + 3 },
  }));
  useEditorStore.getState().setDocument(createDocument({ name: 'Selected layers', width: 40, height: 30, layers, activeLayerId: 'Second' }));
  useEditorStore.getState().setLayerSelection(['First', 'Second'], 'Second');
});

function naming(): LayerBatchNamingRequest {
  const state = useEditorStore.getState();
  return { expectedDocument: state.document!, members: state.selectedLayerIds.map(layerId => ({ layerId, originalName: layerId, name: 'Renamed ' + layerId })) };
}
function styleRequest(): LayerStyleSelectionRequest {
  const state = useEditorStore.getState();
  const preset = LAYER_STYLE_PRESETS[0]!;
  const definition = detachLayerStylePreset(preset);
  if (!definition) throw new Error('Expected a valid style preset.');
  return { expectedDocument: state.document!, expectedHistory: state.history, expectedEpoch: state.documentReplacementEpoch,
    expectedBridge: state.resourceBridge, expectedSelection: state.selectedLayerIds, expectedActiveId: state.activeLayerId,
    expectedEditTarget: state.activeEditTarget, expectedEffectId: state.selectedEffectId, memberIds: [...state.selectedLayerIds],
    choice: { source: 'builtin', id: preset.id }, definition, expectedPreset: preset };
}
function expectRoundTrip(before: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>) {
  const after = useEditorStore.getState().document;
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect(useEditorStore.getState().selectedLayerIds).toEqual(['First', 'Second']);
  expect(useEditorStore.getState().activeLayerId).toBe('Second');
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(before);
  useEditorStore.getState().redo();
  expect(useEditorStore.getState().document).toBe(after);
  expect(useEditorStore.getState().selectedLayerIds).toEqual(['First', 'Second']);
}

describe('native reviewed selected-layer actions', () => {
  it('renames exactly the complete set in one reversible command', () => {
    const request = naming();
    useEditorStore.getState().setLayerNames(request);
    expect(useEditorStore.getState().document!.layers.map(layer => layer.name)).toEqual(['Renamed First', 'Renamed Second', 'Unselected']);
    expect(useEditorStore.getState().document!.layers[2]).toBe(request.expectedDocument.layers[2]);
    expectRoundTrip(request.expectedDocument);
  });

  it.each(['partial', 'duplicate', 'stale-name', 'blank', 'clone', 'unchanged'] as const)('refuses %s batch naming without a partial command', kind => {
    const request = naming();
    let members = [...request.members];
    if (kind === 'partial') members = members.slice(0, 1);
    if (kind === 'duplicate') members = [members[0]!, members[0]!];
    if (kind === 'stale-name') members[1] = { ...members[1]!, originalName: 'Foreign name' };
    if (kind === 'blank') members[1] = { ...members[1]!, name: '   ' };
    if (kind === 'unchanged') members = members.map(member => ({ ...member, name: member.originalName }));
    useEditorStore.getState().setLayerNames({ expectedDocument: kind === 'clone' ? { ...request.expectedDocument } : request.expectedDocument, members });
    expect(useEditorStore.getState().document).toBe(request.expectedDocument);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('aligns the complete set and preserves unselected geometry through Undo and Redo', () => {
    const state = useEditorStore.getState();
    const before = state.document!;
    state.alignLayerSelection({ expectedDocument: before, memberIds: state.selectedLayerIds, kind: 'right', target: 'canvas' });
    const after = useEditorStore.getState().document!;
    expect(after.layers.slice(0, 2).map(layer => layer.offset)).toEqual([{ x: 30, y: 3 }, { x: 30, y: 4 }]);
    expect(after.layers[2]).toBe(before.layers[2]);
    expectRoundTrip(before);
  });

  it('aligns rotated and perspective children inside a group by visible bounds in one reversible command', () => {
    const group = createGroupLayer({ id: 'Group', name: 'Group', width: 200, height: 150 });
    const rotated = createRasterLayer({ id: 'First', name: 'First', parentId: group.id, width: 40, height: 20, offset: { x: 10, y: 12 }, rotation: Math.PI / 4 });
    const quad = {
      ...createRasterLayer({ id: 'Second', name: 'Second', parentId: group.id, width: 40, height: 20, offset: { x: 0, y: 0 } }),
      quad: { corners: [{ x: 30, y: 20 }, { x: 80, y: 15 }, { x: 75, y: 60 }, { x: 25, y: 55 }] as const },
    };
    useEditorStore.getState().setDocument(createDocument({ name: 'Transformed group', width: 200, height: 150, layers: [group, rotated, quad], activeLayerId: 'Second' }));
    useEditorStore.getState().setLayerSelection(['First', 'Second'], 'Second');
    const before = useEditorStore.getState().document!;

    useEditorStore.getState().alignLayerSelection({ expectedDocument: before, memberIds: ['First', 'Second'], kind: 'right', target: 'canvas' });
    const after = useEditorStore.getState().document!;
    for (const id of ['First', 'Second']) {
      const bounds = layerDocumentBounds(after.layers.find((layer) => layer.id === id)!);
      expect(bounds.x + bounds.w).toBeCloseTo(200, 9);
    }
    expectRoundTrip(before);

    // Repeating the same alignment is a complete no-op with no extra History entry.
    const aligned = useEditorStore.getState();
    aligned.alignLayerSelection({ expectedDocument: aligned.document!, memberIds: ['First', 'Second'], kind: 'right', target: 'canvas' });
    expect(useEditorStore.getState().document).toBe(aligned.document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('refuses the entire alignment when one selected member is locked', () => {
    const source = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({ ...source, layers: source.layers.map(layer => layer.id === 'First' ? { ...layer, locked: true } : layer) });
    useEditorStore.getState().setLayerSelection(['First', 'Second'], 'Second');
    const state = useEditorStore.getState();
    state.alignLayerSelection({ expectedDocument: state.document!, memberIds: state.selectedLayerIds, kind: 'left', target: 'canvas' });
    expect(useEditorStore.getState().document).toBe(state.document);
    expect(useEditorStore.getState().history).toBe(state.history);
  });

  it('refuses a stale or partial alignment and drops a complete no-op', () => {
    const state = useEditorStore.getState();
    const request = { expectedDocument: state.document!, memberIds: state.selectedLayerIds, kind: 'left', target: 'canvas' } as const;
    state.alignLayerSelection({ ...request, memberIds: ['First'] });
    state.alignLayerSelection({ ...request, expectedDocument: { ...state.document! } });
    expect(useEditorStore.getState().history).toBe(state.history);
    state.alignLayerSelection(request);
    const aligned = useEditorStore.getState();
    aligned.alignLayerSelection({ ...request, expectedDocument: aligned.document! });
    expect(useEditorStore.getState().document).toBe(aligned.document);
    expect(useEditorStore.getState().history).toBe(aligned.history);
  });

  it('appends fresh style IDs per selected target in one reversible command', () => {
    const request = styleRequest();
    useEditorStore.getState().applyLayerStyleSelection(request);
    const after = useEditorStore.getState().document!;
    const styles = after.layers.slice(0, 2).flatMap(layer => layer.styles);
    expect(styles).toHaveLength(request.definition.styles.length * 2);
    expect(new Set(styles.map(style => style.id)).size).toBe(styles.length);
    expect(styles[0]).toMatchObject({ ...request.definition.styles[0]!, enabled: request.definition.styles[0]!.enabled ?? true });
    expect(after.layers[2]).toBe(request.expectedDocument.layers[2]);
    expectRoundTrip(request.expectedDocument);
  });

  it.each(['history', 'selection', 'definition', 'epoch'] as const)('refuses style application after %s drift without publishing', kind => {
    const request = styleRequest();
    const state = useEditorStore.getState();
    if (kind === 'history') useEditorStore.setState({ history: { ...state.history } });
    if (kind === 'selection') useEditorStore.setState({ selectedLayerIds: [...state.selectedLayerIds] });
    if (kind === 'definition') request.definition.styles[0]!.params.opacity = 0.99;
    const current = useEditorStore.getState();
    current.applyLayerStyleSelection(kind === 'epoch' ? { ...request, expectedEpoch: request.expectedEpoch + 1 } : request);
    expect(useEditorStore.getState().document).toBe(current.document);
    expect(useEditorStore.getState().history).toBe(current.history);
  });
});
