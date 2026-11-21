import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Layer } from '@/model/Layer';
import * as vectorRasterizer from '@/lib/vector/vector';
import {
  createVectorFill,
  createVectorStroke,
  shapePathFromRect,
  type VectorContent,
  type VectorPath,
} from '@/model/VectorContent';

import { useEditorStore, type LayerResourceBridge } from './editorStore';

const FILL = createVectorFill({ color: '#ff0000' });
const STROKE = createVectorStroke({ color: '#00ff00', width: 3, enabled: true });

function resourceBridgeMock(overrides: Partial<LayerResourceBridge> = {}): LayerResourceBridge {
  return {
    applyCoverage: () => {},
    applyCoverageRegion: () => {},
    applyDisplacementWarp: () => {},
    applyImage: () => {},
    replaceLayerPixelsChecked: () => true,
    applyMask: () => {},
    captureCompositeSample: () => null,
    captureHistogram: () => null,
    clearLayer: () => {},
    copyLayer: () => {},
    copyLayerChecked: () => true,
    restoreLayerChecked: () => true,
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

function activeLayer(): Layer {
  const document = useEditorStore.getState().document;
  const layer = document?.layers.find((candidate) => candidate.id === document.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer;
}

function layerById(layerId: string): Layer {
  const layer = useEditorStore.getState().document?.layers.find((candidate) => candidate.id === layerId);

  if (!layer) {
    throw new Error('Expected layer ' + layerId);
  }

  return layer;
}

function historyLabels(): string[] {
  return useEditorStore.getState().history.undoStack.map((command) => command.label);
}

function shapeContent(path: VectorPath, color = '#ff0000'): VectorContent {
  return {
    shapes: [{ id: 'shape-edited', path, fill: createVectorFill({ color }), stroke: createVectorStroke() }],
  };
}

/** Minimal canvas2d + Path2D stand-in so the rasterizer runs its real path-building code. */
function installCanvasStub(): void {
  const globals = globalThis as unknown as { document?: unknown; Path2D?: unknown };

  globals.Path2D = class {
    moveTo(): void {}
    lineTo(): void {}
    bezierCurveTo(): void {}
    closePath(): void {}
  };
  globals.document = {
    createElement: () => {
      const canvas = { width: 1, height: 1, getContext: () => context };
      const context = {
        canvas,
        globalAlpha: 1,
        fillStyle: '#000000',
        strokeStyle: '#000000',
        lineWidth: 1,
        lineJoin: '',
        lineCap: '',
        miterLimit: 10,
        lineDashOffset: 0,
        globalCompositeOperation: 'source-over',
        clearRect: () => {},
        save: () => {},
        restore: () => {},
        clip: () => {},
        setLineDash: () => {},
        drawImage: () => {},
        fill: () => {},
        stroke: () => {},
        getImageData: (_x: number, _y: number, width: number, height: number) => {
          const data = new Uint8ClampedArray(width * height * 4);
          data[3] = 255;
          return { data };
        },
      };

      return canvas;
    },
  };
}

function removeCanvasStub(): void {
  const globals = globalThis as unknown as { document?: unknown; Path2D?: unknown };
  delete globals.document;
  delete globals.Path2D;
}

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null, documentStartContext: null });
  useEditorStore.getState().newDocument(80, 60, 'transparent');
  useEditorStore.getState().clearHistory();
  installCanvasStub();
});

afterEach(() => {
  removeCanvasStub();
  vi.restoreAllMocks();
});

