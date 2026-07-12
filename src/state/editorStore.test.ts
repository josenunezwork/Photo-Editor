import { beforeEach, describe, expect, it } from 'vitest';

import { PANEL_DOCK_DEFAULT_WIDTH, PANEL_DOCK_MAX_WIDTH, PANEL_DOCK_MIN_WIDTH } from '@/lib/panelDock';
import { getPreset, instantiateOpPresetNodes, opPresetInstanceKey } from '@/engine/ops/presets';
import { getTextStylePreset } from '@/lib/textStylePresets';
import { createBlankDocument, createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';

import { initializeBlankDocumentResources, useEditorStore, type LayerResourceBridge } from './editorStore';

beforeEach(() => {
  useEditorStore.setState({
    customLayerStylePresets: [],
    customPresets: [],
    customTextStylePresets: [],
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    compareEffectsSplit: 0.5,
    effectSoloTarget: null,
    documentStartContext: null,
    lastPickedColor: null,
    recentColors: [],
    resourceBridge: null,
    savedColors: [],
  });
});

describe('editorStore fresh blank canvas lifecycle', () => {
  it('allocates a transparent raster resource for automation-created blank documents', () => {
    const document = createBlankDocument(100, 50, 'Automation blank');
    const created: Array<{ fill: readonly [number, number, number, number] | undefined; layerId: string }> = [];
    const bridge = createResourceBridgeMock({
      createLayer: (layer, fill) => created.push({ fill, layerId: layer.id }),
    });

    initializeBlankDocumentResources(document, bridge);

    expect(created).toEqual([{
      fill: [0, 0, 0, 0],
      layerId: document.activeLayerId,
    }]);
  });

  it('keeps launch guidance through view, workspace, and structural changes until content is authored', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().setActiveTool('brush');
    useEditorStore.getState().setViewport({ panX: 12, panY: -4, zoom: 1.5 });
    useEditorStore.getState().setExperienceMode('pro');
    useEditorStore.getState().markDocumentSaved('blank.gimpshop');

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().addLayer();

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Add layer');

    useEditorStore.getState().addTextLayer({ content: 'Hello' });

    expect(useEditorStore.getState().documentStartContext).toBeNull();
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Add text layer');
  });

  it('restores and reconsumes launch guidance when the first authored content is undone and redone', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayer({ fill: 'white' });

    expect(useEditorStore.getState().documentStartContext).toBeNull();

    useEditorStore.getState().undo();

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().redo();

    expect(useEditorStore.getState().documentStartContext).toBeNull();
  });

  it('makes completed document and pixel-resource content boundaries reversible', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const beforePlacement = useEditorStore.getState().document;

    if (!beforePlacement) {
      throw new Error('Expected a document');
    }

    useEditorStore.getState().commitDocumentChange(
      'Place image',
      beforePlacement,
      { ...beforePlacement, name: 'Placed content' },
      { consumesFreshCanvas: true },
    );

    expect(useEditorStore.getState().documentStartContext).toBeNull();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().documentStartContext).toBeNull();

    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().commitCompletedResourceCommand(
      'Brush stroke',
      () => undefined,
      () => undefined,
      undefined,
      undefined,
      { consumesFreshCanvas: true },
    );

    expect(useEditorStore.getState().documentStartContext).toBeNull();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().documentStartContext).toBeNull();
  });

  it('clears fresh-canvas guidance for loaded documents and accepts an explicit blank-canvas boundary', () => {
    const layer = createRasterLayer({ id: 'loaded', name: 'Loaded image', width: 80, height: 40 });
    const document = createDocument({
      id: 'loaded-document',
      name: 'Loaded image',
      width: 80,
      height: 40,
      layers: [layer],
      activeLayerId: layer.id,
    });

    useEditorStore.getState().setDocument(document, {
      dirty: true,
      startContext: 'blank-canvas',
    });
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().setDocument(document, { dirty: false });
    expect(useEditorStore.getState().documentStartContext).toBeNull();

    useEditorStore.getState().setDocument(null);
    expect(useEditorStore.getState().documentStartContext).toBeNull();
  });

  it('does not consume launch guidance for canonical no-op document commands', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer');
    }

    useEditorStore.getState().setLayerOffset(layerId, { x: 0, y: 0 });
    useEditorStore.getState().setLayerOpacity(layerId, 1);
    useEditorStore.getState().setLayerVisibility(layerId, true);
    useEditorStore.getState().setLayerLocked(layerId, false);
    useEditorStore.getState().selectNone();
    const document = useEditorStore.getState().document;

    if (!document) {
      throw new Error('Expected a document');
    }

    useEditorStore.getState().commitDocumentChange('No-op preview', document, document);

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('preserves launch guidance across a canceled document preview', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const before = useEditorStore.getState().document;
    const layerId = before?.activeLayerId;

    if (!before || !layerId) {
      throw new Error('Expected an active layer');
    }

    useEditorStore.getState().beginLayerOpacityChange(layerId);
    useEditorStore.getState().previewLayerOpacity(layerId, 0.5);

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    useEditorStore.getState().previewDocument(before);

    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

describe('editorStore.applyPreset', () => {
  it('commits the exact deterministic nodes shown by a look audition as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const before = useEditorStore.getState().document;
    const preset = getPreset('portra-soft');
    const layerId = before?.activeLayerId;

    if (!before || !preset || !layerId) {
      throw new Error('Expected a document, active layer, and Portra Soft preset');
    }

    const expected = instantiateOpPresetNodes(
      preset,
      opPresetInstanceKey(before.id, before.revision, layerId, preset.id),
    );

    useEditorStore.getState().applyPreset(preset.id);

    expect(activeLayer().effects).toEqual(expected);
    expect(useEditorStore.getState().selectedEffectId).toBe(expected[expected.length - 1]?.id);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Apply Portra Soft');
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().undo();

    expect(activeLayer().effects).toEqual([]);
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');

    useEditorStore.getState().redo();

    expect(activeLayer().effects).toEqual(expected);
    expect(useEditorStore.getState().documentStartContext).toBe('blank-canvas');
  });
});

function activeLayerOffset(): { x: number; y: number } {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer.offset;
}

function activeLayer() {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer;
}

function layerByName(name: string) {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.name === name);

  if (!layer) {
    throw new Error('Expected layer named ' + name);
  }

  return layer;
}

function layerNames(): string[] {
  const document = useEditorStore.getState().document;

  if (!document) {
    throw new Error('Expected a document');
  }

  return document.layers.map((layer) => layer.name);
}

function documentGuides() {
  const document = useEditorStore.getState().document;

  if (!document) {
    throw new Error('Expected a document');
  }

  return document.guides;
}

function rectMask(width: number, height: number, x: number, y: number, w: number, h: number): Float32Array {
  const mask = new Float32Array(width * height);

  for (let row = y; row < y + h; row += 1) {
    for (let column = x; column < x + w; column += 1) {
      mask[row * width + column] = 1;
    }
  }

  return mask;
}

function createResourceBridgeMock(overrides: Partial<LayerResourceBridge> = {}): LayerResourceBridge {
  return {
    applyCoverage: () => {},
    applyDisplacementWarp: () => {},
    applyImage: () => {},
    applyMask: () => {},
    captureCompositeSample: () => null,
    captureHistogram: () => null,
    clearLayer: () => {},
    copyLayer: () => {},
    copyMask: () => {},
    createLayer: () => {},
    createMask: () => {},
    deleteMask: () => {},
    disposeBackup: () => {},
    disposeLayer: () => {},
    duplicateLayer: () => {},
    flipLayer: () => {},
    getPerfStats: () => null,
    invalidateEffectCache: () => {},
    invalidateEffectCaches: () => {},
    replaceLayer: () => {},
    replaceMask: () => {},
    resampleDrawable: () => {},
    restoreLayer: () => {},
    restoreMask: () => {},
    rotateLayer: () => {},
    runBenchmark: () => null,
    uploadMask: () => {},
    ...overrides,
  };
}

function withCanvasDocumentStub(run: () => void): void {
  const globalWithDocument = globalThis as unknown as { document?: Document };
  const previousDocument = globalWithDocument.document;

  const createStubCanvas = () => {
    const canvas = { width: 1, height: 1 };
    const context = {
      clearRect: () => {},
      fillStyle: '#000000',
      fillText: () => {},
      font: '',
      getImageData: () => {
        const data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
        const alphaIndex = Math.min(data.length - 1, 3);
        data[alphaIndex] = 255;
        return { data };
      },
      measureText: (text: string) => ({ width: text.length * 8 }),
      textAlign: 'left',
      textBaseline: 'top',
    };

    return {
      getContext: () => context as unknown as CanvasRenderingContext2D,
      get height() {
        return canvas.height;
      },
      set height(value: number) {
        canvas.height = value;
      },
      get width() {
        return canvas.width;
      },
      set width(value: number) {
        canvas.width = value;
      },
    };
  };

  globalWithDocument.document = {
    createElement: (tagName: string) => {
      if (tagName !== 'canvas') {
        throw new Error('Unexpected test element: ' + tagName);
      }

      return createStubCanvas() as unknown as HTMLCanvasElement;
    },
  } as unknown as Document;

  try {
    run();
  } finally {
    if (previousDocument) {
      globalWithDocument.document = previousDocument;
    } else {
      delete globalWithDocument.document;
    }
  }
}

describe('editorStore.resizeCanvas', () => {
  it('keeps legacy top-left anchoring when no anchor is provided', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().resizeCanvas(120, 70);

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
  });

  it('shifts raster layers by half the canvas delta for center anchoring', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().resizeCanvas(120, 70, 'center');

    expect(activeLayerOffset()).toEqual({ x: 10, y: 10 });
  });

  it('shifts guides with anchored content and drops guides outside the resized canvas', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addGuide('vertical', 90);
    useEditorStore.getState().addGuide('horizontal', 10);

    useEditorStore.getState().resizeCanvas(60, 70, 'center');

    expect(documentGuides()).toEqual([
      expect.objectContaining({ orientation: 'horizontal', position: 20 }),
    ]);
  });
});

describe('editorStore guides', () => {
  it('adds a clamped guide as an undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    const guideId = useEditorStore.getState().addGuide('vertical', 140);

    expect(guideId).toEqual(expect.any(String));
    expect(documentGuides()).toEqual([
      { id: guideId, orientation: 'vertical', position: 100 },
    ]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Add vertical guide');

    useEditorStore.getState().undo();
    expect(documentGuides()).toEqual([]);

    useEditorStore.getState().redo();
    expect(documentGuides()).toEqual([
      { id: guideId, orientation: 'vertical', position: 100 },
    ]);
  });

  it('returns an existing duplicate and rejects invalid or documentless additions without history churn', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const guideId = useEditorStore.getState().addGuide('horizontal', 25);
    const historyLength = useEditorStore.getState().history.undoStack.length;

    expect(useEditorStore.getState().addGuide('horizontal', 25)).toBe(guideId);
    expect(useEditorStore.getState().addGuide('horizontal', Number.NaN)).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);

    useEditorStore.getState().setDocument(null);
    expect(useEditorStore.getState().addGuide('vertical', 10)).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('moves guides with clamping and skips missing or unchanged moves', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const guideId = useEditorStore.getState().addGuide('horizontal', 20);

    if (!guideId) {
      throw new Error('Expected guide id');
    }

    const historyBefore = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().moveGuide(guideId, 80);

    expect(documentGuides()[0]?.position).toBe(50);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBefore + 1);

    useEditorStore.getState().moveGuide(guideId, 50);
    useEditorStore.getState().moveGuide('missing', 10);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBefore + 1);

    useEditorStore.getState().undo();
    expect(documentGuides()[0]?.position).toBe(20);
    useEditorStore.getState().redo();
    expect(documentGuides()[0]?.position).toBe(50);
  });

  it('deletes one guide and clears the remainder without no-op history entries', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const verticalId = useEditorStore.getState().addGuide('vertical', 20);
    const horizontalId = useEditorStore.getState().addGuide('horizontal', 30);

    if (!verticalId || !horizontalId) {
      throw new Error('Expected guide ids');
    }

    useEditorStore.getState().deleteGuide(verticalId);
    expect(documentGuides().map((guide) => guide.id)).toEqual([horizontalId]);

    const afterDelete = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().deleteGuide('missing');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(afterDelete);

    useEditorStore.getState().clearGuides();
    expect(documentGuides()).toEqual([]);

    const afterClear = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().clearGuides();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(afterClear);

    useEditorStore.getState().undo();
    expect(documentGuides().map((guide) => guide.id)).toEqual([horizontalId]);
  });

  it('transforms guides with document flips and quarter turns', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addGuide('vertical', 20);
    useEditorStore.getState().addGuide('horizontal', 10);

    useEditorStore.getState().flipDocument('horizontal');
    expect(documentGuides().map(({ orientation, position }) => ({ orientation, position }))).toEqual([
      { orientation: 'vertical', position: 80 },
      { orientation: 'horizontal', position: 10 },
    ]);

    useEditorStore.getState().rotateDocument(true);
    expect(documentGuides().map(({ orientation, position }) => ({ orientation, position }))).toEqual([
      { orientation: 'horizontal', position: 80 },
      { orientation: 'vertical', position: 40 },
    ]);
  });
});

