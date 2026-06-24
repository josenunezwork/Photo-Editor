import { describe, expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { ToolOptionsState } from '@/state/editorStore';
import {
  statusBarColorPipelineMeta,
  statusBarGeometryMeta,
  statusBarLayerMeta,
  statusBarPickerMeta,
  statusBarSelectionMeta,
  statusBarTargetMeta,
  statusBarToolMeta,
  statusBarZoomMeta,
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

describe('statusBarToolMeta', () => {
  it('names the active tool and shortcut', () => {
    expect(statusBarToolMeta('picker')).toEqual({
      ariaLabel: 'Active tool: Color Picker, shortcut I',
      label: 'Color Picker (I)',
      tooltip: 'Color Picker tool - shortcut I',
    });
  });
});

describe('statusBarZoomMeta', () => {
  it('formats the current viewport zoom as status metadata', () => {
    expect(statusBarZoomMeta(1.254)).toEqual({
      ariaLabel: 'Viewport zoom 125%',
      label: '125%',
      tooltip: 'Viewport zoom 125%',
    });
  });

  it('falls back to 100 percent for invalid zoom values', () => {
    expect(statusBarZoomMeta(Number.POSITIVE_INFINITY)).toEqual({
      ariaLabel: 'Viewport zoom 100%',
      label: '100%',
      tooltip: 'Viewport zoom 100%',
    });
  });
});

describe('statusBarColorPipelineMeta', () => {
  it('explains the compact color-pipeline badge', () => {
    expect(statusBarColorPipelineMeta()).toEqual({
      ariaLabel: 'Color pipeline: RGB linear-light compositing, sRGB display',
      label: 'RGB/Linear',
      tooltip: 'RGB pipeline - compositing and filters use linear-light RGB, then convert to sRGB for display',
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
      tooltip: 'Active layer Retouch - Raster layer - 72% · Multiply · Blue - hidden - locked',
    });
  });
});

describe('statusBarTargetMeta', () => {
  it('distinguishes pixel editing from mask editing', () => {
    const layer = createRasterLayer({ height: 100, name: 'Portrait', width: 100 });

    expect(statusBarTargetMeta(layer, false)).toEqual({
      ariaLabel: 'Editing pixels for Portrait',
      label: 'Pixels',
      tooltip: 'Editing pixels for Portrait',
    });

    layer.hasMask = true;
    expect(statusBarTargetMeta(layer, true)).toEqual({
      ariaLabel: 'Editing layer mask for Portrait',
      label: 'Mask',
      tooltip: 'Editing layer mask for Portrait',
    });
  });

  it('makes disabled mask targets explicit', () => {
    const layer = createRasterLayer({ hasMask: true, height: 100, maskEnabled: false, name: 'Portrait', width: 100 });

    expect(statusBarTargetMeta(layer, true)).toEqual({
      ariaLabel: 'Editing disabled layer mask for Portrait',
      label: 'Mask off',
      tooltip: 'Editing disabled layer mask for Portrait - enable the mask to affect compositing',
    });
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
      ariaLabel: 'Layer geometry for Retouch: x 10, y 22 · 240 x 120 px · 15 deg',
      label: 'x 10, y 22 · 240 x 120 px · 15 deg',
      tooltip: 'Layer geometry for Retouch - x 10, y 22 · 240 x 120 px · 15 deg',
    });
  });
});

describe('statusBarSelectionMeta', () => {
  it('names a missing selection clearly', () => {
    expect(statusBarSelectionMeta(null)).toEqual({
      ariaLabel: 'No active selection',
      label: 'No selection',
      tooltip: 'No active selection mask',
    });
  });

  it('summarizes bounds, origin, and feather radius', () => {
    expect(statusBarSelectionMeta(selection())).toEqual({
      ariaLabel: 'Selection bounds: 80 x 40 px · feather 4 px at x 12, y 8',
      label: '80 x 40 px · feather 4 px',
      tooltip: 'Selection bounds x 12, y 8 - 80 x 40 px · feather 4 px',
    });
  });
});

describe('statusBarPickerMeta', () => {
  it('summarizes the next pick recipe before a color has been sampled', () => {
    expect(statusBarPickerMeta(null, pickerOptions)).toEqual({
      ariaLabel: 'Next pick samples into the foreground swatch from the visible merged composite using a 3 by 3 average',
      label: 'FG · Merged · 3x3',
      swatchHex: null,
      tooltip: 'Next pick: foreground swatch - visible merged composite - 3 by 3 average',
    });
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
      label: '#AABBCC to BG · Layer · 5x5 · x 42, y 17',
      swatchHex: '#AABBCC',
      tooltip: 'Last pick: #AABBCC - background swatch - active layer - 5 by 5 average - x 42, y 17',
    });
  });
});