describe('editorStore.addShapeLayer', () => {
  it('keeps a contact shadow as a separate editable shape below the subject', () => {
    useEditorStore.getState().setResourceBridge(resourceBridgeMock());
    const before = useEditorStore.getState();
    const document = before.document!;
    const subject = activeLayer();
    expect(before.addContactShadow({ ...document }, subject, { rect: { x: 8, y: 20, w: 30, h: 5 }, blur: 2 })).toBe(false);
    expect(before.addContactShadow(document, subject, { rect: { x: 8, y: 20, w: 30, h: 5 }, blur: 2 })).toBe(true);
    const state = useEditorStore.getState();
    expect(state.document?.layers.map(layer => layer.id)).toEqual([state.document?.activeLayerId, subject.id]);
    expect(state.document?.layers[0]).toMatchObject({
      opacity: 0.35,
      vector: { shapes: [{ fill: { color: '#000000' } }] },
      effects: [{ type: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 } }],
    });
    expect(state.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
    state.undo();
    expect(useEditorStore.getState().document).toBe(document);
  });
  it('adds a document-sized raster layer carrying the shape sidecar under one history command', () => {
    useEditorStore.getState().addShapeLayer('rect', { x: 10, y: 10, w: 30, h: 20 }, { fill: FILL, stroke: STROKE });

    const layer = activeLayer();
    expect(layer.type).toBe('raster');
    expect(layer.size).toEqual({ w: 80, h: 60 });
    expect(layer.sourceSize).toEqual({ w: 80, h: 60 });
    expect(layer.text).toBeUndefined();
    expect(layer.vector?.shapes).toHaveLength(1);
    expect(layer.vector?.shapes[0]?.fill).toEqual(FILL);
    expect(layer.vector?.shapes[0]?.stroke).toEqual(STROKE);
    expect(layer.vector?.shapes[0]?.path.subpaths[0]?.anchors).toEqual([
      { x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 30 }, { x: 10, y: 30 },
    ]);
    expect(historyLabels()).toEqual(['Add shape layer']);
  });

  it('owns the layer texture across add, undo, and redo', () => {
    const created: string[] = [];
    const rendered: string[] = [];
    const disposed: string[] = [];
    useEditorStore.getState().setResourceBridge(resourceBridgeMock({
      replaceLayerPixelsChecked: (layer) => { rendered.push(layer.id); return true; },
      createLayer: (layer) => created.push(layer.id),
      disposeLayer: (layerId) => disposed.push(layerId),
    }));

    useEditorStore.getState().addShapeLayer('ellipse', { x: 0, y: 0, w: 40, h: 40 }, { fill: FILL, stroke: STROKE });
    const layerId = activeLayer().id;

    expect(created).toEqual([layerId]);
    expect(rendered).toEqual([layerId]);

    useEditorStore.getState().undo();
    expect(disposed).toEqual([layerId]);
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.id === layerId)).toBe(false);

    useEditorStore.getState().redo();
    expect(created).toEqual([layerId, layerId]);
    expect(rendered).toEqual([layerId, layerId]);
    expect(layerById(layerId).vector?.shapes).toHaveLength(1);
  });

  it('rolls the whole transaction back when the texture upload fails', () => {
    const error = new Error('simulated vector upload failure');
    const disposeLayer = vi.fn();
    const before = useEditorStore.getState().document;
    useEditorStore.getState().setResourceBridge(resourceBridgeMock({
      replaceLayerPixelsChecked: () => { throw error; },
      disposeLayer,
    }));

    expect(() => useEditorStore.getState().addShapeLayer('rect', { x: 0, y: 0, w: 10, h: 10 }, { fill: FILL, stroke: STROKE })).toThrow(error);
    expect(disposeLayer).toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before);
    expect(historyLabels()).toEqual([]);
  });

  it('builds each shape kind from the drag rect', () => {
    const anchorsFor = (kind: 'rect' | 'ellipse' | 'line' | 'polygon' | 'star', sides?: number) => {
      useEditorStore.getState().addShapeLayer(kind, { x: 0, y: 0, w: 20, h: 20 }, { fill: FILL, stroke: STROKE, ...(sides === undefined ? {} : { sides }) });
      return activeLayer().vector?.shapes[0]?.path.subpaths[0];
    };

    expect(anchorsFor('rect')?.anchors).toHaveLength(4);
    expect(anchorsFor('ellipse')?.anchors).toHaveLength(4);
    expect(anchorsFor('ellipse')?.anchors[0]?.hOut).toBeDefined();
    expect(anchorsFor('line')?.closed).toBe(false);
    expect(anchorsFor('line')?.anchors).toHaveLength(2);
    expect(anchorsFor('polygon', 7)?.anchors).toHaveLength(7);
    expect(anchorsFor('polygon', 99)?.anchors).toHaveLength(12);
    expect(anchorsFor('star', 5)?.anchors).toHaveLength(10);
  });

  it('carries the corner radius through to the committed geometry, rect only', () => {
    const commit = (kind: 'rect' | 'ellipse', cornerRadius?: number) => {
      useEditorStore.getState().addShapeLayer(kind, { x: 0, y: 0, w: 40, h: 40 }, { fill: FILL, stroke: STROKE, cornerRadius });
      return activeLayer().vector?.shapes[0]?.path.subpaths[0]?.anchors ?? [];
    };

    // A rounded rect is eight anchors with handles; a square-cornered one is
    // four with none, which is exactly the pre-DT6b geometry.
    expect(commit('rect', 8)).toHaveLength(8);
    expect(commit('rect', 8)[0]?.hIn).toBeDefined();
    expect(commit('rect')).toHaveLength(4);
    expect(commit('rect', 0)).toHaveLength(4);
    expect(commit('ellipse', 8)).toHaveLength(4);
  });

  it('refuses a shape whose style fails validation instead of adding a broken layer', () => {
    const before = useEditorStore.getState().document;

    useEditorStore.getState().addShapeLayer('rect', { x: 0, y: 0, w: 10, h: 10 }, {
      fill: { color: 'rebeccapurple', alpha: 1, enabled: true },
      stroke: STROKE,
    });

    expect(useEditorStore.getState().document).toBe(before);
    expect(historyLabels()).toEqual([]);
  });

  it('names successive shape layers without collision', () => {
    useEditorStore.getState().addShapeLayer('rect', { x: 0, y: 0, w: 10, h: 10 }, { fill: FILL, stroke: STROKE });
    const first = activeLayer().name;
    useEditorStore.getState().addShapeLayer('rect', { x: 0, y: 0, w: 10, h: 10 }, { fill: FILL, stroke: STROKE });

    expect(activeLayer().name).not.toBe(first);
  });
});

