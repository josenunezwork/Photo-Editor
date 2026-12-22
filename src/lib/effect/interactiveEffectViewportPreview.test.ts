import { describe, expect, it } from 'vitest';

import { Compositor } from '@/engine/Compositor';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createLayerStyle, createRasterLayer, OPEN_BLEND_IF_RANGE } from '@/model/Layer';

import {
  createInteractiveEffectPreviewTracker,
  stepInteractiveEffectPreview,
  usesUnsettledHoverViewportPreview,
} from './interactiveEffectViewportPreview';

function createCountingMockWebGL2(width = 1440, height = 900) {
  const counters = { draws: 0, shadedPixels: 0 };
  const resetCounters = () => {
    counters.draws = 0;
    counters.shadedPixels = 0;
  };
  let nextId = 1;
  let activeUnit = 0;
  const boundTextures = new Map<number, { width: number; height: number } | null>();
  let viewportRect: [number, number, number, number] = [0, 0, width, height];
  let scissorEnabled = false;
  let scissorRect: [number, number, number, number] = [0, 0, 0, 0];

  const GL = {
    ARRAY_BUFFER: 0x8892,
    ACTIVE_TEXTURE: 0x84e0,
    BLEND: 0x0be2,
    CLAMP_TO_EDGE: 0x812f,
    COLOR_ATTACHMENT0: 0x8ce0,
    COLOR_BUFFER_BIT: 0x4000,
    COMPILE_STATUS: 0x8b81,
    CURRENT_PROGRAM: 0x8b8d,
    DEPTH_TEST: 0x0b71,
    FLOAT: 0x1406,
    FRAGMENT_SHADER: 0x8b30,
    FRAMEBUFFER: 0x8d40,
    FRAMEBUFFER_BINDING: 0x8ca6,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    HALF_FLOAT: 0x140b,
    LINEAR: 0x2601,
    LINK_STATUS: 0x8b82,
    MAX_TEXTURE_SIZE: 0x0d33,
    NEAREST: 0x2600,
    NO_ERROR: 0,
    NONE: 0,
    R16F: 0x822d,
    R8: 0x8229,
    READ_FRAMEBUFFER: 0x8ca8,
    RED: 0x1903,
    RGBA: 0x1908,
    RGBA16F: 0x881a,
    RGBA32F: 0x8814,
    RGBA8: 0x8058,
    SCISSOR_BOX: 0x0c10,
    SCISSOR_TEST: 0x0c11,
    STATIC_DRAW: 0x88e4,
    STENCIL_TEST: 0x0b90,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TRIANGLES: 0x0004,
    TRIANGLE_STRIP: 0x0005,
    UNPACK_ALIGNMENT: 0x0cf5,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    UNSIGNED_BYTE: 0x1401,
    VERTEX_SHADER: 0x8b31,
    VIEWPORT: 0x0ba2,
  } as const;

  const gl = {
    ...GL,
    drawingBufferWidth: width,
    drawingBufferHeight: height,
    getExtension: (name: string) => (name === 'EXT_color_buffer_float' ? {} : null),
    getParameter: (param: number) => {
      if (param === GL.MAX_TEXTURE_SIZE) return 16384;
      if (param === GL.ACTIVE_TEXTURE) return GL.TEXTURE0 + activeUnit;
      if (param === GL.VIEWPORT) return new Int32Array(viewportRect);
      if (param === GL.SCISSOR_BOX) return new Int32Array(scissorRect);
      return 0;
    },
    isContextLost: () => false,
    getError: () => GL.NO_ERROR,
    enable: (cap: number) => { if (cap === GL.SCISSOR_TEST) scissorEnabled = true; },
    disable: (cap: number) => { if (cap === GL.SCISSOR_TEST) scissorEnabled = false; },
    isEnabled: (cap: number) => cap === GL.SCISSOR_TEST && scissorEnabled,
    scissor: (x: number, y: number, w: number, h: number) => { scissorRect = [x, y, w, h]; },
    viewport: (x: number, y: number, w: number, h: number) => { viewportRect = [x, y, w, h]; },
    pixelStorei: () => undefined,
    clearColor: () => undefined,
    clear: () => undefined,
    createShader: () => ({ id: nextId++ }),
    shaderSource: () => undefined,
    compileShader: () => undefined,
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => undefined,
    createProgram: () => ({ id: nextId++ }),
    attachShader: () => undefined,
    linkProgram: () => undefined,
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: () => undefined,
    useProgram: () => undefined,
    getUniformLocation: () => ({ id: nextId++ }),
    uniform1i: () => undefined,
    uniform1f: () => undefined,
    uniform2f: () => undefined,
    uniform3f: () => undefined,
    uniform4f: () => undefined,
    uniform2fv: () => undefined,
    uniform3fv: () => undefined,
    uniform4fv: () => undefined,
    uniformMatrix3fv: () => undefined,
    uniform1iv: () => undefined,
    uniform1fv: () => undefined,
    createVertexArray: () => ({ id: nextId++ }),
    bindVertexArray: () => undefined,
    deleteVertexArray: () => undefined,
    createBuffer: () => ({ id: nextId++ }),
    bindBuffer: () => undefined,
    bufferData: () => undefined,
    deleteBuffer: () => undefined,
    enableVertexAttribArray: () => undefined,
    vertexAttribPointer: () => undefined,
    activeTexture: (unit: number) => { activeUnit = unit - GL.TEXTURE0; },
    createTexture: () => ({ width: 0, height: 0 }),
    bindTexture: (_target: number, texture: { width: number; height: number } | null) => { boundTextures.set(activeUnit, texture); },
    texParameteri: () => undefined,
    texImage2D: (_t: number, _l: number, _if: number, w: number, h: number) => {
      const tex = boundTextures.get(activeUnit);
      if (tex) { tex.width = w; tex.height = h; }
    },
    texSubImage2D: () => undefined,
    copyTexSubImage2D: () => undefined,
    deleteTexture: () => undefined,
    createFramebuffer: () => ({ id: nextId++ }),
    bindFramebuffer: () => undefined,
    framebufferTexture2D: () => undefined,
    checkFramebufferStatus: () => GL.FRAMEBUFFER_COMPLETE,
    deleteFramebuffer: () => undefined,
    drawArrays: () => {
      counters.draws += 1;
      const area = scissorEnabled
        ? Math.max(0, scissorRect[2]) * Math.max(0, scissorRect[3])
        : Math.max(0, viewportRect[2]) * Math.max(0, viewportRect[3]);
      counters.shadedPixels += area;
    },
    readPixels: () => undefined,
    finish: () => undefined,
    flush: () => undefined,
  };

  const canvas = {
    width,
    height,
    getContext: (type: string) => (type === 'webgl2' ? gl : null),
  } as unknown as HTMLCanvasElement;

  return { canvas, counters, resetCounters };
}

