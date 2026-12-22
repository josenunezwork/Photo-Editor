import { describe, expect, it, vi } from 'vitest';

import { createPerfAccumulator } from '@/lib/platform/perfStats';
import { createDocument, type Document } from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createLayerStyle,
  createRasterLayer,
  type Layer,
  DEFAULT_BLEND_IF,
  OPEN_BLEND_IF_RANGE,
  type LayerQuad,
} from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';

import { Compositor } from './Compositor';
import { createAdjustmentNode } from './ops/registry';
import { Framebuffer } from './gl/framebuffer';
import type { Texture } from './gl/texture';
import type { DocDirtyState } from './compositeDirtyRegion';
import { tileRectsForDirtyRect } from './gl/rawTextureTileSnapshot';
import {
  INCREMENTAL_FULL_BAIL_RATIO,
  MAX_TRACKED_REGION_EDITS,
  planIncrementalComposite,
  unionDirtyState,
  type DrawableRegionEdit,
  type RegionRect,
} from './compositeDirtyRegion';
import { passThroughGroupEligibility, passThroughGroupIsolationReasons } from './groupCompositing';
import { createAdjustmentNode as createAdjustmentNode2 } from '@/engine/ops/registry';
import { homographyFromRect, invertHomography, type QuadCorners } from '@/lib/homography';

const c = {
  ACTIVE_TEXTURE: 0x84e0, COLOR_ATTACHMENT0: 0x8ce0, COLOR_BUFFER_BIT: 0x4000,
  CURRENT_PROGRAM: 0x8b8d, FRAMEBUFFER: 0x8d40, FRAMEBUFFER_BINDING: 0x8ca6,
  FRAMEBUFFER_COMPLETE: 0x8cd5, NO_ERROR: 0, RGBA: 0x1908, RGBA16F: 0x881a,
  RGBA8: 0x8058, SCISSOR_BOX: 0x0c10, SCISSOR_TEST: 0x0c11, TEXTURE0: 0x84c0,
  TEXTURE_2D: 0x0de1, TEXTURE_BINDING_2D: 0x8069, UNSIGNED_BYTE: 0x1401,
  VIEWPORT: 0x0ba2,
} as const;

interface GlEvent {
  type: 'clear' | 'draw';
  scissorEnabled: boolean;
  scissor: number[];
}

function trackingGl() {
  let scissorEnabled = false;
  let scissor: [number, number, number, number] = [0, 0, 0, 0];
  const events: GlEvent[] = [];
  const snapshot = (type: GlEvent['type']): GlEvent => ({ type, scissorEnabled, scissor: [...scissor] });
  const gl = {
    ...c,
    activeTexture: vi.fn(),
    bindFramebuffer: vi.fn(),
    bindTexture: vi.fn(),
    checkFramebufferStatus: vi.fn(() => c.FRAMEBUFFER_COMPLETE),
    clear: vi.fn(() => { events.push(snapshot('clear')); }),
    clearColor: vi.fn(),
    createFramebuffer: vi.fn(() => ({ label: 'fbo' }) as unknown as WebGLFramebuffer),
    deleteFramebuffer: vi.fn(),
    disable: vi.fn((cap: number) => { if (cap === c.SCISSOR_TEST) scissorEnabled = false; }),
    enable: vi.fn((cap: number) => { if (cap === c.SCISSOR_TEST) scissorEnabled = true; }),
    finish: vi.fn(),
    framebufferTexture2D: vi.fn(),
    getError: vi.fn(() => c.NO_ERROR),
    getParameter: vi.fn((parameter: number) => {
      if (parameter === c.ACTIVE_TEXTURE) return c.TEXTURE0;
      if (parameter === c.FRAMEBUFFER_BINDING) return null;
      if (parameter === c.CURRENT_PROGRAM) return null;
      if (parameter === c.TEXTURE_BINDING_2D) return null;
      if (parameter === c.VIEWPORT) return new Int32Array([0, 0, 512, 512]);
      if (parameter === c.SCISSOR_BOX) return new Int32Array(scissor);
      return null;
    }),
    isContextLost: vi.fn(() => false),
    isEnabled: vi.fn((cap: number) => cap === c.SCISSOR_TEST && scissorEnabled),
    scissor: vi.fn((x: number, y: number, w: number, h: number) => { scissor = [x, y, w, h]; }),
    useProgram: vi.fn(),
    viewport: vi.fn(),
  } as unknown as WebGL2RenderingContext;

  return { gl, events, state: () => ({ scissorEnabled, scissor: [...scissor] }) };
}

function fakeTexture(label: string): Texture {
  return {
    bind: vi.fn(), format: c.RGBA, handle: { label } as unknown as WebGLTexture,
    height: 512, internalFormat: c.RGBA16F, type: 0x140b, width: 512,
  } as unknown as Texture;
}

interface FakeFramebuffer {
  label: string;
  texture: Texture;
  bind: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
}

function fakeFb(label: string, binds: string[]): FakeFramebuffer {
  return {
    label,
    texture: fakeTexture(label + '-texture'),
    bind: vi.fn(() => { binds.push(label); }),
    destroy: vi.fn(),
  };
}

function paintDocument(extraLayers: Layer[] = []): Document {
  return createDocument({
    name: 'incremental',
    width: 512,
    height: 512,
    layers: [createRasterLayer({ id: 'L', name: 'L', width: 512, height: 512 }), ...extraLayers],
  });
}

interface Harness {
  compositor: {
    bumpLayerSourceRevisionRegion: (layerId: string, kind: 'layer' | 'mask', rect: { x: number; y: number; w: number; h: number }) => void;
    compositeVariant: (document: Document, variant: 'full' | 'effects-bypassed') => FakeFramebuffer;
    invalidate: () => void;
    getPerfStats: () => { fullComposites: number; incrementalComposites: number };
    withScissorDisabled: <T>(operation: () => T) => T;
    ensureCompositeTargets: unknown;
    pendingDirty: DocDirtyState | 'full' | null;
    cachedRevision: number;
    cachedLayers: Document['layers'] | null;
    cachedSelection: Document['selection'];
    contentGeneration: number;
    sourceRevisions: Map<string, number>;
    regionReplayActive: boolean;
    cachedComposite: FakeFramebuffer | null;
    renderLayerSequence: ReturnType<typeof vi.fn>;
    quad: { drawFullscreen: ReturnType<typeof vi.fn> };
  };
  gl: ReturnType<typeof trackingGl>;
  fbA: FakeFramebuffer;
  fbB: FakeFramebuffer;
  binds: string[];
  markLayerStale: ReturnType<typeof vi.fn>;
}

interface SelectionKeyProbe {
  selectionCacheKey: (document: Document, layers: readonly Layer[]) => string;
  subtreeLayers: (document: Document, roots: readonly Layer[], parentById: undefined) => Layer[];
}

function exposureNode(selection?: 'ignore') {
  return { ...createAdjustmentNode('exposure'), id: 'exp', ...(selection ? { selection } : {}), params: { exposure: 0.5, blackLevel: 0 } };
}

function makeHarness(document: Document): Harness {
  const gl = trackingGl();
  const binds: string[] = [];
  const fbA = fakeFb('A', binds);
  const fbB = fakeFb('B', binds);
  const markLayerStale = vi.fn();
  const compositor = Object.create(Compositor.prototype) as Harness['compositor'] & Record<string, unknown>;

  Reflect.set(compositor, 'gl', gl.gl);
  compositor.formats = { internalFormat: c.RGBA16F, format: c.RGBA, type: 0x140b };
  compositor.perf = createPerfAccumulator(8);
  compositor.sourceRevisions = new Map<string, number>();
  compositor.ops = { markLayerStale, setDocumentLutAssets: vi.fn() };
  compositor.contentGeneration = 0;
  compositor.backdropGeneration = 0;
  compositor.pendingDirty = null;
  compositor.regionReplayActive = false;
  compositor.comparisonCaptureKey = null;
  compositor.syncSelection = vi.fn();
  compositor.ensureCompositeTargets = vi.fn();
  compositor.accumulatorA = fbA;
  compositor.accumulatorB = fbB;
  compositor.cachedComposite = fbA;
  compositor.cachedDocumentId = document.id;
  compositor.cachedLayers = document.layers;
  compositor.cachedSelection = document.selection;
  compositor.cachedSelectionKey = (compositor as unknown as SelectionKeyProbe).selectionCacheKey(document, document.layers);
  compositor.cachedRevision = document.revision;
  compositor.cachedVariant = 'full';
  compositor.cachedWidth = document.width;
  compositor.cachedHeight = document.height;
  compositor.renderLayerSequence = vi.fn(() => fbA);
  compositor.copyProgram = { use: vi.fn(), setUniform: vi.fn() };
  compositor.quad = {
    drawFullscreen: vi.fn(() => {
      // The only quad draw in these harnesses is the region copy-back.
      expect(gl.state().scissorEnabled).toBe(true);
      expect(binds[binds.length - 1]).toBe('A');
    }),
  };

  return { compositor, gl, fbA, fbB, binds, markLayerStale };
}