describe('editorStore.addPathLayer', () => {
  it('adds a path layer from supplied geometry under its own history label', () => {
    const path = shapePathFromRect('ellipse', { x: 5, y: 5, w: 30, h: 20 });

    useEditorStore.getState().addPathLayer(path, { fill: FILL, stroke: STROKE });

    const layer = activeLayer();
    expect(layer.vector?.shapes[0]?.path).toEqual(path);
    expect(layer.size).toEqual({ w: 80, h: 60 });
    expect(historyLabels()).toEqual(['Add path layer']);
  });

  it('accepts a multi-subpath path and round-trips it through undo and redo', () => {
    const path: VectorPath = {
      subpaths: [
        ...shapePathFromRect('rect', { x: 0, y: 0, w: 20, h: 20 }).subpaths,
        ...shapePathFromRect('rect', { x: 5, y: 5, w: 10, h: 10 }).subpaths,
      ],
    };
    useEditorStore.getState().addPathLayer(path, { fill: FILL, stroke: STROKE });
    const layerId = activeLayer().id;

    expect(layerById(layerId).vector?.shapes[0]?.path.subpaths).toHaveLength(2);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers.some((layer) => layer.id === layerId)).toBe(false);

    useEditorStore.getState().redo();
    expect(layerById(layerId).vector?.shapes[0]?.path.subpaths).toHaveLength(2);
  });

  it('refuses geometry the validator rejects', () => {
    const before = useEditorStore.getState().document;

    useEditorStore.getState().addPathLayer(
      { subpaths: [{ closed: true, anchors: [{ x: Number.NaN, y: 0 }] }] },
      { fill: FILL, stroke: STROKE },
    );

    expect(useEditorStore.getState().document).toBe(before);
    expect(historyLabels()).toEqual([]);
  });
});

