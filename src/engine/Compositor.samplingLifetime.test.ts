import { describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { Compositor } from './Compositor';
import type { Framebuffer } from './gl/framebuffer';

const NEAREST = 1;
const LINEAR = 2;

function harness() {
  let filter = NEAREST;
  const texture = { setFilter: vi.fn((value: number) => { filter = value; }), bind: vi.fn() };
  const framebuffer = { texture } as unknown as Framebuffer;
  const program = { use: vi.fn(), setUniform: vi.fn() };
  const draw = vi.fn();
  const read = vi.fn(() => ({ filter }));
  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    gl: { NEAREST, LINEAR, FRAMEBUFFER: 3, COLOR_BUFFER_BIT: 4, bindFramebuffer: vi.fn(), viewport: vi.fn(), clearColor: vi.fn(), clear: vi.fn() },
    backdrop: [0, 0, 0], channelView: 'all', presentProgram: program, quad: { drawFullscreen: draw },
    composite: vi.fn(() => framebuffer), readTextureSrgb: read,
  }) as unknown as Compositor;
  const document = { width: 100, height: 80 } as Document;
  return { compositor, framebuffer, texture, draw, read, document, filter: () => filter };
}

describe('composite sampling filter lifetime', () => {
  it('uses linear display sampling when zoomed out and restores nearest after drawing', () => {
    const h = harness();
    h.draw.mockImplementation(() => expect(h.filter()).toBe(LINEAR));
    h.compositor.present(h.framebuffer, { zoom: 0.5, panX: 0, panY: 0 }, { width: 100, height: 80, dpr: 1 }, h.document);
    expect(h.filter()).toBe(NEAREST);
  });

  it('uses nearest at native zoom', () => {
    const h = harness();
    h.draw.mockImplementation(() => expect(h.filter()).toBe(NEAREST));
    h.compositor.present(h.framebuffer, { zoom: 1, panX: 0, panY: 0 }, { width: 100, height: 80, dpr: 1 }, h.document);
    expect(h.filter()).toBe(NEAREST);
  });

  it('restores nearest when drawing fails', () => {
    const h = harness(); h.draw.mockImplementation(() => { throw new Error('draw failed'); });
    expect(() => h.compositor.present(h.framebuffer, { zoom: 0.5, panX: 0, panY: 0 }, { width: 100, height: 80, dpr: 1 }, h.document)).toThrow('draw failed');
    expect(h.filter()).toBe(NEAREST);
  });

  it('uses linear for a reduced sample and nearest for a full-size sample', () => {
    const h = harness();
    h.compositor.captureCompositeSample(h.document, 50);
    expect(h.read.mock.results[0].value.filter).toBe(LINEAR);
    expect(h.filter()).toBe(NEAREST);
    h.compositor.captureCompositeSample(h.document, 100);
    expect(h.read.mock.results[1].value.filter).toBe(NEAREST);
  });

  it('restores nearest when reduced readback fails', () => {
    const h = harness(); h.read.mockImplementation(() => { expect(h.filter()).toBe(LINEAR); throw new Error('read failed'); });
    expect(() => h.compositor.captureCompositeSample(h.document, 50)).toThrow('read failed');
    expect(h.filter()).toBe(NEAREST);
  });

  it('downsamples a cold single-layer photo directly from its resident layer texture without allocating a full composite', () => {
    let layerFilter = NEAREST;
    const layerTexture = {
      width: 8000,
      height: 6000,
      setFilter: vi.fn((value: number) => { layerFilter = value; }),
    };
    const composite = vi.fn();
    const read = vi.fn((_tex: unknown, width: number, height: number) => ({
      width,
      height,
      filter: layerFilter,
      data: new Uint8Array(width * height * 4),
    }));
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      gl: { NEAREST, LINEAR },
      resources: { getTexture: (id: string) => (id === 'photo' ? layerTexture : null) },
      cachedComposite: null,
      pendingDirty: null,
      composite,
      readTextureSrgb: read,
    }) as unknown as Compositor;

    const base = createRasterLayer({ id: 'photo', name: 'Photo', width: 8000, height: 6000 });
    const plainDoc = createDocument({ id: 'doc-48mp', name: 'Photo', width: 8000, height: 6000, layers: [base] });
    const sampled = compositor.captureCompositeSample(plainDoc, 256) as unknown as { width: number; height: number; filter: number };
    expect(composite).not.toHaveBeenCalled();
    expect(sampled.width).toBe(256);
    expect(sampled.height).toBe(192);
    expect(sampled.filter).toBe(LINEAR);
    expect(layerFilter).toBe(NEAREST);

    const editedDoc = createDocument({
      id: 'doc-48mp',
      name: 'Photo',
      width: 8000,
      height: 6000,
      layers: [{ ...base, effects: [{ id: 'warm', type: 'color-temperature', enabled: true, params: { temperature: 20 } }] }],
    });
    composite.mockReturnValue({ texture: layerTexture });
    compositor.captureCompositeSample(editedDoc, 256);
    expect(composite).toHaveBeenCalledOnce();
  });

  it('presents a progressive single-layer preview directly with linear filtering and materializes full size on backup copy', () => {
    let previewFilter = NEAREST;
    const previewTexture = {
      width: 2048,
      height: 1536,
      setFilter: vi.fn((value: number) => { previewFilter = value; }),
      bind: vi.fn(),
    };
    const composite = vi.fn();
    const draw = vi.fn(() => expect(previewFilter).toBe(LINEAR));
    const resampleDrawableToLayer = vi.fn();
    const previewTargetSizes = new Map([['photo', { width: 8000, height: 6000 }]]);
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      gl: { NEAREST, LINEAR, FRAMEBUFFER: 3, COLOR_BUFFER_BIT: 4, bindFramebuffer: vi.fn(), viewport: vi.fn(), clearColor: vi.fn(), clear: vi.fn() },
      backdrop: [0, 0, 0],
      channelView: 'all',
      presentProgram: { use: vi.fn(), setUniform: vi.fn() },
      quad: { drawFullscreen: draw },
      resources: { getTexture: (id: string) => (id === 'photo' ? previewTexture : null) },
      previewTargetSizes,
      cachedComposite: null,
      pendingDirty: null,
      perf: { samples: [], compositeModes: { full: 0, incremental: 0 } },
      composite,
      syncSelection: vi.fn(),
      releaseComparisonSnapshot: vi.fn(),
      startIdleProgramsAfterFrame: vi.fn(),
      resampleDrawableToLayer,
    }) as unknown as Compositor;

    const base = createRasterLayer({ id: 'photo', name: 'Photo', width: 8000, height: 6000 });
    const plainDoc = createDocument({ id: 'doc-48mp', name: 'Photo', width: 8000, height: 6000, layers: [base] });

    // Even at zoom >= 1, a sub-resolution progressive preview samples with LINEAR and skips full-document composite FBOs.
    compositor.render(plainDoc, { zoom: 1.5, panX: 0, panY: 0 }, { width: 972, height: 760, dpr: 1 });
    expect(composite).not.toHaveBeenCalled();
    expect(draw).toHaveBeenCalledOnce();
    expect(previewFilter).toBe(NEAREST);

    // Starting a stroke backup materializes the preview texture to full layer dimensions once.
    compositor.copyLayerTexture('photo', 'photo');
    expect(resampleDrawableToLayer).toHaveBeenCalledWith(
      'photo',
      'layer',
      { x: 0, y: 0, w: 2048, h: 1536 },
      8000,
      6000,
    );
    expect(previewTargetSizes.has('photo')).toBe(false);
  });
});