describe('bumpLayerSourceRevisionRegion (the region seam)', () => {
  it('advances revision bookkeeping without resetting the whole-frame cache key', () => {
    const document = paintDocument();
    const { compositor, markLayerStale } = makeHarness(document);

    compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 10, y: 10, w: 20, h: 20 });

    expect(compositor.sourceRevisions.get('L')).toBe(1);
    expect(markLayerStale).toHaveBeenCalledWith('L');
    expect(compositor.contentGeneration).toBe(1);
    expect(compositor.cachedRevision).toBe(document.revision);
    const pending = compositor.pendingDirty as DocDirtyState;
    expect(pending.edits).toHaveLength(1);
    expect(pending.edits[0]).toMatchObject({ layerId: 'L', kind: 'layer', rect: { x: 10, y: 10, w: 20, h: 20 } });
  });

  it('merges same-drawable edits and keeps mask edits distinct', () => {
    const { compositor } = makeHarness(paintDocument());

    compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 0, y: 0, w: 4, h: 4 });
    compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 8, y: 0, w: 4, h: 4 });
    compositor.bumpLayerSourceRevisionRegion('L', 'mask', { x: 0, y: 0, w: 2, h: 2 });

    const pending = compositor.pendingDirty as DocDirtyState;
    expect(pending.edits).toHaveLength(2);
    expect(pending.edits[0]!.rect).toEqual({ x: 0, y: 0, w: 12, h: 4 });
  });

  it('never downgrades a full invalidation to a region', () => {
    const { compositor } = makeHarness(paintDocument());

    compositor.invalidate();
    expect(compositor.pendingDirty).toBe('full');
    expect(compositor.cachedRevision).toBe(-1);

    compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 0, y: 0, w: 4, h: 4 });
    expect(compositor.pendingDirty).toBe('full');
  });
});

describe('compositeVariant admission', () => {
  it('replays the region under a flipped scissored clear and restores GL state', () => {
    const document = paintDocument();
    const harness = makeHarness(document);
    const { compositor, gl, fbA, fbB } = harness;

    compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 10, y: 10, w: 20, h: 20 });
    const result = compositor.compositeVariant(document, 'full');

    expect(result).toBe(fbA);
    expect(compositor.renderLayerSequence).toHaveBeenCalledTimes(1);
    const [roots, sequenceDocument, read, write, variant] = compositor.renderLayerSequence.mock.calls[0] as unknown[];
    expect((roots as Layer[]).map((layer) => layer.id)).toEqual(['L']);
    expect(sequenceDocument).toBe(document);
    expect(read).toBe(fbA);
    expect(write).toBe(fbB);
    expect(variant).toBe('full');

    // Edit {10..30} + pads snaps to tile {0,0,256,256}; scissor Y flips to 512-256.
    const clear = gl.events.find((event) => event.type === 'clear');
    expect(clear).toEqual({ type: 'clear', scissorEnabled: true, scissor: [0, 256, 256, 256] });

    // No copy-back when the sequence lands on the cached target.
    expect(compositor.quad.drawFullscreen).not.toHaveBeenCalled();

    expect(compositor.pendingDirty).toBeNull();
    expect(compositor.regionReplayActive).toBe(false);
    expect(gl.state().scissorEnabled).toBe(false);
    expect(compositor.getPerfStats()).toMatchObject({ fullComposites: 0, incrementalComposites: 1 });
  });

  it('copies the region back into the cached target after an odd number of swaps', () => {
    const document = paintDocument();
    const harness = makeHarness(document);
    const { compositor, fbB } = harness;
    compositor.renderLayerSequence = vi.fn(() => fbB);

    compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 10, y: 10, w: 20, h: 20 });
    const result = compositor.compositeVariant(document, 'full');

    expect(result).toBe(harness.fbA);
    // The drawFullscreen mock itself asserts scissor-on + cached-FBO binding.
    expect(compositor.quad.drawFullscreen).toHaveBeenCalledTimes(1);
    expect(compositor.getPerfStats()).toMatchObject({ fullComposites: 0, incrementalComposites: 1 });
  });

  it('serves a pure cache hit without compositing or counting', () => {
    const document = paintDocument();
    const { compositor, fbA } = makeHarness(document);

    expect(compositor.compositeVariant(document, 'full')).toBe(fbA);
    expect(compositor.renderLayerSequence).not.toHaveBeenCalled();
    expect(compositor.getPerfStats()).toMatchObject({ fullComposites: 0, incrementalComposites: 0 });
  });

  it('keeps the cache hit when only non-rendering document shell state changes', () => {
    const document = paintDocument();
    const { compositor, fbA } = makeHarness(document);
    const shellOnlyChange = { ...document, activeLayerId: null };

    expect(compositor.compositeVariant(shellOnlyChange, 'full')).toBe(fbA);
    expect(compositor.renderLayerSequence).not.toHaveBeenCalled();
    expect(compositor.getPerfStats()).toMatchObject({ fullComposites: 0, incrementalComposites: 0 });
  });

  it('rejects a same-id and same-revision hit when the immutable layer graph changes', () => {
    const document = paintDocument();
    const { compositor } = makeHarness(document);
    const changedAtSameRevision = {
      ...document,
      layers: document.layers.map((layer) => ({
        ...layer,
        offset: { x: layer.offset.x + 12, y: layer.offset.y },
      })),
    };

    compositor.compositeVariant(changedAtSameRevision, 'full');

    expect(compositor.renderLayerSequence).toHaveBeenCalledTimes(1);
    expect(compositor.cachedLayers).toBe(changedAtSameRevision.layers);
    expect(compositor.getPerfStats()).toMatchObject({ fullComposites: 1, incrementalComposites: 0 });
  });

  it('keeps the cache hit when only the selection changes and no layer samples it', () => {
    const document = paintDocument([createRasterLayer({ id: 'M', name: 'M', width: 512, height: 512 })]);
    const { compositor, fbA } = makeHarness(document);
    const displayPyramid = { markFullDirty: vi.fn(), noteDirtyRegion: vi.fn() };
    Reflect.set(compositor, 'displayPyramid', displayPyramid);

    const selected = { ...document, selection: createFullSelection(document.width, document.height) };
    expect(compositor.compositeVariant(selected, 'full')).toBe(fbA);
    const deselected = { ...selected, selection: null };
    expect(compositor.compositeVariant(deselected, 'full')).toBe(fbA);

    expect(compositor.renderLayerSequence).not.toHaveBeenCalled();
    expect(displayPyramid.markFullDirty).not.toHaveBeenCalled();
    expect(compositor.cachedSelection).toBeNull();
    expect(compositor.getPerfStats()).toMatchObject({ fullComposites: 0, incrementalComposites: 0 });
  });

  it('recomposites a selection-only change when an adjustment layer reads the selection', () => {
    const reading = createAdjustmentLayer({ id: 'adj', name: 'adj', width: 512, height: 512, effects: [exposureNode()] });
    const document = paintDocument([reading]);
    const { compositor } = makeHarness(document);

    const selected = { ...document, selection: createFullSelection(document.width, document.height) };
    compositor.compositeVariant(selected, 'full');

    expect(compositor.renderLayerSequence).toHaveBeenCalledTimes(1);
    expect(compositor.cachedSelection).toBe(selected.selection);
    expect(compositor.getPerfStats()).toMatchObject({ fullComposites: 1, incrementalComposites: 0 });

    // The same adjustment kept for the whole layer, or with every node kept, never samples it.
    for (const ignoring of [
      createAdjustmentLayer({ id: 'adj', name: 'adj', width: 512, height: 512, effects: [exposureNode()], adjustmentSelection: 'ignore' }),
      createAdjustmentLayer({ id: 'adj', name: 'adj', width: 512, height: 512, effects: [exposureNode('ignore')] }),
    ]) {
      const ignoringDocument = paintDocument([ignoring]);
      const harness = makeHarness(ignoringDocument);
      harness.compositor.compositeVariant({ ...ignoringDocument, selection: createFullSelection(512, 512) }, 'full');
      expect(harness.compositor.renderLayerSequence).not.toHaveBeenCalled();
    }
  });

  it('recomposites a selection-only change when a group effect or a clipped layer reads the selection', () => {
    const group = { ...createGroupLayer({ id: 'G', name: 'G', width: 512, height: 512 }), effects: [exposureNode()] };
    const child = createRasterLayer({ id: 'C', name: 'C', width: 512, height: 512, parentId: 'G' });
    const clipped = { ...createRasterLayer({ id: 'K', name: 'K', width: 512, height: 512 }), clipToBelow: true, effects: [exposureNode()] };

    for (const document of [paintDocument([group, child]), paintDocument([clipped])]) {
      const { compositor } = makeHarness(document);
      compositor.compositeVariant({ ...document, selection: createFullSelection(512, 512) }, 'full');
      expect(compositor.renderLayerSequence).toHaveBeenCalledTimes(1);
    }

    // Group and clip-run backdrop keys follow only their own subtree.
    const plainGroup = createGroupLayer({ id: 'P', name: 'P', width: 512, height: 512 });
    const plainChild = createRasterLayer({ id: 'PC', name: 'PC', width: 512, height: 512, parentId: 'P' });
    const readingChild = { ...createRasterLayer({ id: 'RC', name: 'RC', width: 512, height: 512, parentId: 'P' }), effects: [exposureNode()] };
    const selection = createFullSelection(512, 512);
    const probe = makeHarness(paintDocument()).compositor as unknown as SelectionKeyProbe;
    const keyFor = (document: Document, root: Layer) =>
      probe.selectionCacheKey(document, probe.subtreeLayers(document, [root], undefined));

    const siblingReads = { ...paintDocument([plainGroup, plainChild, group, child]), selection };
    expect(keyFor(siblingReads, plainGroup)).toBe('sel-unread');
    expect(keyFor(siblingReads, group)).toBe(`sel:${selection.id}`);
    const nestedReads = { ...paintDocument([plainGroup, readingChild]), selection };
    expect(keyFor(nestedReads, plainGroup)).toBe(`sel:${selection.id}`);
  });

  it('never serves a stale frame when the document switches between reading and ignoring the selection', () => {
    const base = paintDocument([{ ...createRasterLayer({ id: 'E', name: 'E', width: 512, height: 512 }), effects: [exposureNode()] }]);
    const readingLayers = base.layers;
    const ignoringLayers = base.layers.map((layer) => (layer.id === 'E' ? { ...layer, effects: [exposureNode('ignore')] } : layer));
    const { compositor } = makeHarness(base);
    const renders = () => compositor.renderLayerSequence.mock.calls.length;
    const select = () => createFullSelection(512, 512);

    compositor.compositeVariant({ ...base, selection: select() }, 'full');
    expect(renders()).toBe(1);
    compositor.compositeVariant({ ...base, layers: ignoringLayers, selection: select() }, 'full');
    expect(renders()).toBe(2);
    compositor.compositeVariant({ ...base, layers: ignoringLayers, selection: select() }, 'full');
    expect(renders()).toBe(2);
    compositor.compositeVariant({ ...base, layers: ignoringLayers, selection: null }, 'full');
    expect(renders()).toBe(2);
    const backToReading = { ...base, layers: readingLayers, selection: select() };
    compositor.compositeVariant(backToReading, 'full');
    expect(renders()).toBe(3);
    compositor.compositeVariant(backToReading, 'full');
    expect(renders()).toBe(3);
    compositor.compositeVariant({ ...backToReading, selection: select() }, 'full');
    expect(renders()).toBe(4);
    compositor.compositeVariant({ ...backToReading, selection: null }, 'full');
    expect(renders()).toBe(5);
  });

  it('falls back to an unscissored full composite after invalidate()', () => {
    const document = paintDocument();
    const harness = makeHarness(document);
    const { compositor, gl } = harness;

    compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 10, y: 10, w: 20, h: 20 });
    compositor.invalidate();
    const result = compositor.compositeVariant(document, 'full');

    expect(result).toBe(harness.fbA);
    const clear = gl.events.find((event) => event.type === 'clear');
    expect(clear?.scissorEnabled).toBe(false);
    expect(compositor.pendingDirty).toBeNull();
    expect(compositor.getPerfStats()).toMatchObject({ fullComposites: 1, incrementalComposites: 0 });
  });

  it('falls back to full when the planner bails (styles active)', () => {
    const styled = { ...createRasterLayer({ id: 'S', name: 'S', width: 64, height: 64 }), styles: [createLayerStyle('drop-shadow')] };
    const document = paintDocument([styled]);
    const harness = makeHarness(document);
    const { compositor, gl } = harness;

    compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 10, y: 10, w: 20, h: 20 });
    compositor.compositeVariant(document, 'full');

    expect(gl.events.find((event) => event.type === 'clear')?.scissorEnabled).toBe(false);
    expect(compositor.pendingDirty).toBeNull();
    expect(compositor.getPerfStats()).toMatchObject({ fullComposites: 1, incrementalComposites: 0 });
  });

  it('never replays regionally for the effects-bypassed variant', () => {
    const document = paintDocument();
    const harness = makeHarness(document);
    const { compositor } = harness;
    (compositor as unknown as Record<string, unknown>).cachedVariant = 'effects-bypassed';

    compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 10, y: 10, w: 20, h: 20 });
    compositor.compositeVariant(document, 'effects-bypassed');

    expect(compositor.pendingDirty).toBeNull();
    expect(compositor.getPerfStats()).toMatchObject({ fullComposites: 1, incrementalComposites: 0 });
  });

  it('invalidates and restores scissor state when the replay throws', () => {
    const document = paintDocument();
    const harness = makeHarness(document);
    const { compositor, gl } = harness;
    compositor.renderLayerSequence = vi.fn(() => { throw new Error('replay failed'); });

    compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 10, y: 10, w: 20, h: 20 });
    expect(() => compositor.compositeVariant(document, 'full')).toThrow('replay failed');

    expect(gl.state().scissorEnabled).toBe(false);
    expect(compositor.regionReplayActive).toBe(false);
    // The failed replay may have written partial region texels: never serve them.
    expect(compositor.cachedRevision).toBe(-1);
    expect(compositor.pendingDirty).toBe('full');
  });
});