describe('editorStore.updateVectorContent', () => {
  function addedShapeLayerId(): string {
    useEditorStore.getState().addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, { fill: FILL, stroke: STROKE });
    return activeLayer().id;
  }

  it('writes the sidecar, re-rasterizes, and round-trips through undo and redo', () => {
    const rendered: string[] = [];
    useEditorStore.getState().setResourceBridge(resourceBridgeMock({ replaceLayerPixelsChecked: (layer) => { rendered.push(layer.id); return true; } }));
    const layerId = addedShapeLayerId();
    const next = shapeContent(shapePathFromRect('ellipse', { x: 0, y: 0, w: 40, h: 40 }), '#0000ff');

    useEditorStore.getState().updateVectorContent(layerId, next, 'Change shape fill');

    expect(layerById(layerId).vector?.shapes[0]?.fill.color).toBe('#0000ff');
    expect(layerById(layerId).vector?.shapes[0]?.path.subpaths[0]?.anchors).toHaveLength(4);
    expect(historyLabels()).toEqual(['Add shape layer', 'Change shape fill']);
    expect(rendered).toEqual([layerId, layerId]);

    useEditorStore.getState().undo();
    expect(layerById(layerId).vector?.shapes[0]?.fill.color).toBe('#ff0000');
    expect(rendered).toEqual([layerId, layerId]);

    useEditorStore.getState().redo();
    expect(layerById(layerId).vector?.shapes[0]?.fill.color).toBe('#0000ff');
    expect(rendered).toEqual([layerId, layerId, layerId]);
  });

  it('passes only the straight-sRGB byte view to checked staging and restores retained history sources', () => {
    const layerId = addedShapeLayerId();
    const backing = new Uint8ClampedArray(80 * 60 * 4 + 24).fill(203);
    const pixels = backing.subarray(8, backing.length - 16);
    pixels.set([38, 38, 38, 255, 35, 43, 41, 2, 128, 128, 128, 127]);
    vi.spyOn(vectorRasterizer, 'renderVectorToPixels').mockReturnValue(pixels);
    const replace = vi.fn((_layer: Layer, _width: number, _height: number, _pixels: Uint8Array) => true);
    const restore = vi.fn(() => true);
    const install = vi.fn(() => true);
    const clearLayer = vi.fn();
    const applyImage = vi.fn();
    useEditorStore.getState().setResourceBridge(resourceBridgeMock({
      replaceLayerPixelsChecked: replace, installLayerPixelsChecked: install, restoreLayerChecked: restore, clearLayer, applyImage,
    }));
    const next = shapeContent(shapePathFromRect('rect', { x: 2, y: 2, w: 6, h: 6 }), '#262626');

    useEditorStore.getState().updateVectorContent(layerId, next, 'Recolor shape');
    useEditorStore.getState().undo();
    useEditorStore.getState().redo();

    expect(replace).toHaveBeenCalledTimes(2);
    expect(restore).toHaveBeenCalledOnce();
    for (const args of replace.mock.calls) {
      expect(args[0].id).toBe(layerId);
      expect(args.slice(1, 3)).toEqual([80, 60]);
      expect(args[3]).toBeInstanceOf(Uint8Array);
      expect(args[3].buffer).not.toBe(backing.buffer);
      expect(args[3].byteOffset).toBe(0);
      expect(args[3].buffer.byteLength).toBe(pixels.byteLength);
      expect(args[3].byteLength).toBe(80 * 60 * 4);
      expect([...args[3]]).toEqual([...pixels]);
    }
    expect(install).not.toHaveBeenCalled();
    expect(clearLayer).not.toHaveBeenCalled();
    expect(applyImage).not.toHaveBeenCalled();
  });

  it('supports a checked install substitute without using the paint bridge', () => {
    const layerId = addedShapeLayerId();
    const install = vi.fn(() => true);
    const applyImage = vi.fn();
    useEditorStore.getState().setResourceBridge(resourceBridgeMock({
      replaceLayerPixelsChecked: undefined, installLayerPixelsChecked: install, applyImage,
    }));
    useEditorStore.getState().updateVectorContent(layerId,
      shapeContent(shapePathFromRect('rect', { x: 2, y: 2, w: 6, h: 6 })), 'Move shape');
    expect(install).toHaveBeenCalledOnce();
    expect(applyImage).not.toHaveBeenCalled();
    expect(historyLabels()).toEqual(['Add shape layer', 'Move shape']);
  });

  it.each(['edit', 'undo', 'redo'] as const)('preserves document, history and pixels when checked %s installation fails', (phase) => {
    const layerId = addedShapeLayerId();
    let resident = layerById(layerId).vector;
    let refuse = false;
    const replace = vi.fn((layer: Layer) => {
      if (refuse) return false;
      resident = layer.vector;
      return true;
    });
    const install = vi.fn(() => false);
    const clearLayer = vi.fn();
    const applyImage = vi.fn();
    useEditorStore.getState().setResourceBridge(resourceBridgeMock({
      replaceLayerPixelsChecked: replace, installLayerPixelsChecked: install,
      restoreLayerChecked: () => !refuse, clearLayer, applyImage,
    }));
    const edit = () => useEditorStore.getState().updateVectorContent(layerId,
      shapeContent(shapePathFromRect('rect', { x: 2, y: 2, w: 6, h: 6 })), 'Move shape');
    if (phase !== 'edit') edit();
    if (phase === 'redo') useEditorStore.getState().undo();
    const before = useEditorStore.getState();
    const beforePixels = resident;
    refuse = true;

    expect(phase === 'edit' ? edit : () => useEditorStore.getState()[phase]()).toThrow(phase === 'undo' ? 'Vector source could not be restored exactly.' : 'Vector pixels could not be installed atomically.');

    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(useEditorStore.getState().dirty).toBe(before.dirty);
    expect(useEditorStore.getState().vectorSelection).toBe(before.vectorSelection);
    expect(resident).toBe(beforePixels);
    expect(install).not.toHaveBeenCalled();
    expect(clearLayer).not.toHaveBeenCalled();
    expect(applyImage).not.toHaveBeenCalled();
  });

  it.each(['missing', 'refused', 'threw'] as const)('does not stage or publish when the checked source copy is %s', (failure) => {
    const layerId = addedShapeLayerId();
    const replace = vi.fn(() => true);
    const dispose = vi.fn();
    useEditorStore.getState().setResourceBridge(resourceBridgeMock({
      replaceLayerPixelsChecked: replace,
      disposeBackup: dispose,
      copyLayerChecked: failure === 'missing' ? undefined : () => {
        if (failure === 'threw') throw new Error('copy failure');
        return false;
      },
    }));
    const before = useEditorStore.getState();
    expect(() => useEditorStore.getState().updateVectorContent(layerId,
      shapeContent(shapePathFromRect('rect', { x: 2, y: 2, w: 6, h: 6 })), 'Move shape')).toThrow();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(replace).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(failure === 'missing' ? 0 : 1);
  });

  it('refuses a mounted legacy bridge without clearing its committed source', () => {
    const layerId = addedShapeLayerId();
    const clearLayer = vi.fn();
    const applyImage = vi.fn();
    useEditorStore.getState().setResourceBridge(resourceBridgeMock({
      replaceLayerPixelsChecked: undefined, clearLayer, applyImage,
    }));
    const before = useEditorStore.getState();
    expect(() => useEditorStore.getState().updateVectorContent(layerId,
      shapeContent(shapePathFromRect('rect', { x: 2, y: 2, w: 6, h: 6 })), 'Move shape'))
      .toThrow('Vector history requires checked source copies and installation.');
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(clearLayer).not.toHaveBeenCalled();
    expect(applyImage).not.toHaveBeenCalled();
  });

  it('stores a validated copy, not the caller object', () => {
    const layerId = addedShapeLayerId();
    const next = shapeContent(shapePathFromRect('rect', { x: 1, y: 1, w: 5, h: 5 }));

    useEditorStore.getState().updateVectorContent(layerId, next, 'Move shape');
    const anchor = next.shapes[0]?.path.subpaths[0]?.anchors[0];

    if (anchor) {
      anchor.x = 999;
    }

    expect(layerById(layerId).vector?.shapes[0]?.path.subpaths[0]?.anchors[0]?.x).toBe(1);
  });

  it('normalizes hex case and clamps alpha through the validator', () => {
    const layerId = addedShapeLayerId();

    useEditorStore.getState().updateVectorContent(layerId, {
      shapes: [{
        id: 'shape-normalized',
        path: shapePathFromRect('rect', { x: 0, y: 0, w: 4, h: 4 }),
        fill: { color: '#ABCDEF', alpha: 5, enabled: true },
        stroke: createVectorStroke(),
      }],
    }, 'Recolor shape');

    expect(layerById(layerId).vector?.shapes[0]?.fill).toEqual({ color: '#abcdef', alpha: 1, enabled: true });
  });

  it('refuses a locked layer exactly like a text edit does', () => {
    const layerId = addedShapeLayerId();
    useEditorStore.getState().setLayerLocked(layerId, true);
    const before = useEditorStore.getState().document;
    const labels = historyLabels();

    useEditorStore.getState().updateVectorContent(layerId, shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 5, h: 5 }), '#00ff00'), 'Blocked edit');

    expect(useEditorStore.getState().document).toBe(before);
    expect(historyLabels()).toEqual(labels);
    expect(layerById(layerId).vector?.shapes[0]?.fill.color).toBe('#ff0000');
  });

  it('refuses invalid content, an unknown layer, and a layer with no sidecar', () => {
    const layerId = addedShapeLayerId();
    const before = useEditorStore.getState().document;

    useEditorStore.getState().updateVectorContent(layerId, { shapes: [{ id: '', path: { subpaths: [] }, fill: FILL, stroke: STROKE }] }, 'Bad');
    useEditorStore.getState().updateVectorContent('missing-layer', shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 4, h: 4 })), 'Bad');

    const plainLayerId = useEditorStore.getState().document?.layers[0]?.id ?? '';
    useEditorStore.getState().updateVectorContent(plainLayerId, shapeContent(shapePathFromRect('rect', { x: 0, y: 0, w: 4, h: 4 })), 'Bad');

    expect(useEditorStore.getState().document).toBe(before);
  });

  it('falls back to a generic label when the caller supplies a blank one', () => {
    const layerId = addedShapeLayerId();

    useEditorStore.getState().updateVectorContent(layerId, shapeContent(shapePathFromRect('rect', { x: 2, y: 2, w: 6, h: 6 })), '   ');

    expect(historyLabels()).toEqual(['Add shape layer', 'Edit vector shape']);
  });
});