describe('editorStore.resetEffectParams', () => {
  it('restores every parameter and opacity to op defaults as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const node = activeLayer().effects[0];

    if (!node) {
      throw new Error('Expected an effect node');
    }

    const defaults = { ...node.params };
    const firstParam = Object.keys(node.params)[0];

    if (!firstParam) {
      throw new Error('Expected at least one parameter');
    }

    useEditorStore.getState().setEffectParam(layerId, node.id, firstParam, 0.9);
    useEditorStore.getState().setEffectOpacity(layerId, node.id, 0.3);

    const tuned = activeLayer().effects[0];
    expect(tuned?.params[firstParam]).toBe(0.9);
    expect(tuned?.opacity).toBe(0.3);

    const undoBefore = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().resetEffectParams(layerId, node.id);

    const reset = activeLayer().effects[0];
    expect(reset?.params).toEqual(defaults);
    expect(reset?.opacity).toBe(1);
    expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore + 1);

    useEditorStore.getState().undo();
    const afterUndo = activeLayer().effects[0];
    expect(afterUndo?.params[firstParam]).toBe(0.9);
    expect(afterUndo?.opacity).toBe(0.3);
  });

  it('is a no-op with no history entry when the node is already at defaults', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const node = activeLayer().effects[0];

    if (!node) {
      throw new Error('Expected an effect node');
    }

    const undoBefore = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().resetEffectParams(layerId, node.id);
    expect(useEditorStore.getState().history.undoStack.length).toBe(undoBefore);
  });
});

describe('editorStore.saveCurrentLayerAsPreset', () => {
  it('uses the requested custom preset name', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');

    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');

    const presets = useEditorStore.getState().customPresets;
    expect(presets[presets.length - 1]?.label).toBe('Moody Punch');
  });

  it('preserves node enabled state and opacity when saving and applying a custom look', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('levels');
    const source = activeLayer().effects[0];

    if (!source) {
      throw new Error('Expected a source effect');
    }

    useEditorStore.getState().setEffectOpacity(layerId, source.id, 0.42);
    useEditorStore.getState().toggleEffect(layerId, source.id);
    const tuned = activeLayer().effects[0];

    if (!tuned) {
      throw new Error('Expected a tuned source effect');
    }

    useEditorStore.getState().saveCurrentLayerAsPreset('Faded Levels');
    const preset = useEditorStore.getState().customPresets[0];

    expect(preset?.nodes[0]?.enabled).toBe(false);
    expect(preset?.nodes[0]?.opacity).toBe(0.42);
    expect(preset?.nodes[0]?.params).toEqual(tuned.params);
    expect(preset?.nodes[0]?.params).not.toBe(tuned.params);

    if (!preset) {
      throw new Error('Expected a custom preset');
    }

    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().applyPreset(preset.id);

    const applied = activeLayer().effects[0];
    expect(applied?.id).not.toBe(source.id);
    expect(applied?.type).toBe('levels');
    expect(applied?.enabled).toBe(false);
    expect(applied?.opacity).toBe(0.42);

    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Apply Faded Levels');

    useEditorStore.getState().undo();

    expect(activeLayer().effects).toEqual([]);
  });

  it('suffixes duplicate custom preset names', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');

    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');
    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');

    expect(useEditorStore.getState().customPresets.map((preset) => preset.label)).toEqual(['Moody Punch', 'Moody Punch 2']);
  });

  it('deletes custom presets by id', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().saveCurrentLayerAsPreset('Moody Punch');
    const presetId = useEditorStore.getState().customPresets[0]?.id;

    if (!presetId) {
      throw new Error('Expected a custom preset id');
    }

    useEditorStore.getState().deleteCustomPreset(presetId);

    expect(useEditorStore.getState().customPresets).toEqual([]);
  });
});

describe('editorStore.duplicateEffect', () => {
  it('inserts a deep-cloned effect copy after the source and selects it', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('levels');
    const source = activeLayer().effects[0];

    if (!source) {
      throw new Error('Expected a source effect');
    }

    useEditorStore.getState().duplicateEffect(layerId, source.id);

    const effects = activeLayer().effects;
    expect(effects).toHaveLength(2);
    expect(effects[0]).toBe(source);
    expect(effects[1]?.id).not.toBe(source.id);
    expect(effects[1]?.type).toBe(source.type);
    expect(effects[1]?.enabled).toBe(source.enabled);
    expect(effects[1]?.opacity).toBe(source.opacity);
    expect(effects[1]?.params).toEqual(source.params);
    expect(effects[1]?.params).not.toBe(source.params);
    expect(effects[1]?.params.levels).not.toBe(source.params.levels);
    expect(useEditorStore.getState().selectedEffectId).toBe(effects[1]?.id);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Duplicate Levels');
  });

  it('undoes a duplicated effect back to the source selection', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const source = activeLayer().effects[0];

    if (!source) {
      throw new Error('Expected a source effect');
    }

    useEditorStore.getState().duplicateEffect(layerId, source.id);
    useEditorStore.getState().undo();

    expect(activeLayer().effects.map((effect) => effect.id)).toEqual([source.id]);
    expect(useEditorStore.getState().selectedEffectId).toBe(source.id);
  });
});

describe('editorStore.setEffectStackEnabled', () => {
  it('bypasses every effect in the stack as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('levels');

    useEditorStore.getState().setEffectStackEnabled(layerId, false);

    expect(activeLayer().effects.map((effect) => effect.enabled)).toEqual([false, false]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Bypass effect stack');

    useEditorStore.getState().undo();

    expect(activeLayer().effects.map((effect) => effect.enabled)).toEqual([true, true]);
  });

  it('enables a mixed stack without adding history for an already enabled stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('levels');
    const firstEffect = activeLayer().effects[0];

    if (!firstEffect) {
      throw new Error('Expected a first effect');
    }

    useEditorStore.getState().toggleEffect(layerId, firstEffect.id);
    useEditorStore.getState().setEffectStackEnabled(layerId, true);

    expect(activeLayer().effects.map((effect) => effect.enabled)).toEqual([true, true]);
    const enabledUndoStack = useEditorStore.getState().history.undoStack;
    expect(enabledUndoStack[enabledUndoStack.length - 1]?.label).toBe('Enable effect stack');

    const historyLength = enabledUndoStack.length;
    useEditorStore.getState().setEffectStackEnabled(layerId, true);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });
});

describe('editorStore effect solo target', () => {
  it('stores only view ownership and keeps it while the selected effect is tuned', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('film-grain');
    const before = useEditorStore.getState();
    const layerId = before.document?.activeLayerId;
    const node = activeLayer().effects.find((effect) => effect.type === 'film-grain');

    if (!before.document || !layerId || !node) {
      throw new Error('Expected an active film-grain effect');
    }

    const target = { documentId: before.document.id, layerId, nodeId: node.id };
    const historyLength = before.history.undoStack.length;
    const dirty = before.dirty;
    useEditorStore.getState().setEffectSoloTarget(target);

    expect(useEditorStore.getState().effectSoloTarget).toEqual(target);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
    expect(useEditorStore.getState().dirty).toBe(dirty);

    useEditorStore.getState().setActiveLayer(layerId);
    expect(useEditorStore.getState().effectSoloTarget).toEqual(target);

    useEditorStore.getState().setEffectParam(layerId, node.id, 'intensity', 0.2);

    expect(useEditorStore.getState().effectSoloTarget).toEqual(target);
  });

  it('clears on effect selection, active-layer, workspace, and document replacement boundaries', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('film-grain');
    const document = useEditorStore.getState().document;
    const layer = activeLayer();
    const first = layer.effects[0];
    const second = layer.effects[1];

    if (!document || !first || !second) {
      throw new Error('Expected a two-effect stack');
    }

    const target = { documentId: document.id, layerId: layer.id, nodeId: second.id };
    useEditorStore.getState().setEffectSoloTarget(target);
    useEditorStore.getState().selectEffect(first.id);
    expect(useEditorStore.getState().effectSoloTarget).toBeNull();

    useEditorStore.getState().selectEffect(second.id);
    useEditorStore.getState().setEffectSoloTarget(target);
    useEditorStore.getState().addLayer();
    expect(useEditorStore.getState().effectSoloTarget).toBeNull();

    useEditorStore.getState().setActiveLayer(layer.id);
    expect(useEditorStore.getState().selectedEffectId).toBeNull();
    useEditorStore.getState().selectEffect(second.id);
    useEditorStore.getState().setEffectSoloTarget(target);
    useEditorStore.getState().resetWorkspace();
    expect(useEditorStore.getState().effectSoloTarget).toBeNull();

    useEditorStore.getState().setEffectSoloTarget(target);
    useEditorStore.getState().setDocument(createBlankDocument(20, 20));
    expect(useEditorStore.getState().effectSoloTarget).toBeNull();
  });
});

describe('editorStore.duplicateLayerStyle', () => {
  it('inserts a deep-cloned layer style copy after the source', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('drop-shadow');
    const sourceId = activeLayer().styles[0]?.id;

    if (!sourceId) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().setLayerStyleParam(sourceId, 'size', 18);
    useEditorStore.getState().toggleLayerStyle(sourceId);
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a tuned source style');
    }

    useEditorStore.getState().duplicateLayerStyle(source.id);

    const styles = activeLayer().styles;
    expect(styles).toHaveLength(2);
    expect(styles[0]).toBe(source);
    expect(styles[1]?.id).not.toBe(source.id);
    expect(styles[1]?.type).toBe(source.type);
    expect(styles[1]?.enabled).toBe(false);
    expect(styles[1]?.params).toEqual(source.params);
    expect(styles[1]?.params).not.toBe(source.params);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Duplicate Drop Shadow');
  });

  it('undoes a duplicated layer style', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('stroke');
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().duplicateLayerStyle(source.id);
    useEditorStore.getState().undo();

    expect(activeLayer().styles.map((style) => style.id)).toEqual([source.id]);
  });
});

describe('editorStore.setLayerStylesEnabled', () => {
  it('bypasses every layer style as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');

    useEditorStore.getState().setLayerStylesEnabled(layerId, false);

    expect(activeLayer().styles.map((style) => style.enabled)).toEqual([false, false]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Bypass layer effects');

    useEditorStore.getState().undo();

    expect(activeLayer().styles.map((style) => style.enabled)).toEqual([true, true]);
  });

  it('enables a mixed layer style stack without adding history for an already enabled stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');
    const firstStyle = activeLayer().styles[0];

    if (!firstStyle) {
      throw new Error('Expected a first style');
    }

    useEditorStore.getState().toggleLayerStyle(firstStyle.id);
    useEditorStore.getState().setLayerStylesEnabled(layerId, true);

    expect(activeLayer().styles.map((style) => style.enabled)).toEqual([true, true]);
    const enabledUndoStack = useEditorStore.getState().history.undoStack;
    expect(enabledUndoStack[enabledUndoStack.length - 1]?.label).toBe('Enable layer effects');

    const historyLength = enabledUndoStack.length;
    useEditorStore.getState().setLayerStylesEnabled(layerId, true);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });
});

describe('editorStore.reorderLayerStyle', () => {
  it('reorders layer styles as one undoable command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    useEditorStore.getState().addLayerStyle('stroke');
    useEditorStore.getState().addLayerStyle('outer-glow');
    const [shadow, stroke, glow] = activeLayer().styles;

    if (!shadow || !stroke || !glow) {
      throw new Error('Expected three styles');
    }

    useEditorStore.getState().reorderLayerStyle(layerId, shadow.id, glow.id);

    expect(activeLayer().styles.map((style) => style.id)).toEqual([stroke.id, glow.id, shadow.id]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Reorder layer effect');

    useEditorStore.getState().undo();

    expect(activeLayer().styles.map((style) => style.id)).toEqual([shadow.id, stroke.id, glow.id]);
  });

  it('does not add history when dropping a layer style on itself', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = useEditorStore.getState().document?.activeLayerId;

    if (!layerId) {
      throw new Error('Expected an active layer id');
    }

    useEditorStore.getState().addLayerStyle('drop-shadow');
    const style = activeLayer().styles[0];

    if (!style) {
      throw new Error('Expected a style');
    }

    const historyLength = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().reorderLayerStyle(layerId, style.id, style.id);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });
});