describe('scissor space-discipline helpers', () => {
  it('withScissorDisabled carves out layer-space work and restores on both paths', () => {
    const { compositor, gl } = makeHarness(paintDocument());

    gl.gl.enable(c.SCISSOR_TEST);
    const result = compositor.withScissorDisabled(() => {
      expect(gl.state().scissorEnabled).toBe(false);
      return 'ran';
    });
    expect(result).toBe('ran');
    expect(gl.state().scissorEnabled).toBe(true);

    expect(() => compositor.withScissorDisabled(() => { throw new Error('effects failed'); })).toThrow('effects failed');
    expect(gl.state().scissorEnabled).toBe(true);

    gl.gl.disable(c.SCISSOR_TEST);
    compositor.withScissorDisabled(() => {
      expect(gl.state().scissorEnabled).toBe(false);
    });
    expect(gl.state().scissorEnabled).toBe(false);
  });

  it('copyTexture keeps the scissor only while a region replay is active', () => {
    const { gl } = trackingGl();
    const compositor = Object.create(Compositor.prototype) as {
      gl: WebGL2RenderingContext;
      regionReplayActive: boolean;
      copyProgram: { use: ReturnType<typeof vi.fn>; setUniform: ReturnType<typeof vi.fn> };
      quad: { drawFullscreen: ReturnType<typeof vi.fn> };
      copyTexture: (source: Texture, destination: Texture) => void;
    };
    const seen: boolean[] = [];
    Reflect.set(compositor, 'gl', gl);
    compositor.copyProgram = { use: vi.fn(), setUniform: vi.fn() };
    compositor.quad = { drawFullscreen: vi.fn(() => { seen.push((gl as unknown as { isEnabled: (cap: number) => boolean }).isEnabled(c.SCISSOR_TEST)); }) };

    gl.enable(c.SCISSOR_TEST);
    compositor.regionReplayActive = true;
    compositor.copyTexture(fakeTexture('src'), fakeTexture('dst'));

    compositor.regionReplayActive = false;
    gl.enable(c.SCISSOR_TEST);
    compositor.copyTexture(fakeTexture('src'), fakeTexture('dst'));

    expect(seen).toEqual([true, false]);
  });
});

describe('lifecycle interactions', () => {
  it('ensureCompositeTargets keeps pending state on the fast path and drops it on reallocation', () => {
    const document = paintDocument();
    const { compositor, fbA } = makeHarness(document);
    const realEnsure = (Compositor.prototype as unknown as Record<string, unknown>).ensureCompositeTargets as (width: number, height: number) => void;
    compositor.ensureCompositeTargets = realEnsure;
    const created: FakeFramebuffer[] = [];
    const createSpy = vi.spyOn(Framebuffer, 'create').mockImplementation(() => {
      const fb = fakeFb('fresh-' + String(created.length), []);
      created.push(fb);
      return fb as unknown as Framebuffer;
    });

    try {
      compositor.bumpLayerSourceRevisionRegion('L', 'layer', { x: 0, y: 0, w: 4, h: 4 });
      (compositor as unknown as { ensureCompositeTargets: (w: number, h: number) => void }).ensureCompositeTargets(document.width, document.height);
      expect(compositor.pendingDirty).not.toBeNull(); // same-size fast path keeps the region

      (compositor as unknown as { ensureCompositeTargets: (w: number, h: number) => void }).ensureCompositeTargets(1024, 1024);
      expect(compositor.pendingDirty).toBeNull(); // fresh targets: pre-realloc regions are untrusted
      expect(compositor.cachedComposite).toBeNull();
      expect(fbA.destroy).toHaveBeenCalled();
    } finally {
      createSpy.mockRestore();
    }
  });

  it('runBenchmark still forces a full invalidate per iteration', () => {
    const document = paintDocument();
    const { compositor } = makeHarness(document);
    let invalidateCalls = 0;
    const realInvalidate = Compositor.prototype.invalidate;
    (compositor as unknown as Record<string, unknown>).invalidate = function invalidateSpy(this: unknown) {
      invalidateCalls += 1;
      realInvalidate.call(this as Compositor);
    };
    (compositor as unknown as Record<string, unknown>).composite = vi.fn(() => harnessResult);
    const harnessResult = {};

    const result = (compositor as unknown as { runBenchmark: (document: Document, iterations: number) => { iterations: number } }).runBenchmark(document, 3);

    expect(result.iterations).toBe(3);
    expect(invalidateCalls).toBe(4); // warmup + 3 measured iterations
    expect(compositor.pendingDirty).toBe('full');
  });
});