describe('editorStore.rasterizeVectorLayer', () => {
  it('detaches the sidecar under its own history command and restores it on undo', () => {
    useEditorStore.getState().addShapeLayer('rect', { x: 0, y: 0, w: 20, h: 20 }, { fill: FILL, stroke: STROKE });
    const layerId = activeLayer().id;

    useEditorStore.getState().rasterizeVectorLayer(layerId);

    expect(layerById(layerId).vector).toBeUndefined();
    expect(layerById(layerId).type).toBe('raster');
    expect(historyLabels()).toEqual(['Add shape layer', 'Rasterize vector layer']);

    useEditorStore.getState().undo();
    expect(layerById(layerId).vector?.shapes).toHaveLength(1);

    useEditorStore.getState().redo();
    expect(layerById(layerId).vector).toBeUndefined();
  });

  it('does not touch the layer texture, because the pixels already are the rasterization', () => {
    const rendered: string[] = [];
    const cleared: string[] = [];
    useEditorStore.getState().setResourceBridge(resourceBridgeMock({
      replaceLayerPixelsChecked: (layer) => { rendered.push(layer.id); return true; },
      clearLayer: (layerId) => cleared.push(layerId),
    }));
    useEditorStore.getState().addShapeLayer('rect', { x: 0, y: 0, w: 20, h: 20 }, { fill: FILL, stroke: STROKE });
    const layerId = activeLayer().id;
    rendered.length = 0;
    cleared.length = 0;

    useEditorStore.getState().rasterizeVectorLayer(layerId);

    expect(rendered).toEqual([]);
    expect(cleared).toEqual([]);
  });

  it('refuses a locked layer, an unknown layer, and a layer with no sidecar', () => {
    useEditorStore.getState().addShapeLayer('rect', { x: 0, y: 0, w: 20, h: 20 }, { fill: FILL, stroke: STROKE });
    const layerId = activeLayer().id;
    useEditorStore.getState().setLayerLocked(layerId, true);
    const before = useEditorStore.getState().document;

    useEditorStore.getState().rasterizeVectorLayer(layerId);
    useEditorStore.getState().rasterizeVectorLayer('missing-layer');
    useEditorStore.getState().rasterizeVectorLayer(useEditorStore.getState().document?.layers[0]?.id ?? '');

    expect(useEditorStore.getState().document).toBe(before);
    expect(layerById(layerId).vector?.shapes).toHaveLength(1);
  });
});