describe('editorStore.customLayerStylePresets', () => {
  it('saves the active layer style stack as a custom preset', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('drop-shadow');
    const sourceId = activeLayer().styles[0]?.id;

    if (!sourceId) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().setLayerStyleParam(sourceId, 'size', 18);
    useEditorStore.getState().toggleLayerStyle(sourceId);
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a tuned source style');
    }

    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Poster Badge');

    const preset = useEditorStore.getState().customLayerStylePresets[0];
    expect(preset?.label).toBe('Poster Badge');
    expect(preset?.styles).toHaveLength(1);
    expect(preset?.styles[0]?.type).toBe('drop-shadow');
    expect(preset?.styles[0]?.enabled).toBe(false);
    expect(preset?.styles[0]?.params).toEqual(source.params);
    expect(preset?.styles[0]?.params).not.toBe(source.params);
  });

  it('suffixes duplicate custom layer style preset names and deletes by id', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('stroke');

    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Badge');
    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Badge');

    expect(useEditorStore.getState().customLayerStylePresets.map((preset) => preset.label)).toEqual(['Badge', 'Badge 2']);
    const presetId = useEditorStore.getState().customLayerStylePresets[0]?.id;

    if (!presetId) {
      throw new Error('Expected a custom layer style preset id');
    }

    useEditorStore.getState().deleteCustomLayerStylePreset(presetId);

    expect(useEditorStore.getState().customLayerStylePresets.map((preset) => preset.label)).toEqual(['Badge 2']);
  });

  it('applies custom layer style presets as fresh undoable styles', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addLayerStyle('outer-glow');
    const source = activeLayer().styles[0];

    if (!source) {
      throw new Error('Expected a source style');
    }

    useEditorStore.getState().toggleLayerStyle(source.id);
    useEditorStore.getState().saveCurrentLayerStylesAsPreset('Glow Draft');
    const preset = useEditorStore.getState().customLayerStylePresets[0];

    if (!preset) {
      throw new Error('Expected a custom layer style preset');
    }

    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().applyLayerStylePreset(preset.id);

    const applied = activeLayer().styles[0];
    expect(applied?.id).not.toBe(source.id);
    expect(applied?.type).toBe('outer-glow');
    expect(applied?.enabled).toBe(false);
    expect(applied?.params).toEqual(source.params);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Apply Glow Draft');

    useEditorStore.getState().undo();

    expect(activeLayer().styles).toEqual([]);
  });
});

describe('editorStore colors', () => {
  it('swaps foreground and background colors', () => {
    useEditorStore.getState().setForegroundColor('#112233');
    useEditorStore.getState().setBackgroundColor('#445566');

    useEditorStore.getState().swapColors();

    expect(useEditorStore.getState().foregroundColor).toBe('#445566');
    expect(useEditorStore.getState().backgroundColor).toBe('#112233');
    useEditorStore.getState().resetColors();
  });

  it('resets foreground and background colors to the editor defaults', () => {
    useEditorStore.getState().setForegroundColor('#112233');
    useEditorStore.getState().setBackgroundColor('#445566');

    useEditorStore.getState().resetColors();

    expect(useEditorStore.getState().foregroundColor).toBe('#f2f2f4');
    expect(useEditorStore.getState().backgroundColor).toBe('#17171a');
  });

  it('tracks normalized recent foreground and background colors', () => {
    useEditorStore.getState().setForegroundColor('#ABC');
    useEditorStore.getState().setBackgroundColor('123456');
    useEditorStore.getState().setForegroundColor('#aabbcc');

    expect(useEditorStore.getState().recentColors).toEqual(['#aabbcc', '#123456']);
    expect(useEditorStore.getState().foregroundColor).toBe('#aabbcc');
    expect(useEditorStore.getState().backgroundColor).toBe('#123456');
  });

  it('caps recent colors at the newest twelve entries', () => {
    for (let index = 0; index < 14; index += 1) {
      useEditorStore.getState().setForegroundColor('#0000' + index.toString(16).padStart(2, '0'));
    }

    expect(useEditorStore.getState().recentColors).toHaveLength(12);
    expect(useEditorStore.getState().recentColors[0]).toBe('#00000d');
    expect(useEditorStore.getState().recentColors[11]).toBe('#000002');
  });

  it('clears recent colors without changing active colors', () => {
    useEditorStore.getState().setForegroundColor('#ABC');
    useEditorStore.getState().setBackgroundColor('#123456');

    useEditorStore.getState().clearRecentColors();

    expect(useEditorStore.getState().recentColors).toEqual([]);
    expect(useEditorStore.getState().foregroundColor).toBe('#aabbcc');
    expect(useEditorStore.getState().backgroundColor).toBe('#123456');
  });

  it('ignores invalid color updates', () => {
    useEditorStore.getState().setForegroundColor('#112233');
    useEditorStore.getState().setForegroundColor('not-a-color');

    expect(useEditorStore.getState().foregroundColor).toBe('#112233');
    expect(useEditorStore.getState().recentColors).toEqual(['#112233']);
  });

  it('saves normalized active colors as a bounded reusable palette', () => {
    for (let index = 0; index < 26; index += 1) {
      useEditorStore.getState().addSavedColor('#0000' + index.toString(16).padStart(2, '0'));
    }

    useEditorStore.getState().addSavedColor('#00000a');
    useEditorStore.getState().addSavedColor('not-a-color');

    expect(useEditorStore.getState().savedColors).toHaveLength(24);
    expect(useEditorStore.getState().savedColors[0]).toBe('#00000a');
    expect(useEditorStore.getState().savedColors[23]).toBe('#000002');
  });

  it('imports multiple saved palette colors in source order', () => {
    useEditorStore.setState({ savedColors: ['#112233', '#445566'] });

    useEditorStore.getState().addSavedColors(['#ABC', '#445566', '#abc', 'not-a-color']);

    expect(useEditorStore.getState().savedColors).toEqual(['#aabbcc', '#445566', '#112233']);
  });

  it('deletes saved palette colors by normalized hex value', () => {
    useEditorStore.getState().addSavedColor('#112233');
    useEditorStore.getState().addSavedColor('#ABC');

    useEditorStore.getState().deleteSavedColor('#aabbcc');
    useEditorStore.getState().deleteSavedColor('not-a-color');

    expect(useEditorStore.getState().savedColors).toEqual(['#112233']);
  });

  it('clears every saved palette color', () => {
    useEditorStore.setState({ savedColors: ['#112233', '#aabbcc'] });

    useEditorStore.getState().clearSavedColors();

    expect(useEditorStore.getState().savedColors).toEqual([]);
  });

  it('sorts saved palette colors by hue', () => {
    useEditorStore.setState({ savedColors: ['#808080', '#0000ff', '#ffffff', '#ff0000', '#00ff00'] });

    useEditorStore.getState().sortSavedColorsByHue();

    expect(useEditorStore.getState().savedColors).toEqual(['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#808080']);
  });

  it('records normalized last color picker metadata', () => {
    useEditorStore.getState().recordPickedColor({
      hex: '#ABC',
      target: 'background',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
    });

    expect(useEditorStore.getState().lastPickedColor).toEqual({
      hex: '#aabbcc',
      target: 'background',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
    });

    useEditorStore.getState().recordPickedColor({
      hex: 'not-a-color',
      target: 'foreground',
      source: 'merged',
      sampleSize: 1,
      x: 1,
      y: 2,
    });

    expect(useEditorStore.getState().lastPickedColor).toEqual({
      hex: '#aabbcc',
      target: 'background',
      source: 'layer',
      sampleSize: 3,
      x: 12,
      y: 34,
    });
  });
});

describe('editorStore tool options', () => {
  it('updates wand and bucket edge antialiasing independently', () => {
    useEditorStore.getState().updateToolOptions({ wandAntialias: false, bucketAntialias: true });

    expect(useEditorStore.getState().toolOptions.wandAntialias).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketAntialias).toBe(true);

    useEditorStore.getState().updateToolOptions({ bucketAntialias: false });

    expect(useEditorStore.getState().toolOptions.wandAntialias).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketAntialias).toBe(false);
  });

  it('keeps wand and bucket diagonal connectivity off by default and independently editable', () => {
    expect(useEditorStore.getState().toolOptions.wandDiagonal).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketDiagonal).toBe(false);

    useEditorStore.getState().updateToolOptions({ wandDiagonal: true });

    expect(useEditorStore.getState().toolOptions.wandDiagonal).toBe(true);
    expect(useEditorStore.getState().toolOptions.bucketDiagonal).toBe(false);

    useEditorStore.getState().updateToolOptions({ bucketDiagonal: true, wandDiagonal: false });

    expect(useEditorStore.getState().toolOptions.wandDiagonal).toBe(false);
    expect(useEditorStore.getState().toolOptions.bucketDiagonal).toBe(true);
  });

  it('keeps fill opacity separate from brush opacity', () => {
    expect(useEditorStore.getState().toolOptions.fillOpacity).toBe(100);

    useEditorStore.getState().updateToolOptions({ brushOpacity: 42, fillOpacity: 65 });

    expect(useEditorStore.getState().toolOptions.brushOpacity).toBe(42);
    expect(useEditorStore.getState().toolOptions.fillOpacity).toBe(65);
  });

  it('keeps clone source alignment fixed by default and editable', () => {
    expect(useEditorStore.getState().toolOptions.cloneAligned).toBe(false);

    useEditorStore.getState().updateToolOptions({ cloneAligned: true });

    expect(useEditorStore.getState().toolOptions.cloneAligned).toBe(true);
  });

  it('keeps clone sampling on the active layer by default and editable', () => {
    expect(useEditorStore.getState().toolOptions.cloneSampleMerged).toBe(false);

    useEditorStore.getState().updateToolOptions({ cloneSampleMerged: true });

    expect(useEditorStore.getState().toolOptions.cloneSampleMerged).toBe(true);
  });

  it('keeps color picker source merged by default and independently editable', () => {
    expect(useEditorStore.getState().toolOptions.pickerSampleMerged).toBe(true);
    expect(useEditorStore.getState().toolOptions.pickerSampleSize).toBe(1);
    expect(useEditorStore.getState().toolOptions.pickerTarget).toBe('foreground');

    useEditorStore.getState().updateToolOptions({ pickerSampleMerged: false, pickerSampleSize: 5, pickerTarget: 'background' });

    expect(useEditorStore.getState().toolOptions.pickerSampleMerged).toBe(false);
    expect(useEditorStore.getState().toolOptions.pickerSampleSize).toBe(5);
    expect(useEditorStore.getState().toolOptions.pickerTarget).toBe('background');
  });
});

describe('editorStore.resetWorkspace', () => {
  it('restores the default visible workspace chrome', () => {
    useEditorStore.getState().setExperienceMode('pro');
    useEditorStore.getState().resetWorkspace();
    useEditorStore.getState().setPanelWidth(360);
    useEditorStore.getState().togglePanel('layers');
    useEditorStore.getState().togglePanel('properties');
    useEditorStore.getState().togglePanel('history');
    useEditorStore.getState().togglePanel('color');
    useEditorStore.getState().toggleRulers();
    useEditorStore.getState().toggleGuides();
    useEditorStore.getState().toggleGuideSnapping();
    useEditorStore.getState().togglePixelGrid();
    useEditorStore.getState().togglePanels();
    useEditorStore.getState().togglePerfHud();

    useEditorStore.getState().resetWorkspace();

    expect(useEditorStore.getState().collapsedPanels).toEqual({
      layers: false,
      properties: false,
      history: false,
      color: false,
      scopes: true,
      navigator: true,
    });
    expect(useEditorStore.getState().showRulers).toBe(true);
    expect(useEditorStore.getState().showGuides).toBe(true);
    expect(useEditorStore.getState().snapToGuides).toBe(true);
    expect(useEditorStore.getState().showPixelGrid).toBe(false);
    expect(useEditorStore.getState().showPanels).toBe(true);
    expect(useEditorStore.getState().showPerfHud).toBe(false);
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_DEFAULT_WIDTH);
  });
});