describe('renderComparison immutable-input identity', () => {
  function makeComparisonHarness() {
    const snapshot = { bind: vi.fn() };
    const compositeVariant = vi.fn((
      _document: Document,
      _variant: 'full' | 'effects-bypassed',
    ) => ({ texture: fakeTexture('comparison') }));
    const compositor = Object.create(Compositor.prototype) as {
      backdropGeneration: number;
      comparisonCaptureKey: string | null;
      comparisonCaptureSelection: Document['selection'];
      compositeVariant: typeof compositeVariant;
      contentGeneration: number;
      copyProgram: { setUniform: ReturnType<typeof vi.fn>; use: ReturnType<typeof vi.fn> };
      ensureComparisonSnapshot: ReturnType<typeof vi.fn>;
      gl: WebGL2RenderingContext;
      perf: ReturnType<typeof createPerfAccumulator>;
      present: ReturnType<typeof vi.fn>;
      presentComparisonOverlay: ReturnType<typeof vi.fn>;
      quad: { drawFullscreen: ReturnType<typeof vi.fn> };
      renderComparison: (
        nextDocument: Document,
        viewport: { panX: number; panY: number; zoom: number },
        canvasSize: { dpr: number; height: number; width: number },
        split: number,
      ) => void;
      sourceRevisions: Map<string, number>;
      syncSelection: ReturnType<typeof vi.fn>;
    };
    Reflect.set(compositor, 'gl', {
      drawingBufferHeight: 80,
      drawingBufferWidth: 100,
      FRAMEBUFFER: c.FRAMEBUFFER,
      READ_FRAMEBUFFER: 0x8ca8,
      TEXTURE_2D: c.TEXTURE_2D,
      bindFramebuffer: vi.fn(),
      copyTexSubImage2D: vi.fn(),
      viewport: vi.fn(),
    } as unknown as WebGL2RenderingContext);
    compositor.perf = createPerfAccumulator(8);
    compositor.contentGeneration = 0;
    compositor.backdropGeneration = 0;
    compositor.comparisonCaptureKey = null;
    compositor.comparisonCaptureSelection = null;
    compositor.sourceRevisions = new Map<string, number>();
    compositor.ensureComparisonSnapshot = vi.fn(() => snapshot);
    compositor.syncSelection = vi.fn();
    compositor.compositeVariant = compositeVariant;
    compositor.present = vi.fn();
    compositor.presentComparisonOverlay = vi.fn();
    compositor.copyProgram = { use: vi.fn(), setUniform: vi.fn() };
    compositor.quad = { drawFullscreen: vi.fn() };
    return { compositor, compositeVariant, snapshot };
  }

  it('composites both sides at full size for each new view, which is why a split pans on previews', () => {
    const document = paintDocument();
    const { compositor, compositeVariant } = makeComparisonHarness();
    for (let panX = 0; panX < 20; panX += 1) {
      compositor.renderComparison(document, { panX, panY: 0, zoom: 1 }, { dpr: 1, height: 80, width: 100 }, 0.5);
    }
    expect(compositeVariant).toHaveBeenCalledTimes(40);
  });

  it('recaptures Before for same-revision layer or selection previews', () => {
    const document = paintDocument();
    const { compositor, compositeVariant } = makeComparisonHarness();
    const viewport = { panX: 0, panY: 0, zoom: 1 };
    const canvasSize = { dpr: 1, height: 80, width: 100 };

    compositor.renderComparison(document, viewport, canvasSize, 0.5);
    compositor.renderComparison(document, viewport, canvasSize, 0.6);

    const layerPreview = {
      ...document,
      layers: document.layers.map((layer) => ({
        ...layer,
        offset: { x: layer.offset.x + 3, y: layer.offset.y },
      })),
    };
    compositor.renderComparison(layerPreview, viewport, canvasSize, 0.6);

    const selectionPreview = {
      ...layerPreview,
      selection: createFullSelection(document.width, document.height),
    };
    compositor.renderComparison(selectionPreview, viewport, canvasSize, 0.6);

    expect(compositeVariant.mock.calls.map(([, variant]) => variant)).toEqual([
      'effects-bypassed', 'full',
      'full',
      'effects-bypassed', 'full',
      'effects-bypassed', 'full',
    ]);
  });

  it('does not recomposite Before when only adjustment params or layer styles change', () => {
    const document = paintDocument();
    const { compositor, compositeVariant } = makeComparisonHarness();
    const viewport = { panX: 0, panY: 0, zoom: 1 };
    const canvasSize = { dpr: 1, height: 80, width: 100 };

    const withExposure = (exposure: number, revision: number): Document => ({
      ...document,
      revision,
      layers: document.layers.map((layer) => ({
        ...layer,
        effects: [{ ...createAdjustmentNode('exposure'), id: 'exp-1', params: { exposure, blackLevel: 0 } }],
      })),
    });

    compositor.renderComparison(withExposure(0.2, 1), viewport, canvasSize, 0.5);
    compositor.renderComparison(withExposure(0.5, -1), viewport, canvasSize, 0.5);
    compositor.renderComparison(withExposure(0.8, 2), viewport, canvasSize, 0.5);

    const withStyle: Document = {
      ...withExposure(0.8, 3),
      layers: withExposure(0.8, 3).layers.map((layer) => ({
        ...layer,
        styles: [createLayerStyle('drop-shadow')],
      })),
    };
    compositor.renderComparison(withStyle, viewport, canvasSize, 0.5);

    expect(compositeVariant.mock.calls.map(([, variant]) => variant)).toEqual([
      'effects-bypassed', 'full',
      'full',
      'full',
      'full',
    ]);
  });

  it('skips full composite when split is 1 (peek Before) and re-presents cached snapshot on repeat frames', () => {
    const document = paintDocument();
    const { compositor, compositeVariant } = makeComparisonHarness();
    const viewport = { panX: 0, panY: 0, zoom: 1 };
    const canvasSize = { dpr: 1, height: 80, width: 100 };

    compositor.renderComparison(document, viewport, canvasSize, 1);
    expect(compositeVariant.mock.calls.map(([, variant]) => variant)).toEqual(['effects-bypassed']);
    expect(compositor.presentComparisonOverlay).not.toHaveBeenCalled();
    expect(compositor.quad.drawFullscreen).not.toHaveBeenCalled();

    // Repeat frame at split = 1 re-presents cached snapshot directly without recompositing either side.
    compositor.renderComparison(document, viewport, canvasSize, 1);
    expect(compositeVariant.mock.calls.map(([, variant]) => variant)).toEqual(['effects-bypassed']);
    expect(compositor.presentComparisonOverlay).not.toHaveBeenCalled();
    expect(compositor.quad.drawFullscreen).toHaveBeenCalledTimes(1);
  });

  it('draws Before from the photo itself while panning, and composites it only when layers need it', () => {
    const base = paintDocument();
    const photo = {
      ...base.layers[0]!,
      effects: [{ ...createAdjustmentNode('exposure'), id: 'exp', params: { exposure: 0.4, blackLevel: 0 } }],
      styles: [createLayerStyle('drop-shadow')],
    };
    const grade = createAdjustmentLayer({
      id: 'grade', name: 'Grade', width: base.width, height: base.height, effects: [createAdjustmentNode('exposure')],
    });
    const views = [{ panX: 0, panY: 0, zoom: 1 }, { panX: 12, panY: -4, zoom: 1 }, { panX: 12, panY: -4, zoom: 2 }];
    const pan = (layers: Document['layers']) => {
      const { compositor, compositeVariant } = makeComparisonHarness();
      const texture = { width: base.width, height: base.height };
      const presentTexture = vi.fn();
      Object.assign(compositor, { resources: { getTexture: () => texture }, presentTexture });
      for (const view of views) compositor.renderComparison({ ...base, layers }, view, { dpr: 1, height: 80, width: 100 }, 0.5);
      return {
        before: compositeVariant.mock.calls.filter(([, variant]) => variant === 'effects-bypassed').length,
        direct: presentTexture.mock.calls.filter(([drawn]) => drawn === texture).length,
      };
    };

    expect(pan([photo, grade])).toEqual({ before: 0, direct: 3 });
    expect(pan([photo, { ...photo, id: 'hidden', visible: false }])).toEqual({ before: 0, direct: 3 });
    for (const layers of [
      [photo, { ...photo, id: 'second' }],
      [{ ...photo, opacity: 0.5 }],
      [{ ...photo, blendMode: 'multiply' as const }],
      [{ ...photo, hasMask: true, maskEnabled: true }],
      [{ ...photo, offset: { x: 1, y: 0 } }],
      [{ ...photo, rotation: 0.1 }],
      [{ ...photo, clipToBelow: true }],
    ]) expect(pan(layers)).toEqual({ before: 3, direct: 0 });
  });

  it('renderDraftComparison routes through askDraftRenderer without releasing draft resources and maps cropped split', () => {
    const document = paintDocument();
    const childRenderComparison = vi.fn();
    const child = { renderComparison: childRenderComparison } as unknown as Compositor;
    const preview = { ...document, width: 1600, height: 900 };
    const adjustedViewport = { panX: -200, panY: -100, zoom: 1 };
    const draftWindow = { cropped: true, fullHeight: 4000, fullWidth: 6000, height: 900, scale: 1, width: 1600, x: 2000, y: 1500 };

    const compositor = Object.create(Compositor.prototype) as {
      askDraftActive: boolean;
      askDraftDocument: Document | null;
      askDraftRenderer: Compositor | null;
      askDraftUseCount: number;
      finishAskDraft: ReturnType<typeof vi.fn>;
      perf: ReturnType<typeof createPerfAccumulator>;
      prepareAskDraft: ReturnType<typeof vi.fn>;
      releaseAskDraftResources: ReturnType<typeof vi.fn>;
      renderDraftComparison: (
        nextDocument: Document,
        viewport: { panX: number; panY: number; zoom: number },
        canvasSize: { dpr: number; height: number; width: number },
        split: number,
      ) => void;
    };
    compositor.perf = createPerfAccumulator(8);
    compositor.askDraftRenderer = child;
    compositor.askDraftDocument = preview;
    compositor.askDraftActive = true;
    compositor.askDraftUseCount = 0;
    compositor.prepareAskDraft = vi.fn(() => ({
      adjustedViewport,
      child,
      preview,
      scale: 1,
      window: draftWindow,
    }));
    compositor.finishAskDraft = vi.fn();
    compositor.releaseAskDraftResources = vi.fn();

    const viewport = { panX: -2200, panY: -1600, zoom: 1 };
    const canvasSize = { dpr: 1, height: 900, width: 1440 };

    compositor.renderDraftComparison(document, viewport, canvasSize, 0.5);

    expect(compositor.releaseAskDraftResources).not.toHaveBeenCalled();
    expect(compositor.prepareAskDraft).toHaveBeenCalledWith(document, viewport, canvasSize);
    expect(childRenderComparison).toHaveBeenCalledWith(preview, adjustedViewport, canvasSize, 0.625);
    expect(compositor.finishAskDraft).toHaveBeenCalledWith(document, preview, 1, draftWindow);
  });
});

