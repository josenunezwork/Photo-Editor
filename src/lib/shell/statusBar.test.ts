import { FIRST_RUN_EMPTY_COPY } from './firstRunEmptyCopy';
import { describe, expect, it } from 'vitest';

import { groupContentBounds } from '@/lib/layer/groupContentBounds';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { ToolOptionsState } from '@/model/EditorValueTypes';
import {
  statusBarColorPipelineMeta,
  statusBarEffectComparisonMeta,
  statusBarGeometryMeta,
  statusBarLayerMeta,
  statusBarPickerMeta,
  statusBarSelectionMeta,
  statusBarTargetMeta,
} from './statusBar';

const pickerOptions: Pick<ToolOptionsState, 'pickerSampleMerged' | 'pickerSampleSize' | 'pickerTarget'> = {
  pickerSampleMerged: true,
  pickerSampleSize: 3,
  pickerTarget: 'foreground',
};

function selection(overrides: Partial<Selection> = {}): Selection {
  return {
    bounds: { h: 40, w: 80, x: 12, y: 8 },
    data: new Float32Array(100 * 100),
    feather: 4,
    id: 'selection-test',
    height: 100,
    width: 100,
    ...overrides,
  };
}

describe('statusBarColorPipelineMeta', () => {
  it('explains the compact color-pipeline badge', () => {
    expect(statusBarColorPipelineMeta()).toEqual({
      ariaLabel: 'Color pipeline: RGB linear-light compositing, sRGB display',
      label: 'RGB/Linear',
      tooltip: 'RGB pipeline · compositing and filters use linear-light RGB, then convert to sRGB for display',
    });
  });

  it('includes document precision and assigned source profile when available', () => {
    expect(statusBarColorPipelineMeta({
      blackPointCompensation: true,
      displaySpace: 'srgb',
      importConversion: 'browser-managed-srgb',
      renderingIntent: 'relative-colorimetric',
      sourceProfile: {
        byteLength: 128,
        colorSpace: 'RGB',
        fingerprint: 'deadbeef',
        name: 'Studio RGB',
        pcs: 'XYZ',
        source: 'embedded',
        version: '4.3.0',
      },
      workingPrecision: 'float16',
      workingSpace: 'linear-srgb',
    })).toMatchObject({
      label: 'RGB/Linear F16',
      ariaLabel: 'Color pipeline: Linear sRGB · 16-bit float · Studio RGB embedded',
    });
  });

  it('reports the actual 8-bit render-target fallback without claiming float precision', () => {
    expect(statusBarColorPipelineMeta({
      blackPointCompensation: true,
      displaySpace: 'srgb',
      importConversion: 'assumed-srgb',
      renderingIntent: 'relative-colorimetric',
      sourceProfile: {
        byteLength: 0,
        colorSpace: 'RGB',
        fingerprint: null,
        name: 'sRGB IEC61966-2.1',
        pcs: 'XYZ',
        source: 'declared-srgb',
        version: null,
      },
      workingPrecision: 'float16',
      workingSpace: 'linear-srgb',
    }, 'uint8')).toMatchObject({
      label: 'RGB/Linear U8',
      ariaLabel: expect.stringContaining('8-bit GPU fallback'),
    });
  });
});

describe('statusBarEffectComparisonMeta', () => {
  it('stays absent when neither comparison view is active', () => {
    expect(statusBarEffectComparisonMeta(false, 0.5, false)).toBeNull();
  });

  it('labels the Without effects/With effects split and normalizes its percentage', () => {
    expect(statusBarEffectComparisonMeta(true, 1.4, false)).toEqual({
      ariaLabel: 'Without effects and with effects comparison, split at 100%',
      label: 'Without effects 100% · With effects',
      tooltip: 'Without effects on the left, with effects on the right · split at 100%',
    });
  });

  it('gives the momentary Before preview precedence over the retained split', () => {
    expect(statusBarEffectComparisonMeta(true, 0.35, true)).toEqual({
      ariaLabel: 'Without effects preview is active',
      label: 'Without effects',
      tooltip: 'Showing the photo without effects',
    });
  });
});