describe('editorStore effects comparison view state', () => {
  it('guards unavailable comparison, clamps the split, and leaves canonical editing state untouched', () => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.getState().setCompareEffectsEnabled(true);
    useEditorStore.getState().toggleCompareEffects();
    useEditorStore.getState().setCompareEffectsPeek(true);
    useEditorStore.getState().setCompareEffectsSplit(0.2);

    expect(useEditorStore.getState()).toMatchObject({
      compareEffectsEnabled: false,
      compareEffectsPeek: false,
      compareEffectsSplit: 0.5,
    });

    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().toggleCompareEffects();
    expect(useEditorStore.getState().compareEffectsEnabled).toBe(false);

    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().markDocumentSaved('comparison.gimpshop');
    const before = useEditorStore.getState();

    before.setCompareEffectsEnabled(true);
    useEditorStore.getState().setCompareEffectsSplit(2);
    useEditorStore.getState().setCompareEffectsPeek(true);

    const compared = useEditorStore.getState();
    expect(compared.compareEffectsEnabled).toBe(true);
    expect(compared.compareEffectsSplit).toBe(1);
    expect(compared.compareEffectsPeek).toBe(true);
    expect(compared.document).toBe(before.document);
    expect(compared.history).toBe(before.history);
    expect(compared.dirty).toBe(before.dirty);
    expect(compared.savedProjectName).toBe(before.savedProjectName);

    compared.toggleCompareEffects();
    useEditorStore.getState().setCompareEffectsPeek(false);
    expect(useEditorStore.getState().compareEffectsEnabled).toBe(false);
    expect(useEditorStore.getState().compareEffectsPeek).toBe(false);
  });

  it('auto-exits comparison when a document mutation removes the last comparable effect', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const layer = activeLayer();
    const effect = layer.effects[0];

    if (!effect) {
      throw new Error('Expected an effect node');
    }

    useEditorStore.getState().setCompareEffectsEnabled(true);
    useEditorStore.getState().setCompareEffectsPeek(true);
    useEditorStore.getState().toggleEffect(layer.id, effect.id);

    expect(useEditorStore.getState().compareEffectsEnabled).toBe(false);
    expect(useEditorStore.getState().compareEffectsPeek).toBe(false);
  });

  it('resets comparison view state for workspace, replacement, and new-document boundaries', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().setCompareEffectsEnabled(true);
    useEditorStore.getState().setCompareEffectsSplit(0.25);
    useEditorStore.getState().setCompareEffectsPeek(true);
    const beforeReset = useEditorStore.getState();

    beforeReset.resetWorkspace();
    const workspaceReset = useEditorStore.getState();
    expect(workspaceReset).toMatchObject({
      compareEffectsEnabled: false,
      compareEffectsPeek: false,
      compareEffectsSplit: 0.5,
    });
    expect(workspaceReset.document).toBe(beforeReset.document);
    expect(workspaceReset.history).toBe(beforeReset.history);
    expect(workspaceReset.dirty).toBe(beforeReset.dirty);

    workspaceReset.setCompareEffectsEnabled(true);
    useEditorStore.getState().setCompareEffectsSplit(0.75);
    const document = useEditorStore.getState().document;
    useEditorStore.getState().setDocument(document);
    expect(useEditorStore.getState()).toMatchObject({
      compareEffectsEnabled: false,
      compareEffectsPeek: false,
      compareEffectsSplit: 0.5,
    });

    useEditorStore.getState().setCompareEffectsEnabled(true);
    useEditorStore.getState().setCompareEffectsSplit(0.2);
    useEditorStore.getState().newDocument(80, 40, 'transparent');
    expect(useEditorStore.getState()).toMatchObject({
      compareEffectsEnabled: false,
      compareEffectsPeek: false,
      compareEffectsSplit: 0.5,
    });
  });
});

describe('editorStore experience mode', () => {
  it('switches disclosure without changing editing state', () => {
    useEditorStore.getState().newDocument(120, 80, 'transparent');
    useEditorStore.getState().setActiveTool('liquify');
    useEditorStore.getState().setViewport({ panX: 12, panY: -8, zoom: 1.5 });
    useEditorStore.getState().setExperienceMode('essentials');
    const before = useEditorStore.getState();

    before.setExperienceMode('pro');
    const after = useEditorStore.getState();

    expect(after.experienceMode).toBe('pro');
    expect(localStorage.getItem('gimpshop:experienceMode')).toBe('pro');
    expect(after.document).toBe(before.document);
    expect(after.history).toBe(before.history);
    expect(after.dirty).toBe(before.dirty);
    expect(after.activeTool).toBe('liquify');
    expect(after.viewport).toBe(before.viewport);
    expect(after.foregroundColor).toBe(before.foregroundColor);
    expect(after.backgroundColor).toBe(before.backgroundColor);
  });

  it('toggles modes and keeps Reset Workspace mode-neutral', () => {
    useEditorStore.getState().setExperienceMode('essentials');
    useEditorStore.getState().setActiveEssentialPanel('color');
    useEditorStore.getState().toggleExperienceMode();
    expect(useEditorStore.getState().experienceMode).toBe('pro');

    useEditorStore.getState().resetWorkspace();
    expect(useEditorStore.getState().experienceMode).toBe('pro');
    expect(useEditorStore.getState().activeEssentialPanel).toBe('color');

    useEditorStore.getState().toggleExperienceMode();
    expect(useEditorStore.getState().experienceMode).toBe('essentials');
    expect(useEditorStore.getState().activeEssentialPanel).toBe('color');
  });
});

describe('editorStore.setPanelWidth', () => {
  it('clamps the panel dock width to the supported range', () => {
    useEditorStore.getState().setPanelWidth(320);
    expect(useEditorStore.getState().panelWidth).toBe(320);

    useEditorStore.getState().setPanelWidth(100);
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_MIN_WIDTH);

    useEditorStore.getState().setPanelWidth(900);
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_MAX_WIDTH);
  });
});

describe('editorStore.setAllPanelsCollapsed', () => {
  it('collapses and expands every dock panel together', () => {
    useEditorStore.getState().setExperienceMode('pro');
    useEditorStore.getState().resetWorkspace();

    useEditorStore.getState().setAllPanelsCollapsed(true);

    expect(useEditorStore.getState().collapsedPanels).toEqual({
      layers: true,
      properties: true,
      history: true,
      color: true,
      scopes: true,
      navigator: true,
    });

    useEditorStore.getState().setAllPanelsCollapsed(false);

    expect(useEditorStore.getState().collapsedPanels).toEqual({
      layers: false,
      properties: false,
      history: false,
      color: false,
      scopes: false,
      navigator: false,
    });
  });

  it('leaves the preserved Pro accordion snapshot untouched in Essentials', () => {
    useEditorStore.setState({
      activeEssentialPanel: 'color',
      collapsedPanels: {
        layers: false,
        properties: true,
        history: false,
        color: true,
        scopes: false,
        navigator: true,
      },
    });
    useEditorStore.getState().setExperienceMode('essentials');
    const proAccordionSnapshot = useEditorStore.getState().collapsedPanels;

    useEditorStore.getState().setAllPanelsCollapsed(true);

    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);
    expect(useEditorStore.getState().activeEssentialPanel).toBe('color');

    useEditorStore.getState().resetWorkspace();
    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);
    expect(useEditorStore.getState().activeEssentialPanel).toBe('layers');
  });
});

describe('editorStore.focusPanel', () => {
  it('expands the requested panel and collapses the rest', () => {
    useEditorStore.getState().setExperienceMode('pro');
    useEditorStore.getState().setAllPanelsCollapsed(false);

    useEditorStore.getState().focusPanel('navigator');

    expect(useEditorStore.getState().collapsedPanels).toEqual({
      layers: true,
      properties: true,
      history: true,
      color: true,
      scopes: true,
      navigator: false,
    });
  });

  it('selects an Essentials tab without mutating the Pro accordion snapshot', () => {
    useEditorStore.setState({
      activeEssentialPanel: 'layers',
      collapsedPanels: {
        layers: false,
        properties: true,
        history: false,
        color: true,
        scopes: false,
        navigator: true,
      },
    });
    useEditorStore.getState().setExperienceMode('essentials');
    const proAccordionSnapshot = useEditorStore.getState().collapsedPanels;

    useEditorStore.getState().focusPanel('history');

    expect(useEditorStore.getState().activeEssentialPanel).toBe('history');
    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);
    expect(JSON.parse(localStorage.getItem('gimpshop:panelDockLayout') ?? '{}')).toMatchObject({
      activeEssentialPanel: 'history',
      collapsedPanels: proAccordionSnapshot,
    });

    useEditorStore.getState().focusPanel('scopes');
    useEditorStore.getState().togglePanel('navigator');
    expect(useEditorStore.getState().activeEssentialPanel).toBe('history');
    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);
  });

  it('uses core panel toggle commands as Focus Dock selection in Essentials', () => {
    useEditorStore.setState({ activeEssentialPanel: 'layers' });
    useEditorStore.getState().setExperienceMode('essentials');
    const proAccordionSnapshot = useEditorStore.getState().collapsedPanels;

    useEditorStore.getState().togglePanel('properties');

    expect(useEditorStore.getState().activeEssentialPanel).toBe('properties');
    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);

    const selectedState = useEditorStore.getState();
    selectedState.togglePanel('properties');
    expect(useEditorStore.getState().activeEssentialPanel).toBe('properties');
    expect(useEditorStore.getState().collapsedPanels).toBe(proAccordionSnapshot);
  });
});

describe('editorStore.togglePerfHud', () => {
  it('defaults to hidden and flips on toggle', () => {
    useEditorStore.setState({ showPerfHud: false });
    expect(useEditorStore.getState().showPerfHud).toBe(false);
    useEditorStore.getState().togglePerfHud();
    expect(useEditorStore.getState().showPerfHud).toBe(true);
    useEditorStore.getState().togglePerfHud();
    expect(useEditorStore.getState().showPerfHud).toBe(false);
  });
});

describe('editorStore.addGroup', () => {
  it('uses the requested group name', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addGroup({ name: 'Retouch Group' });

    const document = useEditorStore.getState().document;
    const group = document?.layers.find((layer) => layer.type === 'group');
    expect(group?.name).toBe('Retouch Group');
  });
});