describe('setBackdrop presentation state', () => {
  it('invalidates the comparison capture without invalidating document content', () => {
    const compositor = Object.create(Compositor.prototype) as {
      backdrop: readonly [number, number, number];
      backdropGeneration: number;
      contentGeneration: number;
      invalidateComparisonCapture: ReturnType<typeof vi.fn>;
      setBackdrop: (color: readonly [number, number, number]) => void;
    };
    compositor.backdrop = [0.1, 0.1, 0.1];
    compositor.backdropGeneration = 4;
    compositor.contentGeneration = 9;
    compositor.invalidateComparisonCapture = vi.fn();

    compositor.setBackdrop([0.1, 0.1, 0.1]);
    expect(compositor.backdropGeneration).toBe(4);
    expect(compositor.invalidateComparisonCapture).not.toHaveBeenCalled();

    compositor.setBackdrop([0.2, 0.2, 0.2]);
    expect(compositor.backdropGeneration).toBe(5);
    expect(compositor.contentGeneration).toBe(9);
    expect(compositor.invalidateComparisonCapture).toHaveBeenCalledOnce();
  });
});

describe('compositeDirtyRegion', () => {
  function doc(layers: Layer[], width = 1024, height = 768): Document {
    return createDocument({ name: 'plan-test', width, height, layers });
  }

  function edit(layerId: string, rect: RegionRect, kind: 'layer' | 'mask' = 'layer'): DrawableRegionEdit {
    return { layerId, kind, rect };
  }

  function raster(id: string, options: Partial<Parameters<typeof createRasterLayer>[0]> = {}): Layer {
    return createRasterLayer({ id, name: id, width: 1024, height: 768, ...options });
  }

  function withEffects(layer: Layer, types: string[], enabled = true): Layer {
    return {
      ...layer,
      effects: types.map((type) => ({ ...createAdjustmentNode(type as never), enabled })),
    };
  }

  describe('planIncrementalComposite — mapping and snapping', () => {
    it('snaps an identity-layer edit to the shared 256-px tile grid', () => {
      const document = doc([raster('L')]);
      const plan = planIncrementalComposite(document, [edit('L', { x: 300, y: 300, w: 50, h: 40 })]);

      expect(plan).toEqual({ mode: 'region', docRect: { x: 256, y: 256, w: 256, h: 256 } });
      expect(Object.isFrozen(plan)).toBe(true);
      expect(plan.mode === 'region' && Object.isFrozen(plan.docRect)).toBe(true);
    });

    it('agrees with tileRectsForDirtyRect for an interior integer rect (pad 0)', () => {
      const document = doc([raster('L')]);
      const rect = { x: 500, y: 130, w: 90, h: 200 };
      const plan = planIncrementalComposite(document, [edit('L', rect)]);

      // Interior rect, no effects: source expansion is exactly 1 texel + 1 doc px.
      const dirty = { x: rect.x - 2, y: rect.y - 2, w: rect.w + 4, h: rect.h + 4 };
      const tiles = tileRectsForDirtyRect(dirty, document.width, document.height);
      const x0 = Math.min(...tiles.map((tile) => tile.x));
      const y0 = Math.min(...tiles.map((tile) => tile.y));
      const x1 = Math.max(...tiles.map((tile) => tile.x + tile.width));
      const y1 = Math.max(...tiles.map((tile) => tile.y + tile.height));

      expect(plan).toEqual({ mode: 'region', docRect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
    });

    it('maps through the layer offset', () => {
      const document = doc([raster('L', { width: 200, height: 100, offset: { x: 500, y: 400 } })]);
      const plan = planIncrementalComposite(document, [edit('L', { x: 0, y: 0, w: 10, h: 10 })]);

      expect(plan.mode).toBe('region');

      if (plan.mode === 'region') {
        expect(plan.docRect.x % 256).toBe(0);
        expect(plan.docRect.y % 256).toBe(0);
        // Contains the offset edit (500..510, 400..410).
        expect(plan.docRect.x).toBeLessThanOrEqual(498);
        expect(plan.docRect.y).toBeLessThanOrEqual(398);
        expect(plan.docRect.x + plan.docRect.w).toBeGreaterThanOrEqual(512);
        expect(plan.docRect.y + plan.docRect.h).toBeGreaterThanOrEqual(411);
      }
    });

    it('maps a 90-degree rotated layer through the display transform', () => {
      const layer = { ...raster('L', { width: 200, height: 100 }), rotation: Math.PI / 2 };
      const document = doc([layer]);
      const plan = planIncrementalComposite(document, [edit('L', { x: 0, y: 0, w: 200, h: 100 })]);

      // Rotated AABB is [50,150]x[-50,150]; snapped bounding tile rect is one tile.
      expect(plan).toEqual({ mode: 'region', docRect: { x: 0, y: 0, w: 256, h: 256 } });
    });

    it('scales source-space pads through a display upscale (4x)', () => {
      // Source 100x100 displayed at 400x400: an edit plus its blur pad must map 4x wider.
      const base = raster('L', { width: 400, height: 400, sourceSize: { w: 100, h: 100 } });
      const blurred = withEffects(base, ['gaussian-blur']);
      blurred.effects[0]!.params = { ...blurred.effects[0]!.params, stdDevX: 5, stdDevY: 5 };
      const document = doc([blurred]);
      const plan = planIncrementalComposite(document, [edit('L', { x: 50, y: 50, w: 2, h: 2 })]);

      expect(plan.mode).toBe('region');

      if (plan.mode === 'region') {
        // pad(sigma 5) = half 16 + 1 (+1 texel bleed) = 18 source px -> 32..70 source -> 128..280 doc.
        expect(plan.docRect.x).toBeLessThanOrEqual(128);
        expect(plan.docRect.x + plan.docRect.w).toBeGreaterThanOrEqual(280);
      }
    });

    it('maps a quad layer through its forward homography', () => {
      const quadLayer: Layer = {
        ...raster('L', { width: 100, height: 100 }),
        quad: {
          corners: [
            { x: 300, y: 300 },
            { x: 500, y: 320 },
            { x: 490, y: 500 },
            { x: 310, y: 480 },
          ],
        },
      };
      const document = doc([quadLayer]);
      const plan = planIncrementalComposite(document, [edit('L', { x: 0, y: 0, w: 100, h: 100 })]);

      // Full-source edit maps onto the quad; AABB [300,500]x[300,500] snaps to one tile.
      expect(plan).toEqual({ mode: 'region', docRect: { x: 256, y: 256, w: 256, h: 256 } });
    });

    it('unions multi-layer edits before snapping', () => {
      const document = doc([raster('A'), raster('B', { width: 128, height: 128, offset: { x: 300, y: 40 } })]);
      const plan = planIncrementalComposite(document, [
        edit('A', { x: 4, y: 4, w: 8, h: 8 }),
        edit('B', { x: 0, y: 0, w: 8, h: 8 }),
      ]);

      // A covers ~2..14 and B ~298..310 in doc x: the union spans two tile columns.
      expect(plan).toEqual({ mode: 'region', docRect: { x: 0, y: 0, w: 512, h: 256 } });
    });

    it('skips a mask edit past the effect stack pad (masks apply after effects)', () => {
      const base = raster('L');
      const heavy = withEffects(base, ['gaussian-blur']);
      heavy.effects[0]!.params = { ...heavy.effects[0]!.params, stdDevX: 100, stdDevY: 100 };
      const document = doc([heavy]);
      const rect = { x: 0, y: 0, w: 8, h: 8 };

      const maskPlan = planIncrementalComposite(document, [edit('L', rect, 'mask')]);
      const layerPlan = planIncrementalComposite(document, [edit('L', rect, 'layer')]);

      expect(maskPlan).toEqual({ mode: 'region', docRect: { x: 0, y: 0, w: 256, h: 256 } });
      expect(layerPlan.mode).toBe('region');

      if (layerPlan.mode === 'region') {
        expect(layerPlan.docRect.w).toBeGreaterThan(256); // sigma-100 pyramid reach expands the union
      }
    });

    it('includes a feathered mask edit’s reach across a tile boundary', () => {
      const layer = { ...raster('L'), hasMask: true, maskProperties: { inverted: true, feather: 24 } };
      const document = doc([layer]);
      const rect = { x: 264, y: 380, w: 14, h: 14 };

      expect(planIncrementalComposite(document, [edit('L', rect, 'mask')])).toEqual({
        mode: 'region', docRect: { x: 0, y: 256, w: 512, h: 256 },
      });
      expect(planIncrementalComposite(document, [edit('L', rect)])).toEqual({
        mode: 'region', docRect: { x: 256, y: 256, w: 256, h: 256 },
      });
    });

    it('recomposites fully when the painted mask moves independently of its layer', () => {
      const layer = { ...raster('L'), hasMask: true, maskProperties: { offset: { x: 285, y: 0 } } };
      const document = doc([layer]);
      const rect = { x: 12, y: 380, w: 14, h: 14 };

      expect(planIncrementalComposite(document, [edit('L', rect, 'mask')]).mode).toBe('full');
      expect(planIncrementalComposite(document, [edit('L', rect)]).mode).toBe('region');
    });

    it('admits an invisible edited layer (replay redraws identically)', () => {
      const document = doc([raster('bg'), { ...raster('L'), visible: false }]);
      const plan = planIncrementalComposite(document, [edit('L', { x: 10, y: 10, w: 4, h: 4 })]);

      expect(plan.mode).toBe('region');
    });

    it('ignores disabled effects on the edited layer', () => {
      const layer = withEffects(raster('L'), ['polar-coords'], false);
      const document = doc([layer]);
      const plan = planIncrementalComposite(document, [edit('L', { x: 10, y: 10, w: 4, h: 4 })]);

      expect(plan.mode).toBe('region');
    });
  });

  describe('planIncrementalComposite — bail ladder', () => {
    const smallEdit = (id = 'L') => [edit(id, { x: 10, y: 10, w: 4, h: 4 })];

    it('bails layer-missing for an unknown edit target', () => {
      const plan = planIncrementalComposite(doc([raster('L')]), smallEdit('ghost'));
      expect(plan).toEqual({ mode: 'full', reason: 'layer-missing' });
    });

    it('bails own-spatial-unbounded when the edited stack has a warp op', () => {
      const document = doc([withEffects(raster('L'), ['curves', 'polar-coords'])]);
      expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'own-spatial-unbounded' });
    });

    it('bails styles-active for any drawn layer with an enabled style', () => {
      const styled = { ...raster('S', { width: 64, height: 64 }), styles: [createLayerStyle('drop-shadow')] };
      const document = doc([styled, raster('L')]);
      expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'styles-active' });
    });

    it('bails ancestor-group-effects for an edited layer inside an effected group', () => {
      const group = withEffects(createGroupLayer({ id: 'G', name: 'G', width: 1024, height: 768, blendMode: 'normal' }), ['gaussian-blur']);
      const child = raster('L', { parentId: 'G' });
      const document = doc([group, child]);
      expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'ancestor-group-effects' });
    });

    it('bails ancestor-group-effects even for a NON-ancestor effected group (cold-LRU poisoning guard)', () => {
      const group = withEffects(createGroupLayer({ id: 'G', name: 'G', width: 1024, height: 768, blendMode: 'normal' }), ['gaussian-blur']);
      const inGroup = raster('other', { parentId: 'G' });
      const document = doc([group, inGroup, raster('L')]);
      expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'ancestor-group-effects' });
    });

    it('admits a group with no enabled effects (pass-through and isolated alike)', () => {
      const passThrough = createGroupLayer({ id: 'G', name: 'G', width: 1024, height: 768 });
      const isolated = createGroupLayer({ id: 'H', name: 'H', width: 1024, height: 768, blendMode: 'normal' });
      const document = doc([passThrough, raster('a', { parentId: 'G' }), isolated, raster('b', { parentId: 'H' }), raster('L')]);
      expect(planIncrementalComposite(document, smallEdit()).mode).toBe('region');
    });

    it('bails backdrop-spatial-adjustment for a spatial adjustment layer anywhere in the drawn graph', () => {
      const above = createAdjustmentLayer({ id: 'adj', name: 'adj', width: 1024, height: 768, effects: [createAdjustmentNode('gaussian-blur')] });
      const document = doc([raster('L'), above]);
      expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'backdrop-spatial-adjustment' });

      // Below the edited layer is equally inadmissible (out-of-region texels are not the node's backdrop).
      const below = doc([above, raster('L')]);
      expect(planIncrementalComposite(below, smallEdit())).toEqual({ mode: 'full', reason: 'backdrop-spatial-adjustment' });
    });

    it('admits pointwise adjustment layers', () => {
      const curves = createAdjustmentLayer({ id: 'adj', name: 'adj', width: 1024, height: 768, effects: [createAdjustmentNode('curves')] });
      const document = doc([raster('L'), curves]);
      expect(planIncrementalComposite(document, smallEdit()).mode).toBe('region');
    });

    it('ignores an invisible spatial adjustment layer', () => {
      const hidden = { ...createAdjustmentLayer({ id: 'adj', name: 'adj', width: 1024, height: 768, effects: [createAdjustmentNode('gaussian-blur')] }), visible: false };
      const document = doc([raster('L'), hidden]);
      expect(planIncrementalComposite(document, smallEdit()).mode).toBe('region');
    });

    it('admits clipping runs', () => {
      const base = raster('base', { width: 256, height: 256, offset: { x: 100, y: 100 } });
      const clipped = { ...raster('c', { width: 256, height: 256, offset: { x: 100, y: 100 } }), clipToBelow: true };
      const document = doc([base, clipped, raster('L')]);
      expect(planIncrementalComposite(document, smallEdit()).mode).toBe('region');
    });

    it('scans clipped members of a run', () => {
      const base = raster('base');
      const clipped = { ...raster('c'), clipToBelow: true, styles: [createLayerStyle('outer-glow')] };
      const document = doc([base, clipped, raster('L')]);
      expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'styles-active' });
    });

    it('bails area-over-threshold above the ratio and admits at it', () => {
      const wide = doc([raster('L', { width: 1024, height: 256 })], 1024, 256);
      const half = planIncrementalComposite(wide, [edit('L', { x: 2, y: 2, w: 400, h: 200 })]);
      const over = planIncrementalComposite(wide, [edit('L', { x: 2, y: 2, w: 700, h: 200 })]);

      // 512x256 = exactly half the 1024x256 document — NOT over the threshold.
      expect(INCREMENTAL_FULL_BAIL_RATIO).toBe(0.5);
      expect(half).toEqual({ mode: 'region', docRect: { x: 0, y: 0, w: 512, h: 256 } });
      expect(over).toEqual({ mode: 'full', reason: 'area-over-threshold' });
    });

    it('bails unsupported-construct for empty and over-cap edit lists', () => {
      const document = doc([raster('L')]);
      expect(planIncrementalComposite(document, [])).toEqual({ mode: 'full', reason: 'unsupported-construct' });

      const flood = Array.from({ length: MAX_TRACKED_REGION_EDITS + 1 }, () => edit('L', { x: 1, y: 1, w: 2, h: 2 }));
      expect(planIncrementalComposite(document, flood)).toEqual({ mode: 'full', reason: 'unsupported-construct' });
    });

    it('bails unsupported-construct for non-raster edit targets', () => {
      const group = createGroupLayer({ id: 'G', name: 'G', width: 1024, height: 768, hasMask: true });
      const document = doc([group, raster('L', { parentId: 'G' })]);
      expect(planIncrementalComposite(document, [edit('G', { x: 0, y: 0, w: 4, h: 4 }, 'mask')])).toEqual({ mode: 'full', reason: 'unsupported-construct' });
    });

    it('bails unsupported-construct for transient negative preview revisions', () => {
      const document = { ...doc([raster('L')]), revision: -3 };
      expect(planIncrementalComposite(document, smallEdit())).toEqual({ mode: 'full', reason: 'unsupported-construct' });
    });

    it('bails unsupported-construct when every edit is degenerate or off-document', () => {
      const document = doc([raster('L')]);
      expect(planIncrementalComposite(document, [edit('L', { x: 5, y: 5, w: 0, h: 10 })])).toEqual({ mode: 'full', reason: 'unsupported-construct' });
      expect(planIncrementalComposite(document, [edit('L', { x: Number.NaN, y: 0, w: 4, h: 4 })])).toEqual({ mode: 'full', reason: 'unsupported-construct' });

      const offCanvas = doc([raster('Far', { width: 64, height: 64, offset: { x: 5000, y: 5000 } }), raster('L')]);
      expect(planIncrementalComposite(offCanvas, [edit('Far', { x: 0, y: 0, w: 8, h: 8 })])).toEqual({ mode: 'full', reason: 'unsupported-construct' });
    });
  });

  describe('unionDirtyState', () => {
    it('merges same-key edits into one growing rect (a stroke stays one edit)', () => {
      let state = unionDirtyState(null, edit('L', { x: 10, y: 10, w: 5, h: 5 }));
      state = unionDirtyState(state, edit('L', { x: 30, y: 12, w: 5, h: 5 }));

      expect(state.edits).toHaveLength(1);
      expect(state.edits[0]!.rect).toEqual({ x: 10, y: 10, w: 25, h: 7 });
    });

    it('keeps layer and mask edits of the same layer distinct', () => {
      let state = unionDirtyState(null, edit('L', { x: 0, y: 0, w: 4, h: 4 }, 'layer'));
      state = unionDirtyState(state, edit('L', { x: 8, y: 8, w: 4, h: 4 }, 'mask'));

      expect(state.edits).toHaveLength(2);
    });

    it('freezes the state, the edits, and the rects', () => {
      const state = unionDirtyState(null, edit('L', { x: 0, y: 0, w: 4, h: 4 }));

      expect(Object.isFrozen(state)).toBe(true);
      expect(Object.isFrozen(state.edits)).toBe(true);
      expect(Object.isFrozen(state.edits[0])).toBe(true);
      expect(Object.isFrozen(state.edits[0]!.rect)).toBe(true);
    });
  });
});