describe('statusBarLayerMeta', () => {
  it('shows a useful no-layer state', () => {
    expect(statusBarLayerMeta(null)).toEqual({
      ariaLabel: 'No active layer selected',
      label: 'No layer',
      tooltip: 'No active layer selected',
    });
  });

  it('summarizes layer kind, row metadata, visibility, and lock state', () => {
    const layer = createRasterLayer({
      blendMode: 'multiply',
      colorLabel: 'blue',
      height: 100,
      locked: true,
      name: 'Retouch',
      opacity: 0.72,
      visible: false,
      width: 100,
    });

    expect(statusBarLayerMeta(layer)).toEqual({
      ariaLabel: 'Active layer: Retouch · Raster layer · 72% · Multiply · Blue, hidden, locked',
      label: 'Retouch · Raster layer · 72% · Multiply · Blue',
      tooltip: 'Active layer Retouch · Raster layer · 72% · Multiply · Blue · hidden · locked',
    });
  });

  it('spends the printed segment on what is unusual and announces the whole of it', () => {
    const ordinary = createRasterLayer({ height: 100, name: 'Editable headline text', width: 100 });
    const meta = statusBarLayerMeta(ordinary);

    // The Pro status bar renders this segment at 346px into a 184px box, and
    // `100%` and `Normal` are roughly 79px of it saying the layer is ordinary.
    // What is PRINTED drops them; what is SPOKEN has no width to run out of and
    // keeps them, which is only true while ariaLabel is built from the full
    // string rather than from the shortened one.
    expect(meta.label).toBe('Editable headline text · Raster layer · Normal');
    expect(meta.label).not.toContain('100% · Normal');
    expect(meta.ariaLabel).toContain('100% · Normal');
    expect(meta.ariaLabel).toBe('Active layer: Editable headline text · Raster layer · 100% · Normal, visible, unlocked');
    expect(meta.tooltip).toContain('100% · Normal');
  });

  it('adds detailed group compositing guidance to active-layer status metadata', () => {
    const layer = createGroupLayer({
      height: 100,
      name: 'Group 2',
      opacity: 0.5,
      width: 100,
    });

    expect(statusBarLayerMeta(layer)).toEqual({
      ariaLabel: 'Active layer: Group 2 · Group layer · Group · 50% · Isolated, visible, unlocked, Pass-through group is isolated by opacity below 100%. Reset that modifier to let child blend modes see the backdrop.',
      label: 'Group 2 · Group layer · Group · 50% · Isolated',
      tooltip: 'Active layer Group 2 · Group layer · Group · 50% · Isolated · visible · unlocked · Pass-through group is isolated by opacity below 100%. Reset that modifier to let child blend modes see the backdrop.',
    });
  });

  it('includes supplied group child counts in active-layer status metadata', () => {
    const layer = createGroupLayer({
      height: 100,
      name: 'Design stack',
      width: 100,
    });

    expect(statusBarLayerMeta(layer, 4)).toEqual({
      ariaLabel: 'Active layer: Design stack · Group layer · Group · 4 children, visible, unlocked, Contains 4 direct children. Pass-through group: child blend modes see the layers below the group.',
      label: 'Design stack · Group layer · Group · 4 children',
      tooltip: 'Active layer Design stack · Group layer · Group · 4 children · visible · unlocked · Contains 4 direct children. Pass-through group: child blend modes see the layers below the group.',
    });
  });
});

describe('statusBarTargetMeta', () => {
  it('distinguishes pixel editing from mask editing', () => {
    const layer = createRasterLayer({ height: 100, name: 'Portrait', width: 100 });

    expect(statusBarTargetMeta(layer, false, false)).toEqual({
      ariaLabel: 'Editing pixels for Portrait',
      label: 'Pixels',
      tooltip: 'Editing pixels for Portrait',
    });

    layer.hasMask = true;
    expect(statusBarTargetMeta(layer, true, false)).toEqual({
      ariaLabel: 'Editing layer mask for Portrait',
      label: 'Mask',
      tooltip: 'Editing layer mask for Portrait',
    });
  });

  it('makes disabled mask targets explicit', () => {
    const layer = createRasterLayer({ hasMask: true, height: 100, maskEnabled: false, name: 'Portrait', width: 100 });

    expect(statusBarTargetMeta(layer, true, false)).toEqual({
      ariaLabel: 'Editing disabled layer mask for Portrait',
      label: 'Mask off',
      tooltip: 'Editing disabled layer mask for Portrait · enable the mask to see it',
    });
  });

  it('names the document selection mask while Quick Mask owns paint routing', () => {
    const layer = createRasterLayer({ hasMask: true, height: 100, name: 'Portrait', width: 100 });
    const expected = {
      ariaLabel: 'Editing the selection mask in Quick Mask',
      label: 'Quick Mask',
      tooltip: 'Editing the selection mask in Quick Mask',
    };

    expect(statusBarTargetMeta(layer, true, true)).toEqual(expected);
    expect(statusBarTargetMeta(null, false, true)).toEqual(expected);
  });
});

describe('statusBarGeometryMeta', () => {
  it('summarizes layer position, size, and rotation', () => {
    const layer = createRasterLayer({
      height: 120,
      name: 'Retouch',
      offset: { x: 10.4, y: 21.6 },
      rotation: Math.PI / 12,
      width: 240,
    });

    expect(statusBarGeometryMeta(layer)).toEqual({
      ariaLabel: 'Layer geometry for Retouch: x 10, y 22 · 240 × 120 px · 15°',
      label: 'x 10, y 22 · 240 × 120 px · 15°',
      tooltip: 'Layer geometry for Retouch · x 10, y 22 · 240 × 120 px · 15°',
    });
  });
});