describe('interactiveEffectViewportPreview', () => {
  it('renders the initial document at full quality, previews effect edits at viewport resolution, and settles after quiet', () => {
    const tracker = createInteractiveEffectPreviewTracker();
    const revisions = new Map<string, number>([['photo', 1]]);
    const getRev = (id: string) => revisions.get(id) ?? 0;

    const baseLayer = createRasterLayer({ id: 'photo', name: 'Photo', width: 6000, height: 4000 });
    const blur30 = { ...createAdjustmentNode('gaussian-blur'), id: 'b1', params: { stdDevX: 30, stdDevY: 30 } };
    const doc0 = createDocument({
      id: 'doc-24mp',
      name: '24MP',
      width: 6000,
      height: 4000,
      layers: [{ ...baseLayer, effects: [blur30] }],
    });

    // Cold document open renders full resolution directly.
    expect(stepInteractiveEffectPreview(tracker, doc0, true, getRev)).toBe('full-render');

    // Editing Size X 30 -> 35 -> 40 previews at screen resolution.
    const blur35 = { ...blur30, params: { stdDevX: 35, stdDevY: 30 } };
    const doc1 = { ...doc0, revision: -1, layers: [{ ...baseLayer, effects: [blur35] }] };
    expect(stepInteractiveEffectPreview(tracker, doc1, true, getRev)).toBe('draft-preview');

    const blur40 = { ...blur30, params: { stdDevX: 40, stdDevY: 30 } };
    const doc2 = { ...doc0, revision: -2, layers: [{ ...baseLayer, effects: [blur40] }] };
    expect(stepInteractiveEffectPreview(tracker, doc2, true, getRev)).toBe('draft-preview');

    // Commit tick before the settle timer fires stays non-blocking on draft preview.
    const docCommitted = { ...doc2, revision: 2 };
    expect(stepInteractiveEffectPreview(tracker, docCommitted, true, getRev)).toBe('draft-preview');

    // When the coalescing settle timer marks settleDue, the next frame settles at full resolution.
    tracker.settleDue = true;
    expect(stepInteractiveEffectPreview(tracker, docCommitted, true, getRev)).toBe('full-render');
    expect(tracker.unsettled).toBe(false);
    expect(tracker.settleDue).toBe(false);

    // Subsequent edits after settle resume screen-resolution preview immediately.
    const blur50 = { ...blur30, params: { stdDevX: 50, stdDevY: 30 } };
    const doc3 = { ...docCommitted, revision: 3, layers: [{ ...baseLayer, effects: [blur50] }] };
    expect(stepInteractiveEffectPreview(tracker, doc3, true, getRev)).toBe('draft-preview');
  });

  it('pans a Before/After split on screen-size previews, with one full-size settle', () => {
    const tracker = createInteractiveEffectPreviewTracker();
    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 8000, height: 6000 });
    const doc = createDocument({ id: 'doc-48mp', name: '48MP', width: 8000, height: 6000, layers: [photo] });
    const frame = (view: object | null) => stepInteractiveEffectPreview(tracker, doc, true, () => 1, view);
    const rest = { panX: 0 };
    expect([frame(rest), frame(rest)]).toEqual(['full-render', 'full-render']);

    // Each full-size frame of a moved split is two full-size composites, so this was 40 for 20 frames.
    const panned = Array.from({ length: 20 }, (_, step) => ({ panX: step + 1 }));
    expect(panned.map(frame).filter(mode => mode === 'full-render')).toHaveLength(0);
    const end = panned.at(-1)!;
    expect(frame(end)).toBe('draft-preview');
    tracker.settleDue = true;
    expect([frame(end), frame(end)]).toEqual(['full-render', 'full-render']);

    // Turning the split off and on again at another view is not a pan.
    expect([frame(null), frame({ panX: 90 })]).toEqual(['full-render', 'full-render']);
    // A photo too small to preview keeps its exact split at every view.
    expect(stepInteractiveEffectPreview(tracker, doc, false, () => 1, { panX: 91 })).toBe('full-render');
  });

  it('previews layer style, Blend If, and layer opacity drags at viewport resolution and settles after quiet', () => {
    const tracker = createInteractiveEffectPreviewTracker();
    const revisions = new Map<string, number>([['photo', 1]]);
    const getRev = (id: string) => revisions.get(id) ?? 0;

    const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: 6000, height: 4000 });
    const group = createGroupLayer({ id: 'grp', name: 'Group', width: 6000, height: 4000 });
    const doc0 = createDocument({
      id: 'doc-style-blend-opacity',
      name: '24MP',
      width: 6000,
      height: 4000,
      layers: [photo, group],
    });

    expect(stepInteractiveEffectPreview(tracker, doc0, true, getRev)).toBe('full-render');

    // 1. Drop Shadow size drag -> draft-preview, then settle -> full-render.
    const shadow10 = createLayerStyle('drop-shadow');
    shadow10.params.size = 10;
    const docStyle1 = { ...doc0, revision: -1, layers: [{ ...photo, styles: [shadow10] }, group] };
    expect(stepInteractiveEffectPreview(tracker, docStyle1, true, getRev)).toBe('draft-preview');
    tracker.settleDue = true;
    expect(stepInteractiveEffectPreview(tracker, docStyle1, true, getRev)).toBe('full-render');

    // 2. Blend If underlying shadow drag -> draft-preview, then settle -> full-render.
    const docBlendIf = {
      ...docStyle1,
      revision: -2,
      layers: [{
        ...docStyle1.layers[0]!,
        blendIf: {
          channel: 'gray' as const,
          thisLayer: OPEN_BLEND_IF_RANGE,
          underlying: { blackFull: 40, blackFade: 80, whiteFade: 255, whiteFull: 255 },
        },
      }, group],
    };
    expect(stepInteractiveEffectPreview(tracker, docBlendIf, true, getRev)).toBe('draft-preview');
    tracker.settleDue = true;
    expect(stepInteractiveEffectPreview(tracker, docBlendIf, true, getRev)).toBe('full-render');

    // 3. Raster layer opacity drag -> draft-preview, then settle -> full-render.
    const docOpacity = {
      ...docBlendIf,
      revision: -3,
      layers: [{ ...docBlendIf.layers[0]!, opacity: 0.72 }, group],
    };
    expect(stepInteractiveEffectPreview(tracker, docOpacity, true, getRev)).toBe('draft-preview');
    tracker.settleDue = true;
    expect(stepInteractiveEffectPreview(tracker, docOpacity, true, getRev)).toBe('full-render');

    // 4. Group layer opacity drag -> draft-preview, then settle -> full-render.
    const docGroupOpacity = {
      ...docOpacity,
      revision: -4,
      layers: [docOpacity.layers[0]!, { ...group, opacity: 0.65 }],
    };
    expect(stepInteractiveEffectPreview(tracker, docGroupOpacity, true, getRev)).toBe('draft-preview');
    tracker.settleDue = true;
    expect(stepInteractiveEffectPreview(tracker, docGroupOpacity, true, getRev)).toBe('full-render');

    // 5. Pixel, mask, and transform edits still bail immediately to full-render.
    const docMoved = {
      ...docGroupOpacity,
      revision: 5,
      layers: [{ ...docGroupOpacity.layers[0]!, offset: { x: 12, y: 0 } }, docGroupOpacity.layers[1]!],
    };
    expect(stepInteractiveEffectPreview(tracker, docMoved, true, getRev)).toBe('full-render');

    const docMasked = {
      ...docMoved,
      revision: 6,
      layers: [{ ...docMoved.layers[0]!, hasMask: true, maskEnabled: true }, docMoved.layers[1]!],
    };
    expect(stepInteractiveEffectPreview(tracker, docMasked, true, getRev)).toBe('full-render');

    const docRotated = {
      ...docMasked,
      revision: 7,
      layers: [{ ...docMasked.layers[0]!, rotation: 0.25 }, docMasked.layers[1]!],
    };
    expect(stepInteractiveEffectPreview(tracker, docRotated, true, getRev)).toBe('full-render');

    const docHidden = {
      ...docRotated,
      revision: 8,
      layers: [{ ...docRotated.layers[0]!, visible: false }, docRotated.layers[1]!],
    };
    expect(stepInteractiveEffectPreview(tracker, docHidden, true, getRev)).toBe('full-render');
  });

  it('bails immediately to full-render on raster mutations, geometry edits, or small unwindowed viewports', () => {
    const tracker = createInteractiveEffectPreviewTracker();
    const revisions = new Map<string, number>([['photo', 1]]);
    const getRev = (id: string) => revisions.get(id) ?? 0;

    const baseLayer = createRasterLayer({ id: 'photo', name: 'Photo', width: 6000, height: 4000 });
    const blur10 = { ...createAdjustmentNode('gaussian-blur'), id: 'b1', params: { stdDevX: 10, stdDevY: 10 } };
    const doc0 = createDocument({
      id: 'doc-24mp',
      name: '24MP',
      width: 6000,
      height: 4000,
      layers: [{ ...baseLayer, effects: [blur10] }],
    });

    expect(stepInteractiveEffectPreview(tracker, doc0, true, getRev)).toBe('full-render');

    // Adding an adjustment layer previews interactively.
    const adj = createAdjustmentLayer({
      id: 'adj-1',
      name: 'Clarity',
      width: 6000,
      height: 4000,
      effects: [createAdjustmentNode('clarity')],
    });
    const docWithAdj = { ...doc0, revision: 2, layers: [...doc0.layers, adj] };
    expect(stepInteractiveEffectPreview(tracker, docWithAdj, true, getRev)).toBe('draft-preview');

    // A raster brush/filter mutation bumps sourceRevision -> full-render immediately.
    revisions.set('photo', 2);
    const docPainted = { ...docWithAdj, revision: 3 };
    expect(stepInteractiveEffectPreview(tracker, docPainted, true, getRev)).toBe('full-render');

    // When canPreviewAtViewport is false (e.g. small image at 100% zoom), edits render full-size directly.
    const blur20 = { ...blur10, params: { stdDevX: 20, stdDevY: 20 } };
    const docSmall = { ...docPainted, revision: 4, layers: [{ ...baseLayer, effects: [blur20] }, adj] };
    expect(stepInteractiveEffectPreview(tracker, docSmall, false, getRev)).toBe('full-render');
  });

  it('keeps Look hover and Effect Solo on unsettled display preview with zero 24 MP renders and settles cleanly on apply', () => {
    expect(usesUnsettledHoverViewportPreview(true, true)).toBe(true);
    expect(usesUnsettledHoverViewportPreview(true, false)).toBe(false);
    expect(usesUnsettledHoverViewportPreview(false, true)).toBe(false);

    // Measure shaded pixels per frame on a 24 MP (6000x4000) photo at 1440x900 fit zoom for:
    // (a) Drop Shadow Size drag, (b) Blend If drag, (c) Raster Opacity drag, and (d) 5 Look hovers.
    const W = 6000;
    const H = 4000;
    const canvasSize = { width: 1440, height: 900, dpr: 1 };
    const viewport = { zoom: 900 / H, panX: 0, panY: 0 };
    const mock = createCountingMockWebGL2(1440, 900);
    const compositor = new Compositor(mock.canvas);
    try {
      const bg = createRasterLayer({ id: 'bg', name: 'Backdrop', width: W, height: H });
      const photo = createRasterLayer({ id: 'photo', name: 'Photo', width: W, height: H });
      compositor.resources.createLayerTexture(bg.id, W, H);
      compositor.resources.createLayerTexture(photo.id, W, H);

      const baseDoc = createDocument({ id: 'doc-24mp-c5', name: '24MP', width: W, height: H, layers: [bg, photo] });
      const shadowA = createLayerStyle('drop-shadow');
      shadowA.params.size = 16;
      const shadowB = createLayerStyle('drop-shadow');
      shadowB.params.size = 24;
      const styleDocA = { ...baseDoc, revision: 2, layers: [bg, { ...photo, styles: [shadowA] }] };
      const styleDocB = { ...baseDoc, revision: 3, layers: [bg, { ...photo, styles: [shadowB] }] };
      const blendIfDoc = {
        ...baseDoc,
        revision: 4,
        layers: [bg, {
          ...photo,
          blendIf: {
            channel: 'gray' as const,
            thisLayer: OPEN_BLEND_IF_RANGE,
            underlying: { blackFull: 32, blackFade: 96, whiteFade: 255, whiteFull: 255 },
          },
        }],
      };
      const opacityDoc = { ...baseDoc, revision: 5, layers: [bg, { ...photo, opacity: 0.65 }] };

      // Warm draft once so steady-state draft pixel counts reflect interactive drags.
      compositor.renderDraftPreview(baseDoc, viewport, canvasSize);
      compositor.renderDraftPreview(styleDocA, viewport, canvasSize);

      // (a) Drop Shadow Size drag: warm native full-res (before) vs display-res draft (after).
      compositor.render(styleDocA, viewport, canvasSize);
      mock.resetCounters();
      compositor.render(styleDocB, viewport, canvasSize);
      const styleNativePixels = mock.counters.shadedPixels;

      mock.resetCounters();
      compositor.renderDraftPreview(styleDocB, viewport, canvasSize);
      const styleDraftPixels = mock.counters.shadedPixels;
      // Drop Shadow at Size=24 shades >163 MP natively vs 7 * 1,215,000 + 1,296,000 = 9,801,000 px at display res (>16x fewer).
      expect(styleNativePixels).toBeGreaterThan(W * H * 6);
      expect(styleDraftPixels).toBe(1350 * 900 * 7 + 1440 * 900);
      expect(styleDraftPixels * 16).toBeLessThan(styleNativePixels);

      // (b) Blend If drag: native full-res (before) vs display-res draft (after).
      mock.resetCounters();
      compositor.render(blendIfDoc, viewport, canvasSize);
      const blendIfNativePixels = mock.counters.shadedPixels;

      mock.resetCounters();
      compositor.renderDraftPreview(blendIfDoc, viewport, canvasSize);
      const blendIfDraftPixels = mock.counters.shadedPixels;
      expect(blendIfNativePixels).toBe(W * H + 1440 * 900);
      expect(blendIfDraftPixels).toBe(1350 * 900 + 1440 * 900);

      // (c) Raster Opacity drag: native full-res (before) vs display-res draft (after).
      mock.resetCounters();
      compositor.render(opacityDoc, viewport, canvasSize);
      const opacityNativePixels = mock.counters.shadedPixels;

      mock.resetCounters();
      compositor.renderDraftPreview(opacityDoc, viewport, canvasSize);
      const opacityDraftPixels = mock.counters.shadedPixels;
      expect(opacityNativePixels).toBe(W * H + 1440 * 900);
      expect(opacityDraftPixels).toBe(1350 * 900 + 1440 * 900);

      // (d) Sweeping 5 Look presets sequentially under hover audition: 0 full-res renders, then full 6000x4000 on apply.
      let fullResCallsDuringHover = 0;
      const hoverPixelsPerPreset: number[] = [];
      for (let i = 1; i <= 5; i += 1) {
        const lookDoc = {
          ...baseDoc,
          revision: -i,
          layers: [bg, {
            ...photo,
            effects: [{ ...createAdjustmentNode('exposure'), id: `look-${i}`, params: { exposure: i * 0.15, blackLevel: 0 } }],
          }],
        };
        const canPreview = compositor.shouldUseViewportPreview(lookDoc, viewport, canvasSize);
        mock.resetCounters();
        if (usesUnsettledHoverViewportPreview(true, canPreview)) {
          compositor.renderDraftPreview(lookDoc, viewport, canvasSize);
        } else {
          fullResCallsDuringHover += 1;
          compositor.render(lookDoc, viewport, canvasSize);
        }
        hoverPixelsPerPreset.push(mock.counters.shadedPixels);
      }
      expect(fullResCallsDuringHover).toBe(0);
      // Warm hover frames shade only 1350x900 * 2 (effect + composite) + 1440x900 (present) = 3,726,000 px vs 49,296,000 px native.
      expect(hoverPixelsPerPreset[4]).toBe(1350 * 900 * 2 + 1440 * 900);

      // Applying the chosen Look clears hover audition and commits at full 6000x4000 native resolution.
      const appliedLookDoc = {
        ...baseDoc,
        revision: 10,
        layers: [bg, {
          ...photo,
          effects: [{ ...createAdjustmentNode('exposure'), id: 'look-5', params: { exposure: 0.75, blackLevel: 0 } }],
        }],
      };
      const tracker = createInteractiveEffectPreviewTracker();
      expect(stepInteractiveEffectPreview(tracker, appliedLookDoc, true, () => 0)).toBe('full-render');
      compositor.render(appliedLookDoc, viewport, canvasSize);
      const internal = compositor as unknown as {
        cachedComposite: { texture: { width: number; height: number } } | null;
      };
      expect(internal.cachedComposite?.texture.width).toBe(W);
      expect(internal.cachedComposite?.texture.height).toBe(H);
    } finally {
      compositor.dispose();
    }
  });
});