describe('groupCompositing', () => {
  const createAdjustmentNode = createAdjustmentNode2;
  describe('passThroughGroupEligibility', () => {
    it('allows plain pass-through groups to blend children against the outer backdrop', () => {
      const group = createGroupLayer({ name: 'Group', width: 10, height: 10, blendMode: 'pass-through' });

      expect(passThroughGroupEligibility(group)).toEqual({ eligible: true, reason: 'pass-through' });
    });

    it('rejects non-groups and non-pass-through groups', () => {
      expect(passThroughGroupEligibility(createRasterLayer({ name: 'Layer', width: 10, height: 10 })).reason).toBe('not-group');
      expect(passThroughGroupEligibility(createGroupLayer({
        name: 'Group',
        width: 10,
        height: 10,
        blendMode: 'normal',
      })).reason).toBe('not-pass-through');
    });

    it('isolates a pass-through group that carries Blend If', () => {
      // A pass-through group never materializes its own composited result, and Blend If needs one to
      // test against the backdrop. Without isolation the property would silently do nothing.
      const group = createGroupLayer({
        name: 'Blend If',
        width: 10,
        height: 10,
        blendMode: 'pass-through',
        blendIf: {
          channel: 'gray',
          thisLayer: { blackFull: 32, blackFade: 96, whiteFade: 255, whiteFull: 255 },
          underlying: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
        },
      });

      expect(passThroughGroupEligibility(group)).toEqual({ eligible: false, reason: 'has-blend-if' });
      expect(passThroughGroupIsolationReasons(group)).toContain('has-blend-if');
    });

    it('does not isolate for a fully open Blend If', () => {
      // An open range is the absence of the feature. Isolating for it would cost a full offscreen
      // pass and change how children blend, for a property that changes nothing.
      const group = createGroupLayer({
        name: 'Open',
        width: 10,
        height: 10,
        blendMode: 'pass-through',
        blendIf: DEFAULT_BLEND_IF,
      });

      expect(passThroughGroupEligibility(group)).toEqual({ eligible: true, reason: 'pass-through' });
    });

    it('keeps aggregate group modifiers on the isolated compositing path', () => {
      expect(passThroughGroupEligibility(createGroupLayer({
        name: 'Opacity',
        width: 10,
        height: 10,
        blendMode: 'pass-through',
        opacity: 0.5,
      })).reason).toBe('has-opacity');

      expect(passThroughGroupEligibility(createGroupLayer({
        name: 'Mask',
        width: 10,
        height: 10,
        blendMode: 'pass-through',
        hasMask: true,
        maskEnabled: true,
      })).reason).toBe('has-mask');

      const effectGroup = createGroupLayer({ name: 'Effect', width: 10, height: 10, blendMode: 'pass-through' });
      effectGroup.effects = [createAdjustmentNode('brightness-contrast')];
      expect(passThroughGroupEligibility(effectGroup).reason).toBe('has-effects');

      const styleGroup = createGroupLayer({ name: 'Style', width: 10, height: 10, blendMode: 'pass-through' });
      styleGroup.styles = [createLayerStyle('drop-shadow')];
      expect(passThroughGroupEligibility(styleGroup).reason).toBe('has-styles');
    });

    it('keeps transformed pass-through groups on the isolated path', () => {
      expect(passThroughGroupEligibility(createGroupLayer({
        name: 'Rotated',
        width: 10,
        height: 10,
        blendMode: 'pass-through',
        rotation: 0.5,
      })).reason).toBe('has-transform');
    });

    it('reports every aggregate modifier that isolates pass-through output', () => {
      const group = createGroupLayer({
        name: 'Modified',
        width: 10,
        height: 10,
        blendMode: 'pass-through',
        hasMask: true,
        maskEnabled: true,
        opacity: 0.75,
      });
      group.effects = [createAdjustmentNode('brightness-contrast')];
      group.styles = [createLayerStyle('drop-shadow')];
      group.offset = { x: 2, y: 0 };

      expect(passThroughGroupIsolationReasons(group)).toEqual([
        'has-opacity',
        'has-mask',
        'has-effects',
        'has-styles',
        'has-transform',
      ]);
    });

    it('does not report isolation reasons for disabled masks or non-pass-through stacks', () => {
      expect(passThroughGroupIsolationReasons(createGroupLayer({
        name: 'Mask off',
        width: 10,
        height: 10,
        blendMode: 'pass-through',
        hasMask: true,
        maskEnabled: false,
      }))).toEqual([]);
      expect(passThroughGroupIsolationReasons(createGroupLayer({
        name: 'Normal',
        width: 10,
        height: 10,
        blendMode: 'normal',
      }))).toEqual([]);
      expect(passThroughGroupIsolationReasons(createRasterLayer({
        name: 'Pixels',
        width: 10,
        height: 10,
      }))).toEqual([]);
    });
  });
});

