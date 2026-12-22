// A pending asynchronous stroke commit is settled by the next history command. An action that
// snapshots the document BEFORE that settlement builds its after-state on the pre-stroke
// document: publishing it drops whatever the settled stroke published, and its Undo restores a
// document that predates the stroke. Every action here must settle the stroke first.
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerPendingRasterCommit, useEditorStore, type LayerResourceBridge } from './editorStore';

const state = () => useEditorStore.getState();
const layerNamed = (id: string) => state().document!.layers.find((layer) => layer.id === id)!;

/** A bridge whose every method is an inert spy: these actions only need one to exist. */
function inertBridge(): LayerResourceBridge {
  const methods = new Map<PropertyKey, unknown>();

  return new Proxy({}, {
    get: (_target, key) => {
      if (key === 'executeManualDocumentGeometry' || key === 'then') return undefined;
      if (!methods.has(key)) methods.set(key, vi.fn());

      return methods.get(key);
    },
  }) as LayerResourceBridge;
}

interface Case {
  readonly name: string;
  /** The step the action adds; showing or hiding a layer adds none. */
  readonly label: string | RegExp | null;
  readonly prepare?: (layerId: string) => void;
  readonly run: (layerId: string) => void;
}

const effectId = (layerId: string) => layerNamed(layerId).effects[0]!.id;
const withEffect = () => state().addEffectToActiveLayer('brightness-contrast');

const CASES: readonly Case[] = [
  { name: 'selectAll', label: 'Select all', run: () => state().selectAll() },
  {
    name: 'applySelection',
    label: 'Change selection',
    run: () => state().applySelection(createSelectionFromMask(4, 4, new Float32Array(16).fill(1)), 'replace'),
  },
  { name: 'setLayerVisibility', label: null, run: (id) => state().setLayerVisibility(id, false) },
  { name: 'setLayerOpacity', label: 'Change layer opacity', run: (id) => state().setLayerOpacity(id, 0.5) },
  { name: 'setLayerBlendMode', label: 'Change blend mode', run: (id) => state().setLayerBlendMode(id, 'multiply') },
  { name: 'addEffectToActiveLayer', label: /^Add /, run: withEffect },
  { name: 'addAdjustmentLayer', label: /./, run: () => state().addAdjustmentLayer('brightness-contrast') },
  { name: 'duplicateActiveLayer', label: 'Duplicate layer', run: () => state().duplicateActiveLayer() },
  { name: 'addLayerMask', label: 'Add white mask', run: () => state().addLayerMask('white') },
  { name: 'duplicateEffect', label: /^Duplicate /, prepare: withEffect, run: (id) => state().duplicateEffect(id, effectId(id)) },
  { name: 'setEffectOpacity', label: 'Change Brightness-Contrast opacity', prepare: withEffect, run: (id) => state().setEffectOpacity(id, effectId(id), 0.5) },
  {
    name: 'setEffectsOpacity',
    label: 'Change Brightness-Contrast opacity',
    prepare: withEffect,
    run: (id) => state().setEffectsOpacity(id, [{ nodeId: effectId(id), opacity: 0.25 }]),
  },
  { name: 'setEffectParam', label: /./, prepare: withEffect, run: (id) => state().setEffectParam(id, effectId(id), 'brightness', 0.2) },
];

describe('actions settle a pending stroke before they snapshot the document', () => {
  beforeEach(() => {
    state().setDocument(createBlankDocument(4, 4, 'Photo'));
    state().setResourceBridge(inertBridge());
  });

  afterEach(() => {
    state().setResourceBridge(null);
  });

  it.each(CASES)('$name keeps what the settled stroke published, through Undo and Redo', ({ label, prepare, run }) => {
    const layerId = state().activeLayerId!;
    prepare?.(layerId);
    const settledBefore = state().history.undoStack.length;
    const flush = vi.fn(() => state().setLayerName(layerId, 'Stroke'));
    const unregister = registerPendingRasterCommit(flush);

    try {
      run(layerId);
    } finally {
      unregister();
    }

    expect(flush).toHaveBeenCalledTimes(1);
    const labels = state().history.undoStack.slice(settledBefore).map((command) => command.label);
    expect(labels).toHaveLength(label === null ? 1 : 2);
    expect(labels[0]).toBe('Rename layer');
    if (label !== null) expect(labels[1]).toMatch(label);
    expect(layerNamed(layerId).name).toBe('Stroke');
    if (label === null) return;

    state().undo();
    expect(layerNamed(layerId).name).toBe('Stroke');
    state().redo();
    expect(layerNamed(layerId).name).toBe('Stroke');
  });
});