describe('editorStore.vectorLayerToSelection', () => {
  function selectionBounds() {
    const bounds = useEditorStore.getState().document?.selection?.bounds;

    if (!bounds) {
      throw new Error('Expected selection bounds');
    }

    return bounds;
  }

  function selectionCoverage(): number {
    let covered = 0;

    for (const value of useEditorStore.getState().document?.selection?.data ?? []) {
      covered += value;
    }

    return covered;
  }

  // Mapping a source-space mask into document space resamples it, so bounds are
  // asserted with a 1 px tolerance rather than exactly.
  function expectNear(actual: number, expected: number, tolerance = 1): void {
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
  }

  it('selects the closed path area and records one history command', () => {
    useEditorStore.getState().addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, { fill: FILL, stroke: STROKE });
    const layerId = activeLayer().id;

    useEditorStore.getState().vectorLayerToSelection(layerId);

    const bounds = selectionBounds();
    expectNear(bounds.x, 10);
    expectNear(bounds.y, 10);
    expectNear(bounds.w, 20, 2);
    expectNear(bounds.h, 20, 2);
    expect(historyLabels()).toEqual(['Add shape layer', 'Vector path to selection']);
  });

  it('maps the local path through the layer transform', () => {
    useEditorStore.getState().addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, { fill: FILL, stroke: STROKE });
    const layerId = activeLayer().id;
    useEditorStore.getState().setLayerOffset(layerId, { x: 15, y: 5 });

    useEditorStore.getState().vectorLayerToSelection(layerId);

    const bounds = selectionBounds();
    expectNear(bounds.x, 25);
    expectNear(bounds.y, 15);
  });

  it('selects the union of several closed subpaths', () => {
    useEditorStore.getState().addPathLayer({
      subpaths: [
        ...shapePathFromRect('rect', { x: 0, y: 0, w: 10, h: 10 }).subpaths,
        ...shapePathFromRect('rect', { x: 40, y: 30, w: 10, h: 10 }).subpaths,
      ],
    }, { fill: FILL, stroke: STROKE });
    const layerId = activeLayer().id;

    useEditorStore.getState().vectorLayerToSelection(layerId);

    const bounds = selectionBounds();
    expectNear(bounds.x, 0);
    expectNear(bounds.y, 0);
    expect(bounds.w).toBeGreaterThanOrEqual(49);
    expect(bounds.h).toBeGreaterThanOrEqual(39);
    // Two 10x10 squares, not their 50x40 hull.
    expect(selectionCoverage()).toBeLessThan(400);
  });

  it('approximates an ellipse area rather than its bounding box', () => {
    useEditorStore.getState().addShapeLayer('ellipse', { x: 10, y: 5, w: 40, h: 40 }, { fill: FILL, stroke: STROKE });

    useEditorStore.getState().vectorLayerToSelection(activeLayer().id);

    // pi * 20 * 20 = 1256.6; a 40x40 bounding box would be 1600.
    expect(selectionCoverage()).toBeGreaterThan(1100);
    expect(selectionCoverage()).toBeLessThan(1400);
  });

  it('ignores open subpaths and leaves the selection untouched when nothing closes', () => {
    useEditorStore.getState().addShapeLayer('line', { x: 0, y: 0, w: 40, h: 40 }, { fill: FILL, stroke: STROKE });
    const before = useEditorStore.getState().document;

    useEditorStore.getState().vectorLayerToSelection(activeLayer().id);

    expect(useEditorStore.getState().document).toBe(before);
    expect(before?.selection ?? null).toBeNull();
  });

  it('works on a locked layer (it reads geometry without editing it) but not without a sidecar', () => {
    useEditorStore.getState().addShapeLayer('rect', { x: 4, y: 4, w: 12, h: 12 }, { fill: FILL, stroke: STROKE });
    const layerId = activeLayer().id;
    useEditorStore.getState().setLayerLocked(layerId, true);

    useEditorStore.getState().vectorLayerToSelection(layerId);
    expect(useEditorStore.getState().document?.selection?.bounds).not.toBeNull();

    const after = useEditorStore.getState().document;
    useEditorStore.getState().vectorLayerToSelection('missing-layer');
    expect(useEditorStore.getState().document).toBe(after);
  });

  it('restores the previous selection on undo', () => {
    useEditorStore.getState().addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, { fill: FILL, stroke: STROKE });
    useEditorStore.getState().vectorLayerToSelection(activeLayer().id);

    useEditorStore.getState().undo();

    expect(useEditorStore.getState().document?.selection ?? null).toBeNull();
  });
});