describe('Compositor.layerQuad', () => {
const GL_NEAREST = 0x2600;
const GL_LINEAR = 0x2601;

const KEYSTONE = {
  corners: [{ x: 60, y: 0 }, { x: 140, y: 0 }, { x: 200, y: 80 }, { x: 0, y: 80 }],
} as unknown as LayerQuad;

function texture(width: number, height: number) {
  return {
    bind: vi.fn(),
    setFilter: vi.fn(),
    width,
    height,
  } as unknown as Texture & { setFilter: ReturnType<typeof vi.fn> };
}

interface DrawHarness {
  gl: { LINEAR: number; NEAREST: number };
  compositeProgram: { setUniform: ReturnType<typeof vi.fn>; use: ReturnType<typeof vi.fn> };
  quad: { drawFullscreen: ReturnType<typeof vi.fn> };
  resources: { getMask: ReturnType<typeof vi.fn> };
  homographyScratch: Float32Array;
  drawTextureLayer: (
    base: unknown,
    target: unknown,
    layerTexture: Texture,
    layer: Layer,
    document: unknown,
    layerIsDocument: boolean,
    clipBase: Texture | null,
  ) => boolean;
}

function drawHarness(): DrawHarness {
  const compositor = Object.create(Compositor.prototype) as DrawHarness;
  Reflect.set(compositor, 'gl', { LINEAR: GL_LINEAR, NEAREST: GL_NEAREST });
  compositor.compositeProgram = { setUniform: vi.fn(), use: vi.fn() };
  compositor.quad = { drawFullscreen: vi.fn() };
  compositor.resources = { getMask: vi.fn(() => null) };
  compositor.homographyScratch = new Float32Array(9);
  Reflect.set(compositor, 'resizingLayerIds', []);
  return compositor;
}

function draw(compositor: DrawHarness, layer: Layer, layerTexture: Texture, layerIsDocument = false): void {
  const base = { texture: { bind: vi.fn() }, bind: vi.fn() };
  const target = { bind: vi.fn() };
  compositor.drawTextureLayer(base, target, layerTexture, layer, { width: 200, height: 120 }, layerIsDocument, null);
}

function uniform(compositor: DrawHarness, name: string): unknown {
  const call = compositor.compositeProgram.setUniform.mock.calls.filter(([key]) => key === name).pop();
  return call ? call[1] : undefined;
}

function uniformNames(compositor: DrawHarness): string[] {
  return compositor.compositeProgram.setUniform.mock.calls.map(([name]) => name as string);
}

describe('Compositor.drawTextureLayer without a quad', () => {
  /**
   * The ADR 0012 fast-path pin. A quad-less layer must reach the GPU through the
   * pre-quad branch: the flag off, no matrix uploaded, and the filtering choice
   * decided by rotation/scale exactly as before. This is the unit-level stand-in
   * for the visual byte-identity check.
   */
  it('leaves the homography off and uploads no matrix', () => {
    const compositor = drawHarness();
    const layer = createRasterLayer({ name: 'Plain', width: 200, height: 80 });

    draw(compositor, layer, texture(200, 80));

    expect(uniform(compositor, 'uUseHomography')).toEqual({ kind: 'int', value: 0 });
    expect(uniformNames(compositor)).not.toContain('uInverseHomography');
    expect(uniform(compositor, 'uLayerOffset')).toEqual([0, 0]);
    expect(uniform(compositor, 'uLayerSize')).toEqual([200, 80]);
    expect(uniform(compositor, 'uLayerRotation')).toBe(0);
  });

  it('keeps the quad-free uniform sequence explicit, including inactive sampler bindings', () => {
    const compositor = drawHarness();
    draw(compositor, createRasterLayer({ name: 'Plain', width: 200, height: 80 }), texture(200, 80));

    expect(uniformNames(compositor)).toEqual([
      'uBase', 'uLayer', 'uDocumentSize', 'uLayerOffset', 'uLayerSize', 'uLayerRotation',
      'uUseHomography', 'uPremultiplied',
      'uOpacity', 'uLayerIsDocument', 'uFIndex', 'uBlendSpace', 'uCompositeAtop',
      'uLegacyComposite', 'uClampBlend', 'uHasBlendIf', 'uMask', 'uHasMask', 'uClipBase', 'uHasClipBase',
    ]);
  });

  it('sets only the Blend If enable flag for a layer with no Blend If, and the stops when it has one', () => {
    const off = drawHarness();
    draw(off, createRasterLayer({ name: 'Plain', width: 200, height: 80 }), texture(200, 80));
    expect(uniform(off, 'uHasBlendIf')).toEqual({ kind: 'int', value: 0 });
    expect(uniformNames(off)).not.toContain('uBlendIfThis');
    expect(uniformNames(off)).not.toContain('uBlendIfUnder');
    expect(uniformNames(off)).not.toContain('uBlendIfChannel');

    // An open range is the same as no Blend If: it must stay on the cheap branch.
    const open = drawHarness();
    draw(
      open,
      { ...createRasterLayer({ name: 'Open', width: 200, height: 80 }), blendIf: DEFAULT_BLEND_IF },
      texture(200, 80),
    );
    expect(uniform(open, 'uHasBlendIf')).toEqual({ kind: 'int', value: 0 });
    expect(uniformNames(open)).not.toContain('uBlendIfThis');

    const on = drawHarness();
    draw(
      on,
      {
        ...createRasterLayer({ name: 'Blend If', width: 200, height: 80 }),
        blendIf: {
          channel: 'blue',
          thisLayer: { blackFull: 0, blackFade: 0, whiteFade: 128, whiteFull: 255 },
          underlying: OPEN_BLEND_IF_RANGE,
        },
      },
      texture(200, 80),
    );
    expect(uniform(on, 'uHasBlendIf')).toEqual({ kind: 'int', value: 1 });
    expect(uniform(on, 'uBlendIfChannel')).toEqual({ kind: 'int', value: 3 });
    expect(uniform(on, 'uBlendIfThis')).toEqual([0, 0, 128 / 255, 1]);
    expect(uniform(on, 'uBlendIfUnder')).toEqual([0, 0, 1, 1]);
  });

  it('keeps the filtering switch driven by rotation and scale alone', () => {
    const untransformed = drawHarness();
    const nearest = texture(200, 80);
    draw(untransformed, createRasterLayer({ name: 'Plain', width: 200, height: 80 }), nearest);
    expect(nearest.setFilter).toHaveBeenCalledWith(GL_NEAREST);

    const rotated = drawHarness();
    const linear = texture(200, 80);
    draw(rotated, createRasterLayer({ name: 'Rotated', width: 200, height: 80, rotation: 0.4 }), linear);
    expect(linear.setFilter).toHaveBeenCalledWith(GL_LINEAR);

    const scaled = drawHarness();
    const scaledTexture = texture(400, 160);
    draw(scaled, createRasterLayer({ name: 'Scaled', width: 200, height: 80 }), scaledTexture);
    expect(scaledTexture.setFilter).toHaveBeenCalledWith(GL_LINEAR);
  });
});

describe('Compositor.drawTextureLayer with a quad', () => {
  it('finishes mask filter mutations before binding the final sampler units', () => {
    const compositor = drawHarness();
    const calls: string[] = [];
    const base = {
      texture: { bind: vi.fn((unit: number) => calls.push(`base-bind-${unit.toString()}`)) },
    };
    const target = { bind: vi.fn() };
    const layerTexture = {
      bind: vi.fn((unit: number) => calls.push(`layer-bind-${unit.toString()}`)),
      setFilter: vi.fn(() => calls.push('layer-filter')),
      width: 200,
      height: 80,
    } as unknown as Texture;
    const mask = {
      bind: vi.fn((unit: number) => calls.push(`mask-bind-${unit.toString()}`)),
      setFilter: vi.fn(() => calls.push('mask-filter')),
    } as unknown as Texture;
    const layer = {
      ...createRasterLayer({ name: 'Masked warp', width: 200, height: 80, hasMask: true, maskEnabled: true }),
      quad: KEYSTONE,
    };
    compositor.resources.getMask.mockReturnValue(mask);

    compositor.drawTextureLayer(
      base,
      target,
      layerTexture,
      layer,
      { width: 200, height: 120 },
      false,
      null,
    );

    expect(calls).toEqual([
      'layer-filter',
      'mask-filter',
      'base-bind-0',
      'layer-bind-1',
      'mask-bind-2',
      // After the draw both textures return to NEAREST so later paint passes read exact texels.
      'layer-filter',
      'mask-filter',
    ]);
  });

  it('uploads the inverse homography in column-major order and takes the projective branch', () => {
    const compositor = drawHarness();
    const layer = { ...createRasterLayer({ name: 'Warped', width: 200, height: 80 }), quad: KEYSTONE };
    const layerTexture = texture(200, 80);

    draw(compositor, layer, layerTexture);

    expect(uniform(compositor, 'uUseHomography')).toEqual({ kind: 'int', value: 1 });
    const uploaded = uniform(compositor, 'uInverseHomography');
    expect(uploaded).toBeInstanceOf(Float32Array);

    const forward = homographyFromRect(200, 80, KEYSTONE.corners as QuadCorners);
    const inverse = invertHomography(forward!)!;
    const expected = new Float32Array([
      inverse[0], inverse[3], inverse[6],
      inverse[1], inverse[4], inverse[7],
      inverse[2], inverse[5], inverse[8],
    ]);
    expect(Array.from(uploaded as Float32Array)).toEqual(Array.from(expected));

    // A projective warp always resamples, so it must force bilinear.
    expect(layerTexture.setFilter).toHaveBeenCalledWith(GL_LINEAR);
  });

  it('reuses one scratch buffer instead of allocating per draw', () => {
    const compositor = drawHarness();
    const layer = { ...createRasterLayer({ name: 'Warped', width: 200, height: 80 }), quad: KEYSTONE };

    draw(compositor, layer, texture(200, 80));
    draw(compositor, layer, texture(200, 80));

    const uploads = compositor.compositeProgram.setUniform.mock.calls
      .filter(([name]) => name === 'uInverseHomography')
      .map(([, value]) => value);
    expect(uploads).toHaveLength(2);
    expect(uploads[0]).toBe(compositor.homographyScratch);
    expect(uploads[1]).toBe(compositor.homographyScratch);
  });

  it('ignores a degenerate quad and falls back to the affine branch', () => {
    const compositor = drawHarness();
    const bowtie = { corners: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 0, y: 80 }, { x: 200, y: 80 }] } as unknown as LayerQuad;
    const layer = { ...createRasterLayer({ name: 'Broken', width: 200, height: 80 }), quad: bowtie };

    draw(compositor, layer, texture(200, 80));

    expect(uniform(compositor, 'uUseHomography')).toEqual({ kind: 'int', value: 0 });
    expect(uniformNames(compositor)).not.toContain('uInverseHomography');
  });

  it('never takes the projective branch on a document-space draw, quad or not', () => {
    const compositor = drawHarness();
    const group = { ...createGroupLayer({ name: 'Group', width: 200, height: 80 }), quad: KEYSTONE };

    draw(compositor, group as Layer, texture(200, 120), true);

    expect(uniform(compositor, 'uUseHomography')).toEqual({ kind: 'int', value: 0 });
    expect(uniform(compositor, 'uLayerIsDocument')).toEqual({ kind: 'int', value: 1 });
    expect(uniformNames(compositor)).not.toContain('uInverseHomography');
  });
});