describe('editorStore layer properties', () => {
  it('renames the active layer through setLayerName', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerName(layerId, 'Retouch Base');

    expect(activeLayer().name).toBe('Retouch Base');
  });

  it('ignores blank and unchanged layer names without adding history commands', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().setLayerName(layerId, '   ');
    useEditorStore.getState().setLayerName(layerId, activeLayer().name);

    expect(activeLayer().name).toBe('Background');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });

  it('updates active layer visibility and lock state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerVisibility(layerId, false);
    useEditorStore.getState().setLayerLocked(layerId, true);

    expect(activeLayer().visible).toBe(false);
    expect(activeLayer().locked).toBe(true);
  });

  it('sets a layer color label through undoable state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerColorLabel(layerId, 'orange');

    expect(activeLayer().colorLabel).toBe('orange');
    useEditorStore.getState().undo();
    expect(activeLayer().colorLabel).toBe('none');
  });

  it('commits one blend-mode command and restores it through undo and redo', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    const revisionBefore = useEditorStore.getState().document?.revision;

    useEditorStore.getState().setLayerBlendMode(layerId, 'screen');

    expect(activeLayer().blendMode).toBe('screen');
    expect(useEditorStore.getState().document?.revision).toBe((revisionBefore ?? 0) + 1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Change blend mode');
    expect(useEditorStore.getState().dirty).toBe(true);

    useEditorStore.getState().undo();
    expect(activeLayer().blendMode).toBe('normal');
    useEditorStore.getState().redo();
    expect(activeLayer().blendMode).toBe('screen');
  });

  it('does not dirty or revise the document for same-mode and invalid blend requests', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const rasterId = activeLayer().id;
    const canonicalDocument = useEditorStore.getState().document;
    const dirtyBefore = useEditorStore.getState().dirty;

    useEditorStore.getState().setLayerBlendMode(rasterId, 'normal');
    useEditorStore.getState().setLayerBlendMode(rasterId, 'pass-through');

    expect(useEditorStore.getState().document).toBe(canonicalDocument);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().dirty).toBe(dirtyBefore);

    const adjustment = createAdjustmentLayer({
      id: 'grade',
      name: 'Grade',
      width: 100,
      height: 50,
      effects: [],
    });
    const adjustmentDocument = createDocument({
      id: 'adjustment-document',
      name: 'Adjustment document',
      width: 100,
      height: 50,
      layers: [adjustment],
      activeLayerId: adjustment.id,
    });
    useEditorStore.getState().setDocument(adjustmentDocument);
    useEditorStore.getState().setLayerBlendMode(adjustment.id, 'multiply');

    expect(useEditorStore.getState().document).toBe(adjustmentDocument);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('allows groups to switch between isolated Normal and Pass-through', () => {
    const group = createGroupLayer({
      id: 'group',
      name: 'Group',
      width: 100,
      height: 50,
      blendMode: 'normal',
    });
    useEditorStore.getState().setDocument(createDocument({
      id: 'group-document',
      name: 'Group document',
      width: 100,
      height: 50,
      layers: [group],
      activeLayerId: group.id,
    }));

    useEditorStore.getState().setLayerBlendMode(group.id, 'pass-through');

    expect(activeLayer().blendMode).toBe('pass-through');
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Change blend mode');
  });

  it('sets the active raster layer offset through undoable state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerOffset(layerId, { x: 12.4, y: -6.6 });

    expect(activeLayerOffset()).toEqual({ x: 12, y: -7 });
    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
  });

  it('does not move locked raster layers through setLayerOffset', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    useEditorStore.getState().setLayerLocked(layerId, true);

    useEditorStore.getState().setLayerOffset(layerId, { x: 24, y: 18 });

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
  });

  it('ignores non-finite layer offsets without recording history', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerOffset(layerId, { x: Number.NaN, y: 18 });
    useEditorStore.getState().setLayerOffset(layerId, { x: 24, y: Number.POSITIVE_INFINITY });

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('aligns the active raster layer to the canvas through undoable state', () => {
    const layer = createRasterLayer({
      id: 'align-layer',
      name: 'Align me',
      width: 20,
      height: 10,
      offset: { x: 7, y: 8 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Align', width: 100, height: 50, layers: [layer] }));

    useEditorStore.getState().alignLayer(layer.id, 'right');

    expect(activeLayerOffset()).toEqual({ x: 80, y: 8 });
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Align layer right');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 7, y: 8 });
  });

  it('aligns the active raster layer to the current selection', () => {
    const layer = createRasterLayer({
      id: 'align-selection-layer',
      name: 'Align selection',
      width: 2,
      height: 2,
      offset: { x: 0, y: 5 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Align selection', width: 10, height: 6, layers: [layer] }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(10, 6, rectMask(10, 6, 4, 1, 4, 4)), 'Seed selection');

    useEditorStore.getState().alignLayer(layer.id, 'horizontal-center', 'selection');

    expect(activeLayerOffset()).toEqual({ x: 5, y: 5 });
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Align layer to selection horizontal center');
  });

  it('snaps the active raster layer to canvas and selection anchors through undoable state', () => {
    const layer = createRasterLayer({
      id: 'anchor-layer',
      name: 'Anchor me',
      width: 20,
      height: 10,
      offset: { x: 7, y: 8 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Anchor', width: 100, height: 50, layers: [layer] }));

    useEditorStore.getState().snapLayerToAnchor(layer.id, 'top-right');

    expect(activeLayerOffset()).toEqual({ x: 80, y: 0 });
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Snap layer to canvas top right');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 7, y: 8 });

    const selectionLayer = createRasterLayer({
      id: 'anchor-selection-layer',
      name: 'Anchor selection',
      width: 20,
      height: 10,
      offset: { x: 0, y: 0 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Anchor selection', width: 100, height: 80, layers: [selectionLayer] }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(100, 80, rectMask(100, 80, 10, 5, 40, 30)), 'Seed selection');

    useEditorStore.getState().snapLayerToAnchor(selectionLayer.id, 'bottom-center', 'selection');

    expect(activeLayerOffset()).toEqual({ x: 20, y: 25 });
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Snap layer to selection bottom center');
  });

  it('does not snap locked, group, missing, selectionless, or already anchored layer targets', () => {
    const locked = createRasterLayer({ id: 'locked-anchor-layer', locked: true, name: 'Locked anchor', width: 20, height: 10 });
    const clean = createRasterLayer({ id: 'clean-anchor-layer', name: 'Clean anchor', width: 20, height: 10, offset: { x: 0, y: 0 } });
    const group = createGroupLayer({ id: 'anchor-group', name: 'Group', width: 100, height: 80 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No anchor', width: 100, height: 80, layers: [locked, clean, group], activeLayerId: locked.id }),
    );

    useEditorStore.getState().snapLayerToAnchor(locked.id, 'bottom-right');
    useEditorStore.getState().snapLayerToAnchor(group.id, 'bottom-right');
    useEditorStore.getState().snapLayerToAnchor('missing', 'bottom-right');
    useEditorStore.getState().snapLayerToAnchor(clean.id, 'top-left');
    useEditorStore.getState().snapLayerToAnchor(clean.id, 'center', 'selection');

    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('centers the active raster layer in the canvas through one undoable command', () => {
    const layer = createRasterLayer({
      id: 'center-layer',
      name: 'Center me',
      width: 20,
      height: 10,
      offset: { x: 7, y: 8 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Center', width: 100, height: 50, layers: [layer] }));

    useEditorStore.getState().centerLayer(layer.id);

    expect(activeLayerOffset()).toEqual({ x: 40, y: 20 });
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Center layer in canvas');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 7, y: 8 });
  });

  it('centers the active raster layer in the current selection', () => {
    const layer = createRasterLayer({
      id: 'center-selection-layer',
      name: 'Center selection',
      width: 2,
      height: 2,
      offset: { x: 0, y: 0 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Center selection', width: 10, height: 6, layers: [layer] }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(10, 6, rectMask(10, 6, 4, 1, 4, 4)), 'Seed selection');

    useEditorStore.getState().centerLayer(layer.id, 'selection');

    expect(activeLayerOffset()).toEqual({ x: 5, y: 2 });
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Center layer in selection');
  });

  it('resets the active raster layer transform through one undoable command', () => {
    const layer = createRasterLayer({
      id: 'reset-transform-layer',
      name: 'Reset me',
      width: 20,
      height: 10,
      offset: { x: 12, y: -7 },
      rotation: Math.PI / 6,
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Reset transform', width: 100, height: 50, layers: [layer], activeLayerId: layer.id }));

    useEditorStore.getState().resetLayerTransform(layer.id);

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(activeLayer().rotation).toBe(0);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Reset layer transform');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 12, y: -7 });
    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6);
  });

  it('does not align locked, group, missing, or selectionless targets', () => {
    const locked = createRasterLayer({
      id: 'locked-align-layer',
      locked: true,
      name: 'Locked',
      width: 20,
      height: 10,
      offset: { x: 7, y: 8 },
    });
    const group = createGroupLayer({ id: 'align-group', name: 'Group', width: 100, height: 50 });
    useEditorStore.getState().setDocument(createDocument({ name: 'No align', width: 100, height: 50, layers: [locked, group], activeLayerId: locked.id }));

    useEditorStore.getState().alignLayer(locked.id, 'left');
    useEditorStore.getState().alignLayer(group.id, 'left');
    useEditorStore.getState().alignLayer('missing', 'left');
    useEditorStore.getState().alignLayer(locked.id, 'left', 'selection');
    useEditorStore.getState().centerLayer(locked.id);
    useEditorStore.getState().centerLayer(group.id);
    useEditorStore.getState().centerLayer('missing');
    useEditorStore.getState().centerLayer(locked.id, 'selection');

    expect(activeLayerOffset()).toEqual({ x: 7, y: 8 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('does not reset locked, group, missing, or already reset layer transforms', () => {
    const locked = createRasterLayer({
      id: 'locked-reset-layer',
      locked: true,
      name: 'Locked reset',
      width: 20,
      height: 10,
      offset: { x: 7, y: 8 },
      rotation: Math.PI / 5,
    });
    const clean = createRasterLayer({
      id: 'clean-reset-layer',
      name: 'Clean reset',
      width: 20,
      height: 10,
      offset: { x: 0, y: 0 },
      rotation: 0,
    });
    const group = createGroupLayer({ id: 'reset-group', name: 'Group', width: 100, height: 50 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No reset', width: 100, height: 50, layers: [locked, clean, group], activeLayerId: locked.id }),
    );

    useEditorStore.getState().resetLayerTransform(locked.id);
    useEditorStore.getState().resetLayerTransform(group.id);
    useEditorStore.getState().resetLayerTransform('missing');
    useEditorStore.getState().resetLayerTransform(clean.id);

    expect(activeLayerOffset()).toEqual({ x: 7, y: 8 });
    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 5);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('flips the active raster layer resources through undoable commands', () => {
    const calls: Array<{ layerId: string; horizontal: boolean; vertical: boolean }> = [];
    const layer = createRasterLayer({
      id: 'flip-layer',
      name: 'Flip me',
      width: 20,
      height: 10,
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Flip layer', width: 100, height: 50, layers: [layer], activeLayerId: layer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      flipLayer: (layerId, horizontal, vertical) => calls.push({ layerId, horizontal, vertical }),
    }));

    useEditorStore.getState().flipLayer(layer.id, 'horizontal');

    expect(calls).toEqual([{ layerId: layer.id, horizontal: true, vertical: false }]);
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Flip Layer Horizontal');

    useEditorStore.getState().undo();
    useEditorStore.getState().redo();

    expect(calls).toEqual([
      { layerId: layer.id, horizontal: true, vertical: false },
      { layerId: layer.id, horizontal: true, vertical: false },
      { layerId: layer.id, horizontal: true, vertical: false },
    ]);

    useEditorStore.getState().flipLayer(undefined, 'vertical');

    expect(calls[calls.length - 1]).toEqual({ layerId: layer.id, horizontal: false, vertical: true });
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Flip Layer Vertical');
  });

  it('does not flip locked, group, missing, or bridge-less layer targets', () => {
    const calls: Array<{ layerId: string; horizontal: boolean; vertical: boolean }> = [];
    const locked = createRasterLayer({
      id: 'locked-flip-layer',
      locked: true,
      name: 'Locked flip',
      width: 20,
      height: 10,
    });
    const group = createGroupLayer({ id: 'flip-group', name: 'Group', width: 100, height: 50 });
    useEditorStore.getState().setDocument(createDocument({ name: 'No flip', width: 100, height: 50, layers: [locked, group], activeLayerId: locked.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      flipLayer: (layerId, horizontal, vertical) => calls.push({ layerId, horizontal, vertical }),
    }));

    useEditorStore.getState().flipLayer(locked.id, 'horizontal');
    useEditorStore.getState().flipLayer(group.id, 'vertical');
    useEditorStore.getState().flipLayer('missing', 'horizontal');
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().flipLayer(locked.id, 'vertical');

    expect(calls).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('fits the active raster layer to canvas and selection bounds through undoable resource commands', () => {
    const resamples: Array<{ layerId: string; kind: 'layer' | 'mask'; nextWidth: number; nextHeight: number }> = [];
    const replacements: Array<{ sourceId: string; targetId: string; kind: 'layer' | 'mask' }> = [];
    const copies: Array<{ sourceId: string; targetId: string; kind: 'layer' | 'mask' }> = [];
    const layer = createRasterLayer({
      id: 'fit-layer',
      hasMask: true,
      name: 'Fit me',
      width: 20,
      height: 10,
      offset: { x: 7, y: 3 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Fit layer', width: 100, height: 80, layers: [layer], activeLayerId: layer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: (sourceId, targetId) => copies.push({ sourceId, targetId, kind: 'layer' }),
      copyMask: (sourceId, targetId) => copies.push({ sourceId, targetId, kind: 'mask' }),
      replaceLayer: (sourceId, targetId) => replacements.push({ sourceId, targetId, kind: 'layer' }),
      replaceMask: (sourceId, targetId) => replacements.push({ sourceId, targetId, kind: 'mask' }),
      resampleDrawable: (layerId, kind, _sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight }),
    }));

    useEditorStore.getState().fitLayerToBounds(layer.id);

    expect(activeLayerOffset()).toEqual({ x: 0, y: 15 });
    expect(activeLayer().size).toEqual({ w: 100, h: 50 });
    expect(copies.map((entry) => entry.kind)).toEqual(['layer', 'mask']);
    expect(replacements.map((entry) => entry.kind)).toEqual(['layer', 'mask']);
    expect(resamples).toEqual([
      { layerId: layer.id, kind: 'layer', nextWidth: 100, nextHeight: 50 },
      { layerId: layer.id, kind: 'mask', nextWidth: 100, nextHeight: 50 },
    ]);
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Fit layer to canvas');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 7, y: 3 });
    expect(activeLayer().size).toEqual({ w: 20, h: 10 });

    useEditorStore.getState().redo();
    expect(activeLayerOffset()).toEqual({ x: 0, y: 15 });
    expect(activeLayer().size).toEqual({ w: 100, h: 50 });
    expect(resamples).toHaveLength(4);

    const selectionLayer = createRasterLayer({ id: 'fit-selection-layer', name: 'Fit selection', width: 20, height: 10, offset: { x: 0, y: 0 } });
    useEditorStore.getState().setDocument(createDocument({ name: 'Fit selection', width: 100, height: 80, layers: [selectionLayer], activeLayerId: selectionLayer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: (sourceId, targetId) => copies.push({ sourceId, targetId, kind: 'layer' }),
      replaceLayer: (sourceId, targetId) => replacements.push({ sourceId, targetId, kind: 'layer' }),
      resampleDrawable: (layerId, kind, _sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight }),
    }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(100, 80, rectMask(100, 80, 10, 5, 40, 40)), 'Seed selection');

    useEditorStore.getState().fitLayerToBounds(selectionLayer.id, 'selection');

    expect(activeLayerOffset()).toEqual({ x: 10, y: 15 });
    expect(activeLayer().size).toEqual({ w: 40, h: 20 });
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Fit layer to selection');
  });

  it('does not fit locked, group, text, missing, selectionless, bridge-less, or already fitted layer targets', () => {
    const calls: string[] = [];
    const locked = createRasterLayer({ id: 'locked-fit-layer', locked: true, name: 'Locked fit', width: 20, height: 10 });
    const textLayer = { ...createRasterLayer({ id: 'text-fit-layer', name: 'Text fit', width: 20, height: 10 }), text: createTextContent(20, 10) };
    const clean = createRasterLayer({ id: 'clean-fit-layer', name: 'Clean fit', width: 100, height: 50, offset: { x: 0, y: 15 } });
    const group = createGroupLayer({ id: 'fit-group', name: 'Group', width: 100, height: 80 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No fit', width: 100, height: 80, layers: [locked, textLayer, clean, group], activeLayerId: locked.id }),
    );

    useEditorStore.getState().fitLayerToBounds(clean.id);
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => calls.push('copyLayer'),
      resampleDrawable: () => calls.push('resampleDrawable'),
    }));
    useEditorStore.getState().fitLayerToBounds(locked.id);
    useEditorStore.getState().fitLayerToBounds(textLayer.id);
    useEditorStore.getState().fitLayerToBounds(group.id);
    useEditorStore.getState().fitLayerToBounds('missing');
    useEditorStore.getState().fitLayerToBounds(clean.id);
    useEditorStore.getState().fitLayerToBounds(clean.id, 'selection');

    expect(calls).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('fills the active raster layer to canvas and selection bounds with centered source crops', () => {
    const resamples: Array<{
      layerId: string;
      kind: 'layer' | 'mask';
      nextWidth: number;
      nextHeight: number;
      sourceRect: { x: number; y: number; w: number; h: number };
    }> = [];
    const layer = createRasterLayer({
      id: 'fill-layer',
      hasMask: true,
      name: 'Fill me',
      width: 20,
      height: 10,
      offset: { x: 7, y: 3 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Fill layer', width: 100, height: 80, layers: [layer], activeLayerId: layer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => {},
      copyMask: () => {},
      replaceLayer: () => {},
      replaceMask: () => {},
      resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight, sourceRect }),
    }));

    useEditorStore.getState().fillLayerToBounds(layer.id);

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(activeLayer().size).toEqual({ w: 100, h: 80 });
    expect(resamples).toHaveLength(2);
    expect(resamples[0]).toMatchObject({ layerId: layer.id, kind: 'layer', nextWidth: 100, nextHeight: 80 });
    expect(resamples[0]?.sourceRect.x).toBeCloseTo(3.75);
    expect(resamples[0]?.sourceRect.y).toBeCloseTo(0);
    expect(resamples[0]?.sourceRect.w).toBeCloseTo(12.5);
    expect(resamples[0]?.sourceRect.h).toBeCloseTo(10);
    expect(resamples[1]?.kind).toBe('mask');
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Fill layer to canvas');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: 7, y: 3 });
    expect(activeLayer().size).toEqual({ w: 20, h: 10 });

    useEditorStore.getState().redo();
    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(activeLayer().size).toEqual({ w: 100, h: 80 });
    expect(resamples).toHaveLength(4);

    const selectionLayer = createRasterLayer({ id: 'fill-selection-layer', name: 'Fill selection', width: 20, height: 10, offset: { x: 0, y: 0 } });
    useEditorStore.getState().setDocument(createDocument({ name: 'Fill selection', width: 100, height: 80, layers: [selectionLayer], activeLayerId: selectionLayer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => {},
      replaceLayer: () => {},
      resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight, sourceRect }),
    }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(100, 80, rectMask(100, 80, 10, 5, 40, 40)), 'Seed selection');

    useEditorStore.getState().fillLayerToBounds(selectionLayer.id, 'selection');

    expect(activeLayerOffset()).toEqual({ x: 10, y: 5 });
    expect(activeLayer().size).toEqual({ w: 40, h: 40 });
    expect(resamples[resamples.length - 1]?.sourceRect).toEqual({ x: 5, y: 0, w: 10, h: 10 });
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Fill layer to selection');
  });

  it('does not fill locked, group, text, missing, selectionless, bridge-less, or already filled layer targets', () => {
    const calls: string[] = [];
    const locked = createRasterLayer({ id: 'locked-fill-layer', locked: true, name: 'Locked fill', width: 20, height: 10 });
    const textLayer = { ...createRasterLayer({ id: 'text-fill-layer', name: 'Text fill', width: 20, height: 10 }), text: createTextContent(20, 10) };
    const clean = createRasterLayer({ id: 'clean-fill-layer', name: 'Clean fill', width: 100, height: 80, offset: { x: 0, y: 0 } });
    const group = createGroupLayer({ id: 'fill-group', name: 'Group', width: 100, height: 80 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No fill', width: 100, height: 80, layers: [locked, textLayer, clean, group], activeLayerId: locked.id }),
    );

    useEditorStore.getState().fillLayerToBounds(clean.id);
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => calls.push('copyLayer'),
      resampleDrawable: () => calls.push('resampleDrawable'),
    }));
    useEditorStore.getState().fillLayerToBounds(locked.id);
    useEditorStore.getState().fillLayerToBounds(textLayer.id);
    useEditorStore.getState().fillLayerToBounds(group.id);
    useEditorStore.getState().fillLayerToBounds('missing');
    useEditorStore.getState().fillLayerToBounds(clean.id);
    useEditorStore.getState().fillLayerToBounds(clean.id, 'selection');

    expect(calls).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('crops the active raster layer to canvas and selection bounds through undoable resource commands', () => {
    const resamples: Array<{
      layerId: string;
      kind: 'layer' | 'mask';
      nextWidth: number;
      nextHeight: number;
      sourceRect: { x: number; y: number; w: number; h: number };
    }> = [];
    const layer = createRasterLayer({
      id: 'crop-layer',
      hasMask: true,
      name: 'Crop me',
      width: 80,
      height: 60,
      offset: { x: -10, y: -5 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Crop layer', width: 100, height: 80, layers: [layer], activeLayerId: layer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => {},
      copyMask: () => {},
      replaceLayer: () => {},
      replaceMask: () => {},
      resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight, sourceRect }),
    }));

    useEditorStore.getState().cropLayerToBounds(layer.id);

    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(activeLayer().size).toEqual({ w: 70, h: 55 });
    expect(resamples).toHaveLength(2);
    expect(resamples[0]).toEqual({
      layerId: layer.id,
      kind: 'layer',
      nextWidth: 70,
      nextHeight: 55,
      sourceRect: { x: 10, y: 5, w: 70, h: 55 },
    });
    expect(resamples[1]?.kind).toBe('mask');
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Crop layer to canvas');

    useEditorStore.getState().undo();
    expect(activeLayerOffset()).toEqual({ x: -10, y: -5 });
    expect(activeLayer().size).toEqual({ w: 80, h: 60 });

    useEditorStore.getState().redo();
    expect(activeLayerOffset()).toEqual({ x: 0, y: 0 });
    expect(activeLayer().size).toEqual({ w: 70, h: 55 });
    expect(resamples).toHaveLength(4);

    const selectionLayer = createRasterLayer({ id: 'crop-selection-layer', name: 'Crop selection', width: 80, height: 60, offset: { x: 10, y: 10 } });
    useEditorStore.getState().setDocument(createDocument({ name: 'Crop selection', width: 100, height: 80, layers: [selectionLayer], activeLayerId: selectionLayer.id }));
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => {},
      replaceLayer: () => {},
      resampleDrawable: (layerId, kind, sourceRect, nextWidth, nextHeight) => resamples.push({ layerId, kind, nextWidth, nextHeight, sourceRect }),
    }));
    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(100, 80, rectMask(100, 80, 30, 20, 20, 30)), 'Seed selection');

    useEditorStore.getState().cropLayerToBounds(selectionLayer.id, 'selection');

    expect(activeLayerOffset()).toEqual({ x: 30, y: 20 });
    expect(activeLayer().size).toEqual({ w: 20, h: 30 });
    expect(resamples[resamples.length - 1]?.sourceRect).toEqual({ x: 20, y: 10, w: 20, h: 30 });
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Crop layer to selection');
  });

  it('does not crop locked, group, text, missing, selectionless, bridge-less, already cropped, or non-overlapping targets', () => {
    const calls: string[] = [];
    const locked = createRasterLayer({ id: 'locked-crop-layer', locked: true, name: 'Locked crop', width: 20, height: 10 });
    const textLayer = { ...createRasterLayer({ id: 'text-crop-layer', name: 'Text crop', width: 20, height: 10 }), text: createTextContent(20, 10) };
    const clean = createRasterLayer({ id: 'clean-crop-layer', name: 'Clean crop', width: 20, height: 10, offset: { x: 10, y: 10 } });
    const outside = createRasterLayer({ id: 'outside-crop-layer', name: 'Outside crop', width: 20, height: 10, offset: { x: 150, y: 120 } });
    const group = createGroupLayer({ id: 'crop-group', name: 'Group', width: 100, height: 80 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No crop', width: 100, height: 80, layers: [locked, textLayer, clean, outside, group], activeLayerId: locked.id }),
    );

    useEditorStore.getState().cropLayerToBounds(clean.id);
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      copyLayer: () => calls.push('copyLayer'),
      resampleDrawable: () => calls.push('resampleDrawable'),
    }));
    useEditorStore.getState().cropLayerToBounds(locked.id);
    useEditorStore.getState().cropLayerToBounds(textLayer.id);
    useEditorStore.getState().cropLayerToBounds(group.id);
    useEditorStore.getState().cropLayerToBounds('missing');
    useEditorStore.getState().cropLayerToBounds(clean.id);
    useEditorStore.getState().cropLayerToBounds(outside.id);
    useEditorStore.getState().cropLayerToBounds(clean.id, 'selection');

    expect(calls).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('rotates the active raster layer by degree deltas through undoable commands', () => {
    const layer = createRasterLayer({
      id: 'rotate-delta-layer',
      name: 'Rotate me',
      width: 20,
      height: 10,
      rotation: Math.PI / 6,
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Rotate delta', width: 100, height: 50, layers: [layer], activeLayerId: layer.id }));

    useEditorStore.getState().rotateLayerByDegrees(layer.id, 90);

    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6 + Math.PI / 2);
    let undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Rotate layer 90° CW');

    useEditorStore.getState().undo();
    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6);

    useEditorStore.getState().rotateLayerByDegrees(undefined, -90);

    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6 - Math.PI / 2);
    undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Rotate layer 90° CCW');
  });

  it('does not rotate locked, group, missing, or invalid degree-delta targets', () => {
    const locked = createRasterLayer({
      id: 'locked-rotate-delta-layer',
      locked: true,
      name: 'Locked rotate',
      width: 20,
      height: 10,
      rotation: Math.PI / 5,
    });
    const group = createGroupLayer({ id: 'rotate-delta-group', name: 'Group', width: 100, height: 50 });
    useEditorStore.getState().setDocument(
      createDocument({ name: 'No rotate delta', width: 100, height: 50, layers: [locked, group], activeLayerId: locked.id }),
    );

    useEditorStore.getState().rotateLayerByDegrees(locked.id, 90);
    useEditorStore.getState().rotateLayerByDegrees(group.id, -90);
    useEditorStore.getState().rotateLayerByDegrees('missing', 90);
    useEditorStore.getState().rotateLayerByDegrees(locked.id, 0);
    useEditorStore.getState().rotateLayerByDegrees(locked.id, Number.NaN);

    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 5);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('sets the active raster layer rotation through undoable state', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().setLayerRotation(layerId, Math.PI / 6);

    expect(activeLayer().rotation).toBeCloseTo(Math.PI / 6);
    useEditorStore.getState().undo();
    expect(activeLayer().rotation).toBe(0);
  });

  it('does not rotate locked raster layers through setLayerRotation', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    useEditorStore.getState().setLayerLocked(layerId, true);

    useEditorStore.getState().setLayerRotation(layerId, Math.PI / 4);

    expect(activeLayer().rotation).toBe(0);
  });

  it('requires an active selection before adding a selection mask', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().addLayerMask('selection');

    expect(activeLayer().hasMask).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);

    useEditorStore.getState().selectAll();
    useEditorStore.getState().addLayerMask('selection');

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: activeLayer().id });
  });

  it('selects a newly added mask target and restores the prior target on undo', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId });

    useEditorStore.getState().addLayerMask('white');

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId });

    useEditorStore.getState().undo();

    expect(activeLayer().hasMask).toBe(false);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId });

    useEditorStore.getState().redo();

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId });
  });

  it('does not replace an existing layer mask with a new mask command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addLayerMask('white');
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().addLayerMask('black');

    expect(activeLayer().hasMask).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
  });

  it('returns to the layer pixel target when the active mask is deleted', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;

    useEditorStore.getState().addLayerMask('white');
    useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId });
    useEditorStore.getState().deleteLayerMask(layerId);

    expect(activeLayer().hasMask).toBe(false);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'layer', layerId });
  });

  it('toggles layer masks only when a mask exists', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const layerId = activeLayer().id;
    const historyLength = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().toggleLayerMaskEnabled(layerId);

    expect(activeLayer().maskEnabled).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);

    useEditorStore.getState().addLayerMask('white');
    useEditorStore.getState().toggleLayerMaskEnabled(layerId);

    expect(activeLayer().maskEnabled).toBe(false);
    useEditorStore.getState().undo();
    expect(activeLayer().maskEnabled).toBe(true);
  });

  it('shows only the requested layer and keeps ancestors visible', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addGroup({ name: 'Retouch' });
    useEditorStore.getState().addLayer({ name: 'Dodge' });
    useEditorStore.getState().addLayer({ name: 'Burn' });

    useEditorStore.getState().isolateLayerVisibility(layerByName('Dodge').id);

    expect(layerByName('Background').visible).toBe(false);
    expect(layerByName('Retouch').visible).toBe(true);
    expect(layerByName('Dodge').visible).toBe(true);
    expect(layerByName('Burn').visible).toBe(false);
  });

  it('shows all layers after a visibility isolation', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addLayer({ name: 'Retouch' });
    useEditorStore.getState().addLayer({ name: 'Texture' });

    useEditorStore.getState().isolateLayerVisibility(layerByName('Retouch').id);
    useEditorStore.getState().showAllLayers();

    expect(layerByName('Background').visible).toBe(true);
    expect(layerByName('Retouch').visible).toBe(true);
    expect(layerByName('Texture').visible).toBe(true);
  });
});

