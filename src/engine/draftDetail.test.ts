import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { draftDetailRoute } from './askDraftPreview';

const canvas = { width: 1440, height: 900, dpr: 1 };
const node = (type: AdjustmentNode['type'], enabled = true): AdjustmentNode => ({ id: type, type, enabled, params: {} });
const photo = (width: number, height: number, effects: AdjustmentNode[], rotation = 0) => createDocument({
  name: 'photo', width, height,
  layers: [{ ...createRasterLayer({ id: 'p', name: 'p', width, height }), effects, rotation }],
});
const route = (document: ReturnType<typeof photo>, zoom: number, pan = 0, dpr = 1) =>
  draftDetailRoute(document, { zoom, panX: pan, panY: pan }, { ...canvas, dpr }, 16_384);

describe('draftDetailRoute', () => {
  it.each(['sharpen', 'unsharp-mask', 'clarity'] as const)('draws %s at photo size when zoomed out', type => {
    const document = photo(6000, 4000, [node(type)]);
    expect(route(document, 0.2)).toBe('photo');
    expect(route(document, 0.33)).toBe('photo');
    expect(route(document, 0.67)).toBe('window');
    expect(route(document, 0.9)).toBe('window');
  });

  it('leaves drafts without a sharpening effect, or at 100% and above, as they were', () => {
    expect(route(photo(6000, 4000, [node('exposure'), node('gaussian-blur')]), 0.33)).toBe('screen');
    expect(route(photo(6000, 4000, [node('sharpen', false)]), 0.33)).toBe('screen');
    expect(route(photo(6000, 4000, [node('sharpen')]), 1)).toBe('screen');
    expect(route(photo(6000, 4000, [node('sharpen')]), 0.5, 0, 2)).toBe('screen');
  });

  it('draws a 48 MP photo whole, and a larger one only where a small part of it shows', () => {
    expect(route(photo(8400, 5600, [node('sharpen')]), 0.17)).toBe('photo');
    const larger = photo(9504, 6336, [node('sharpen')]);
    expect(route(larger, 0.67)).toBe('window');
    expect(route(larger, 0.33)).toBe('screen');
    // A turned layer has no window, so there is nothing smaller than the whole photo to draw.
    expect(route(photo(9504, 6336, [node('sharpen')], 10), 0.67)).toBe('screen');
    expect(route(photo(6000, 4000, [node('sharpen')], 10), 0.67)).toBe('photo');
  });

  it('does not change with pan, so moving the view rebuilds nothing', () => {
    const document = photo(6000, 4000, [node('clarity')]);
    for (const pan of [0, -700, -3000, 400]) expect(route(document, 0.67, pan)).toBe('window');
  });
});