describe('Compositor.selectionClip', () => {
  interface ClipHarness {
    resources: { getSelectionTexture: ReturnType<typeof vi.fn> };
    selectionClip: (document: unknown, layer: Layer, layerIsDocument: boolean) => {
      layerHomography: readonly number[] | null;
      cacheKey: string;
    } | null;
  }

  function clipHarness(): ClipHarness {
    const compositor = Object.create(Compositor.prototype) as ClipHarness;
    compositor.resources = { getSelectionTexture: vi.fn(() => ({ bind: vi.fn() })) };
    return compositor;
  }

  const document = { width: 200, height: 120, selection: { id: 'sel-1' } };

  it('carries no homography for a quad-less layer and keeps its cache key affine', () => {
    const compositor = clipHarness();
    const clip = compositor.selectionClip(document, createRasterLayer({ name: 'Plain', width: 200, height: 80 }), false);

    expect(clip?.layerHomography).toBeNull();
    expect(clip?.cacheKey.endsWith(':affine')).toBe(true);
  });

  it('normalizes the quad map by the source-pixel rect, not the display rect', () => {
    const compositor = clipHarness();
    const layer = {
      ...createRasterLayer({ name: 'Warped', width: 200, height: 80, sourceSize: { w: 400, h: 160 } }),
      quad: KEYSTONE,
    };

    const clip = compositor.selectionClip(document, layer, false);

    expect(clip?.layerHomography).toEqual(homographyFromRect(400, 160, KEYSTONE.corners as QuadCorners));
    expect(clip?.cacheKey.endsWith(':affine')).toBe(false);
  });

  it('drops the quad on a document-space draw', () => {
    const compositor = clipHarness();
    const group = { ...createGroupLayer({ name: 'Group', width: 200, height: 80 }), quad: KEYSTONE };

    expect(compositor.selectionClip(document, group as Layer, true)?.layerHomography).toBeNull();
  });
});
});