describe('editorStore.duplicateActiveLayer', () => {
  it('uses the requested duplicate root layer name', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().duplicateActiveLayer({ name: 'Retouch Copy' });

    expect(activeLayer().name).toBe('Retouch Copy');
  });

  it('assigns readable sequential names to repeated duplicates', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().duplicateActiveLayer();
    useEditorStore.getState().duplicateActiveLayer();

    expect(layerNames()).toEqual(['Background', 'Background copy', 'Background copy 2']);
    expect(activeLayer().name).toBe('Background copy 2');
  });

  it('continues the copy series when duplicating the original again', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const originalLayerId = activeLayer().id;

    useEditorStore.getState().duplicateActiveLayer();
    useEditorStore.getState().setActiveLayer(originalLayerId);
    useEditorStore.getState().duplicateActiveLayer();

    expect(layerNames()).toEqual(['Background', 'Background copy 2', 'Background copy']);
    expect(activeLayer().name).toBe('Background copy 2');
  });
});

describe('editorStore.setAllGroupsCollapsed', () => {
  it('collapses and expands every group through undoable history', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const groupA = createGroupLayer({ collapsed: false, id: 'group-a', name: 'Group A', width: 10, height: 10 });
    const groupB = createGroupLayer({ collapsed: true, id: 'group-b', name: 'Group B', width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({ name: 'Groups', width: 10, height: 10, layers: [base, groupA, groupB] }));

    useEditorStore.getState().setAllGroupsCollapsed(true);

    expect(layerByName('Group A').collapsed).toBe(true);
    expect(layerByName('Group B').collapsed).toBe(true);
    const collapseUndoStack = useEditorStore.getState().history.undoStack;
    expect(collapseUndoStack[collapseUndoStack.length - 1]?.label).toBe('Collapse all groups');

    useEditorStore.getState().undo();
    expect(layerByName('Group A').collapsed).toBe(false);
    expect(layerByName('Group B').collapsed).toBe(true);

    useEditorStore.getState().setAllGroupsCollapsed(false);
    expect(layerByName('Group A').collapsed).toBe(false);
    expect(layerByName('Group B').collapsed).toBe(false);
    const expandUndoStack = useEditorStore.getState().history.undoStack;
    expect(expandUndoStack[expandUndoStack.length - 1]?.label).toBe('Expand all groups');
  });

  it('does not push history when every group already matches the requested state', () => {
    const group = createGroupLayer({ collapsed: true, id: 'group', name: 'Group', width: 10, height: 10 });
    useEditorStore.getState().setDocument(createDocument({ name: 'Groups', width: 10, height: 10, layers: [group] }));

    useEditorStore.getState().setAllGroupsCollapsed(true);

    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

describe('editorStore.moveActiveLayerToBoundary', () => {
  it('moves the active layer to the top of its sibling stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addLayer({ name: 'Middle' });
    useEditorStore.getState().addLayer({ name: 'Top' });
    useEditorStore.getState().setActiveLayer(layerByName('Middle').id);

    useEditorStore.getState().moveActiveLayerToBoundary(1);

    expect(layerNames()).toEqual(['Background', 'Top', 'Middle']);
    expect(activeLayer().name).toBe('Middle');
  });

  it('moves the active layer to the bottom of its sibling stack', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addLayer({ name: 'Middle' });
    useEditorStore.getState().addLayer({ name: 'Top' });
    useEditorStore.getState().setActiveLayer(layerByName('Middle').id);

    useEditorStore.getState().moveActiveLayerToBoundary(-1);

    expect(layerNames()).toEqual(['Middle', 'Background', 'Top']);
    expect(activeLayer().name).toBe('Middle');
  });

  it('keeps nested layers inside their parent group', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().setLayerName(activeLayer().id, 'Background');
    useEditorStore.getState().addGroup({ name: 'Retouch' });
    useEditorStore.getState().addLayer({ name: 'Dodge' });
    useEditorStore.getState().addLayer({ name: 'Burn' });
    useEditorStore.getState().setActiveLayer(layerByName('Dodge').id);

    useEditorStore.getState().moveActiveLayerToBoundary(1);

    expect(layerNames()).toEqual(['Background', 'Retouch', 'Burn', 'Dodge']);
    expect(layerByName('Dodge').parentId).toBe(layerByName('Retouch').id);
  });
});

describe('editorStore.addTextLayer', () => {
  it('uses requested text layer name and content', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ color: '#3B82F6', content: 'Hello studio', fontFamily: 'Georgia, serif', fontSize: 72, letterSpacing: 1.5, lineHeight: 1.6, name: 'Headline' });

    const layer = activeLayer();
    expect(layer.name).toBe('Headline');
    expect(layer.text?.content).toBe('Hello studio');
    expect(layer.text?.color).toBe('#3b82f6');
    expect(layer.text?.fontFamily).toBe('Georgia, serif');
    expect(layer.text?.fontSize).toBe(72);
    expect(layer.text?.letterSpacing).toBe(1.5);
    expect(layer.text?.lineHeight).toBe(1.6);
  });

  it('clamps text layer typography options', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ content: 'Tiny', fontSize: -20, letterSpacing: -99, lineHeight: 0.1 });
    expect(activeLayer().text?.fontSize).toBe(6);
    expect(activeLayer().text?.letterSpacing).toBe(-20);
    expect(activeLayer().text?.lineHeight).toBe(0.5);

    useEditorStore.getState().addTextLayer({ content: 'Huge', fontSize: 999, letterSpacing: 999, lineHeight: 9 });
    expect(activeLayer().text?.fontSize).toBe(400);
    expect(activeLayer().text?.letterSpacing).toBe(80);
    expect(activeLayer().text?.lineHeight).toBe(3);
  });

  it('uses requested text style options', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ align: 'center', bold: false, content: 'Styled', italic: true });

    expect(activeLayer().text?.align).toBe('center');
    expect(activeLayer().text?.bold).toBe(false);
    expect(activeLayer().text?.italic).toBe(true);
  });

  it('falls back to honest default text when requested content is blank', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ content: '   ' });

    expect(activeLayer().text?.content).toBe('New text');
  });

  it('keeps point-based text placement compatibility', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().addTextLayer({ x: 12.4, y: 18.6 });

    expect(activeLayer().text?.x).toBe(12);
    expect(activeLayer().text?.y).toBe(19);
  });
});

