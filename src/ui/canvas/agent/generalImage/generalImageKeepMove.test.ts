import { expect, it } from 'vitest';

import type { GeneralImageFrameTransform } from '@/lib/automation/generalImage/framing';
import { renderGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { createDocument } from '@/model/Document';
import { createSavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask } from '@/model/Selection';

import { frameKeepMove } from './generalImageKeepMove';

const photo = { width: 200, height: 120 }, output = { width: 150, height: 180 };
const onSpot = (at: number) => at % 200 >= 120 && at % 200 < 140 && at >= 30 * 200 && at < 42 * 200;

it.each([
  ['moved and scaled', { centerX: 60, centerY: 25, scale: 0.6, rotation: 0 }],
  ['turned', { centerX: 55, centerY: 28, scale: 1.1, rotation: 12 }],
])('puts a saved selection on the thing where a frame has %s it', (_name, laid) => {
  // The transform is written at half size, as a draft on a small copy writes it.
  const transform: GeneralImageFrameTransform = { source: { width: 100, height: 60 }, output: { width: 75, height: 90 }, ...laid };
  const data = Uint8Array.from({ length: 200 * 120 * 4 }, (_, at) => (at % 4 === 3 || onSpot(at >> 2) ? 255 : 0));
  const picture = renderGeneralImageFrame({ ...photo, data: new Uint8ClampedArray(data) }, output, transform, null);
  let x = 0, y = 0, count = 0;
  for (let at = 0; at < output.width * output.height; at += 1) if (picture[at * 4]! > 128) { x += at % output.width + 0.5; y += Math.floor(at / output.width) + 0.5; count += 1; }
  const mask = Float32Array.from({ length: 200 * 120 }, (_, at) => Number(onSpot(at)));
  const record = createSavedSelection({ id: 'spot', name: 'Spot', selection: createSelectionFromNormalizedMask(200, 120, mask) })!;
  const move = frameKeepMove(createDocument({ name: 'Photo', ...photo, layers: [] }), output, transform);
  if (!move || move === 'uneven') throw new Error('The frame moved the photo.');
  const [{ bounds, width }] = move.moveSavedSelections([record], { w: 200, h: 120 }, move.selectionOperation) as [typeof record];
  expect(count).toBeGreaterThan(50);
  expect(width).toBe(output.width);
  expect(Math.abs(bounds.x + bounds.w / 2 - x / count)).toBeLessThan(1.5);
  expect(Math.abs(bounds.y + bounds.h / 2 - y / count)).toBeLessThan(1.5);
});