it('reads a group where its layers sit, nested ones included, not at its stored 0, 0', () => {
  const group = createGroupLayer({ id: 'g', name: 'Set', width: 800, height: 600 });
  const inner = createGroupLayer({ id: 'g2', name: 'Inner', width: 800, height: 600, parentId: 'g' });
  const raster = (id: string, parentId: string | null, x: number, y: number) =>
    createRasterLayer({ id, name: id, width: 100, height: 50, offset: { x, y }, parentId });
  const layers = [raster('out', null, 0, 0), group, raster('a', 'g', 56, 37), inner, raster('b', 'g2', 200, 100)];
  const document = { ...createDocument({ name: 'Doc', width: 800, height: 600 }), layers };
  expect(statusBarGeometryMeta(group, groupContentBounds(document, 'g'))?.label).toBe('x 56, y 37 · 244 × 113 px');
  expect(groupContentBounds({ ...document, layers: [group] }, 'g')).toBeNull();
  expect(statusBarGeometryMeta(group, null)).toBeNull();
});

describe('statusBarSelectionMeta', () => {
  it('names a missing selection clearly', () => {
    expect(statusBarSelectionMeta(null)).toEqual({
      ariaLabel: 'No active selection',
      label: 'No selection',
      tooltip: FIRST_RUN_EMPTY_COPY.selectionHint,
    });
  });

  it('summarizes bounds, origin, and feather radius', () => {
    expect(statusBarSelectionMeta(selection())).toEqual({
      ariaLabel: 'Selection bounds: 80 × 40 px, bounding box covers 32% of the canvas, feather 4 px at x 12, y 8',
      label: '80 × 40 px · box 32% of canvas · feather 4 px',
      tooltip: 'Selection bounds x 12, y 8 · 80 × 40 px · bounding box covers 32% of the canvas · feather 4 px',
    });
  });

  // The percentage is the bounding box's share, never the selected area's, and
  // the aria sentence has the room to say so in full.
  it('names the bounding box in the sentence a screen reader hears', () => {
    const meta = statusBarSelectionMeta(selection());

    expect(meta.ariaLabel).toContain('bounding box covers');
    expect(meta.ariaLabel).not.toContain('footprint');
    expect(meta.tooltip).not.toContain('footprint');
    expect(meta.label).not.toMatch(/(?<!box )32% canvas/);
  });

  it('uses a sub-0.1 percent footprint label for tiny selections', () => {
    expect(statusBarSelectionMeta(selection({
      bounds: { h: 1, w: 1, x: 0, y: 0 },
      feather: 0,
      height: 200,
      width: 200,
    }))).toEqual({
      ariaLabel: 'Selection bounds: 1 × 1 px, bounding box covers <0.1% of the canvas at x 0, y 0',
      label: '1 × 1 px · box <0.1% of canvas',
      tooltip: 'Selection bounds x 0, y 0 · 1 × 1 px · bounding box covers <0.1% of the canvas',
    });
  });
});

describe('statusBarPickerMeta', () => {
  it('summarizes the next pick recipe before a color has been sampled', () => {
    expect(statusBarPickerMeta(null, pickerOptions)).toEqual({
      ariaLabel: 'Next pick samples into the foreground swatch from the visible merged composite using a 3 by 3 average',
      label: 'FG · Merged · 3×3',
      swatchHex: null,
      tooltip: 'Next pick: foreground swatch · visible merged composite · 3 by 3 average',
    });
  });

  it('shows the configured picker target color before the next sample', () => {
    expect(statusBarPickerMeta(null, pickerOptions, {
      backgroundColor: '#17171a',
      foregroundColor: '#f2f2f4',
    })).toEqual({
      ariaLabel: 'Next pick samples into the foreground swatch #F2F2F4 from the visible merged composite using a 3 by 3 average',
      label: 'FG · Merged · 3×3',
      swatchHex: '#F2F2F4',
      tooltip: 'Next pick: foreground swatch #F2F2F4 · visible merged composite · 3 by 3 average',
    });

    expect(statusBarPickerMeta(null, {
      ...pickerOptions,
      pickerTarget: 'background',
    }, {
      backgroundColor: '#17171a',
      foregroundColor: '#f2f2f4',
    }).swatchHex).toBe('#17171A');
  });

  it('summarizes the last picked color, target, source, sample size, and position', () => {
    expect(statusBarPickerMeta({
      hex: '#aabbcc',
      sampleSize: 5,
      source: 'layer',
      target: 'background',
      x: 42,
      y: 17,
    }, pickerOptions)).toEqual({
      ariaLabel: 'Last picked color #AABBCC into the background swatch from the active layer using a 5 by 5 average at x 42, y 17',
      label: '#AABBCC to BG · Layer · 5×5 · x 42, y 17',
      swatchHex: '#AABBCC',
      tooltip: 'Last pick: #AABBCC · background swatch · active layer · 5 by 5 average · x 42, y 17',
    });
  });
});