describe('editorStore.setTextContent', () => {
  it('clamps editable text geometry, tracking, and line spacing', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Editable', fontSize: 48 });

    const layerId = activeLayer().id;
    useEditorStore.getState().setTextContent(layerId, { fontSize: 999, letterSpacing: 999, lineHeight: 9, x: -42, y: 99 });

    expect(activeLayer().text?.fontSize).toBe(400);
    expect(activeLayer().text?.letterSpacing).toBe(80);
    expect(activeLayer().text?.lineHeight).toBe(3);
    expect(activeLayer().text?.x).toBe(0);
    expect(activeLayer().text?.y).toBe(49);

    useEditorStore.getState().setTextContent(layerId, { fontSize: -20, letterSpacing: -99, lineHeight: 0.1, x: 12.6, y: 18.2 });

    expect(activeLayer().text?.fontSize).toBe(6);
    expect(activeLayer().text?.letterSpacing).toBe(-20);
    expect(activeLayer().text?.lineHeight).toBe(0.5);
    expect(activeLayer().text?.x).toBe(13);
    expect(activeLayer().text?.y).toBe(18);
  });

  it('normalizes editable text color and keeps a non-empty font family', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ color: '#ffffff', content: 'Editable' });

    const layerId = activeLayer().id;
    const fontFamily = activeLayer().text?.fontFamily;

    useEditorStore.getState().setTextContent(layerId, { color: '#ABC', fontFamily: '   ' });

    expect(activeLayer().text?.color).toBe('#aabbcc');
    expect(activeLayer().text?.fontFamily).toBe(fontFamily);

    useEditorStore.getState().setTextContent(layerId, { color: 'not-a-color' });

    expect(activeLayer().text?.color).toBe('#aabbcc');
  });
});

describe('editorStore.rasterizeTextLayer', () => {
  it('removes text editability while preserving the raster layer and undo history', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Editable pixels', fontSize: 48 });

    const layerId = activeLayer().id;
    const text = activeLayer().text;
    useEditorStore.getState().rasterizeTextLayer(layerId);

    expect(activeLayer().id).toBe(layerId);
    expect(activeLayer().type).toBe('raster');
    expect(activeLayer().text).toBeUndefined();
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Rasterize text layer');

    useEditorStore.getState().undo();
    expect(activeLayer().text).toEqual(text);

    useEditorStore.getState().redo();
    expect(activeLayer().text).toBeUndefined();
  });

  it('does not rasterize locked, missing, or non-text layers', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const backgroundId = activeLayer().id;
    const beforeBackground = useEditorStore.getState().document;

    useEditorStore.getState().rasterizeTextLayer(backgroundId);
    expect(useEditorStore.getState().document).toBe(beforeBackground);

    useEditorStore.getState().addTextLayer({ content: 'Locked' });
    const textId = activeLayer().id;
    useEditorStore.getState().setLayerLocked(textId, true);
    const beforeLocked = useEditorStore.getState().document;

    useEditorStore.getState().rasterizeTextLayer(textId);
    expect(useEditorStore.getState().document).toBe(beforeLocked);

    useEditorStore.getState().rasterizeTextLayer('missing');
    expect(useEditorStore.getState().document).toBe(beforeLocked);
  });
});

describe('editorStore.textLayerToSelection', () => {
  it('creates an undoable selection from editable text pixels', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(180, 90, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Select', fontSize: 32, position: { x: 12, y: 42 } });

      useEditorStore.getState().textLayerToSelection();

      const selection = useEditorStore.getState().document?.selection;
      expect(selection?.bounds).not.toBeNull();
      expect(selection?.data.some((value) => value > 0)).toBe(true);
      const undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Text to selection');

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.selection).toBeNull();

      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document?.selection?.bounds).toEqual(selection?.bounds);
    });
  });

  it('ignores missing and non-text layers without changing selection history', () => {
    useEditorStore.getState().newDocument(80, 40, 'transparent');
    const before = useEditorStore.getState().document;

    useEditorStore.getState().textLayerToSelection();
    useEditorStore.getState().textLayerToSelection('missing');

    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('combines text alpha with the current selection when requested', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 1, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'A', fontSize: 12, position: { x: 0, y: 0 } });
      const layerId = activeLayer().id;

      useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 1, new Float32Array([0, 1, 0, 0])), 'Seed selection');
      useEditorStore.getState().textLayerToSelection(layerId, 'add');
      expect(Array.from(useEditorStore.getState().document?.selection?.data ?? [])).toEqual([1, 1, 0, 0]);
      let undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Add text to selection');

      useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 1, new Float32Array([1, 1, 0, 0])), 'Seed selection');
      useEditorStore.getState().textLayerToSelection(layerId, 'subtract');
      expect(Array.from(useEditorStore.getState().document?.selection?.data ?? [])).toEqual([0, 1, 0, 0]);
      undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Subtract text from selection');

      useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 1, new Float32Array([0, 1, 0, 0])), 'Seed selection');
      useEditorStore.getState().textLayerToSelection(layerId, 'intersect');
      expect(useEditorStore.getState().document?.selection?.bounds).toBeNull();
      undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Intersect text with selection');
    });
  });
});

