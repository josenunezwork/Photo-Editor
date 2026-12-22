import { describe, expect, it, vi } from 'vitest';

import { createPerfAccumulator } from '@/lib/platform/perfStats';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createLayerStyle, createRasterLayer, type Layer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';

import { Compositor } from './Compositor';
import { createAdjustmentNode } from './ops/registry';
import { Framebuffer } from './gl/framebuffer';
import type { Texture } from './gl/texture';
import type { DocDirtyState } from './compositeDirtyRegion';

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