describe('editorStore.layerBoundsToSelection', () => {
  it('creates an undoable selection from the active layer bounds', () => {
    const layer = createRasterLayer({
      id: 'bounds-layer',
      name: 'Bounds',
      width: 4,
      height: 3,
      offset: { x: 2, y: 1 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Bounds', width: 10, height: 8, layers: [layer] }));

    useEditorStore.getState().layerBoundsToSelection();

    const selection = useEditorStore.getState().document?.selection;
    expect(selection?.bounds).toEqual({ x: 2, y: 1, w: 4, h: 3 });
    expect(selection?.data[1 * 10 + 2]).toBe(1);
    expect(selection?.data[3 * 10 + 5]).toBe(1);
    expect(selection?.data[0]).toBe(0);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Layer bounds to selection');

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.selection).toBeNull();

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ x: 2, y: 1, w: 4, h: 3 });
  });

  it('clips partially off-canvas layer bounds to the document', () => {
    const layer = createRasterLayer({
      id: 'clipped-layer',
      name: 'Clipped',
      width: 5,
      height: 4,
      offset: { x: -2, y: 6 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Clipped', width: 10, height: 8, layers: [layer] }));

    useEditorStore.getState().layerBoundsToSelection();

    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ x: 0, y: 6, w: 3, h: 2 });
  });

  it('combines layer bounds with the current selection when requested', () => {
    const layer = createRasterLayer({
      id: 'combine-layer',
      name: 'Combine',
      width: 2,
      height: 1,
      offset: { x: 2, y: 0 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'Combine', width: 6, height: 1, layers: [layer] }));

    useEditorStore.getState().setSelectionDirect(createSelectionFromMask(6, 1, new Float32Array([0, 1, 0, 0, 0, 0])), 'Seed selection');
    useEditorStore.getState().layerBoundsToSelection(layer.id, 'add');

    expect(Array.from(useEditorStore.getState().document?.selection?.data ?? [])).toEqual([0, 1, 1, 1, 0, 0]);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Add layer bounds to selection');
  });

  it('ignores group, missing, and fully off-document layer bounds without changing history', () => {
    const group = createGroupLayer({ id: 'group-layer', name: 'Group', width: 10, height: 8 });
    const offDocument = createRasterLayer({
      id: 'off-document-layer',
      name: 'Off document',
      width: 3,
      height: 3,
      offset: { x: 20, y: 0 },
    });
    useEditorStore.getState().setDocument(createDocument({ name: 'No op', width: 10, height: 8, layers: [offDocument, group], activeLayerId: group.id }));

    useEditorStore.getState().layerBoundsToSelection();
    useEditorStore.getState().layerBoundsToSelection('missing');
    useEditorStore.getState().layerBoundsToSelection(offDocument.id);

    expect(useEditorStore.getState().document?.selection).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});

describe('editorStore.centerTextLayer', () => {
  it('centers editable text bounds and keeps the action undoable', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 4, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Center', fontSize: 12, position: { x: 0, y: 0 } });

      const layerId = activeLayer().id;
      useEditorStore.getState().centerTextLayer(layerId);

      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(2);
      let undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Center text in canvas');

      useEditorStore.getState().undo();
      expect(activeLayer().text?.x).toBe(0);
      expect(activeLayer().text?.y).toBe(0);

      useEditorStore.getState().redo();
      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(2);

      useEditorStore.getState().undo();
      useEditorStore.getState().centerTextLayer(layerId, 'horizontal');
      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(0);
      undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Center text horizontally');
    });
  });

  it('does not center locked, missing, or non-text layers', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 4, 'transparent');
      const beforeBackground = useEditorStore.getState().document;

      useEditorStore.getState().centerTextLayer();
      expect(useEditorStore.getState().document).toBe(beforeBackground);

      useEditorStore.getState().addTextLayer({ content: 'Locked', position: { x: 0, y: 0 } });
      const layerId = activeLayer().id;
      useEditorStore.getState().setLayerLocked(layerId, true);
      const beforeLocked = useEditorStore.getState().document;

      useEditorStore.getState().centerTextLayer(layerId);
      useEditorStore.getState().centerTextLayer('missing');

      expect(useEditorStore.getState().document).toBe(beforeLocked);
    });
  });
});

describe('editorStore.fitTextLayerToWidth', () => {
  it('fits editable text to the canvas width and keeps the action undoable', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 4, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Fit', fontSize: 12, position: { x: 0, y: 0 } });

      const layerId = activeLayer().id;
      useEditorStore.getState().fitTextLayerToWidth(layerId);

      expect(activeLayer().text?.fontSize).toBe(48);
      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(0);
      let undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Fit text to canvas width');

      useEditorStore.getState().undo();
      expect(activeLayer().text?.fontSize).toBe(12);
      expect(activeLayer().text?.x).toBe(0);

      useEditorStore.getState().redo();
      expect(activeLayer().text?.fontSize).toBe(48);

      useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 4, new Float32Array([
        0, 0, 0, 0,
        0, 1, 1, 0,
        0, 0, 0, 0,
        0, 0, 0, 0,
      ])), 'Seed selection');
      useEditorStore.getState().fitTextLayerToWidth(layerId, 'selection');

      expect(activeLayer().text?.fontSize).toBe(96);
      expect(activeLayer().text?.x).toBe(3);
      undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Fit text to selection width');
    });
  });

  it('does not fit locked, missing, non-text, or selectionless targets', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 4, 'transparent');
      const beforeBackground = useEditorStore.getState().document;

      useEditorStore.getState().fitTextLayerToWidth();
      expect(useEditorStore.getState().document).toBe(beforeBackground);

      useEditorStore.getState().addTextLayer({ content: 'Locked', position: { x: 0, y: 0 } });
      const layerId = activeLayer().id;
      useEditorStore.getState().fitTextLayerToWidth(layerId, 'selection');
      expect(activeLayer().text?.fontSize).toBe(24);

      useEditorStore.getState().setLayerLocked(layerId, true);
      const beforeLocked = useEditorStore.getState().document;
      useEditorStore.getState().fitTextLayerToWidth(layerId);
      useEditorStore.getState().fitTextLayerToWidth('missing');

      expect(useEditorStore.getState().document).toBe(beforeLocked);
    });
  });
});

describe('editorStore.fitTextLayerToBounds', () => {
  it('fits editable text to the canvas bounds and keeps the action undoable', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 2, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Fit', fontSize: 12, position: { x: 0, y: 0 } });

      const layerId = activeLayer().id;
      useEditorStore.getState().fitTextLayerToBounds(layerId);

      expect(activeLayer().text?.fontSize).toBe(24);
      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(1);
      let undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Fit text to canvas');

      useEditorStore.getState().undo();
      expect(activeLayer().text?.fontSize).toBe(12);
      expect(activeLayer().text?.x).toBe(0);
      expect(activeLayer().text?.y).toBe(0);

      useEditorStore.getState().redo();
      expect(activeLayer().text?.fontSize).toBe(24);

      useEditorStore.getState().newDocument(4, 4, 'transparent');
      useEditorStore.getState().addTextLayer({ content: 'Fit', fontSize: 12, position: { x: 0, y: 0 } });
      const selectionLayerId = activeLayer().id;
      useEditorStore.getState().setSelectionDirect(createSelectionFromMask(4, 4, new Float32Array([
        0, 0, 0, 0,
        0, 1, 1, 0,
        0, 1, 1, 0,
        0, 0, 0, 0,
      ])), 'Seed selection');
      useEditorStore.getState().fitTextLayerToBounds(selectionLayerId, 'selection');

      expect(activeLayer().text?.fontSize).toBe(24);
      expect(activeLayer().text?.x).toBe(2);
      expect(activeLayer().text?.y).toBe(2);
      undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe('Fit text to selection');
    });
  });

  it('does not fit locked, missing, non-text, or selectionless targets', () => {
    withCanvasDocumentStub(() => {
      useEditorStore.getState().newDocument(4, 4, 'transparent');
      const beforeBackground = useEditorStore.getState().document;

      useEditorStore.getState().fitTextLayerToBounds();
      expect(useEditorStore.getState().document).toBe(beforeBackground);

      useEditorStore.getState().addTextLayer({ content: 'Locked', position: { x: 0, y: 0 } });
      const layerId = activeLayer().id;
      useEditorStore.getState().fitTextLayerToBounds(layerId, 'selection');
      expect(activeLayer().text?.fontSize).toBe(24);

      useEditorStore.getState().setLayerLocked(layerId, true);
      const beforeLocked = useEditorStore.getState().document;
      useEditorStore.getState().fitTextLayerToBounds(layerId);
      useEditorStore.getState().fitTextLayerToBounds('missing');

      expect(useEditorStore.getState().document).toBe(beforeLocked);
    });
  });
});

describe('editorStore.applyTextStylePreset', () => {
  it('applies a type style without replacing the text or position', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({
      align: 'right',
      color: '#123456',
      content: 'Keep this copy',
      fontSize: 18,
      lineHeight: 1.5,
      position: { x: 12, y: 16 },
    });

    useEditorStore.getState().applyTextStylePreset('text-poster');

    const preset = getTextStylePreset('text-poster');
    if (!preset) {
      throw new Error('Expected text-poster preset');
    }

    expect(activeLayer().text).toMatchObject({
      ...preset.patch,
      content: 'Keep this copy',
      x: 12,
      y: 16,
    });
  });

  it('is undoable as one text-style command', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ color: '#123456', content: 'Undo me', fontSize: 18 });
    const before = activeLayer().text;

    useEditorStore.getState().applyTextStylePreset('text-hero');
    expect(activeLayer().text?.fontSize).toBe(72);
    const undoStack = useEditorStore.getState().history.undoStack;
    expect(undoStack[undoStack.length - 1]?.label).toBe('Apply Hero text style');

    useEditorStore.getState().undo();
    expect(activeLayer().text).toEqual(before);

    useEditorStore.getState().redo();
    expect(activeLayer().text?.fontSize).toBe(72);
  });

  it('ignores missing presets and non-text active layers', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    const before = useEditorStore.getState().document;

    useEditorStore.getState().applyTextStylePreset('text-hero');
    useEditorStore.getState().applyTextStylePreset('missing');

    expect(useEditorStore.getState().document).toEqual(before);
  });
});

describe('editorStore.customTextStylePresets', () => {
  it('saves the active text style and applies it to another text layer', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({
      align: 'center',
      bold: false,
      color: '#b9f6ff',
      content: 'Source',
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 21,
      italic: true,
      letterSpacing: 2,
      lineHeight: 1.4,
    });

    useEditorStore.getState().saveCurrentTextStyleAsPreset('Terminal Tag');
    const preset = useEditorStore.getState().customTextStylePresets[0];
    expect(preset?.label).toBe('Terminal Tag');

    useEditorStore.getState().addTextLayer({ content: 'Target', fontSize: 72 });
    if (!preset) {
      throw new Error('Expected custom text style preset');
    }

    useEditorStore.getState().applyTextStylePreset(preset.id);

    expect(activeLayer().text).toMatchObject({
      ...preset.patch,
      content: 'Target',
    });
  });

  it('deduplicates custom text style labels against built-ins and deletes custom presets', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Styled' });

    useEditorStore.getState().saveCurrentTextStyleAsPreset('Hero');
    useEditorStore.getState().saveCurrentTextStyleAsPreset('Hero');

    const presets = useEditorStore.getState().customTextStylePresets;
    expect(presets.map((preset) => preset.label)).toEqual(['Hero 2', 'Hero 3']);

    const presetId = presets[0]?.id;
    if (!presetId) {
      throw new Error('Expected custom text style preset id');
    }

    useEditorStore.getState().deleteCustomTextStylePreset(presetId);
    expect(useEditorStore.getState().customTextStylePresets.map((preset) => preset.label)).toEqual(['Hero 3']);
  });

  it('does not save a type style without an active text layer', () => {
    useEditorStore.getState().newDocument(100, 50, 'transparent');

    useEditorStore.getState().saveCurrentTextStyleAsPreset('Nothing');

    expect(useEditorStore.getState().customTextStylePresets).toEqual([]);
  });
});
