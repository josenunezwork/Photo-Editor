import { expect, it } from 'vitest';

import { movedBox } from './carriedPixelBox';
import { transformDocumentGeometryResourceBundle } from './documentGeometryResources';
import type { RawTextureSnapshot } from './gl/rawTextureSnapshot';

it.each(['flip-horizontal', 'flip-vertical', 'rotate-180', 'rotate-90-cw', 'rotate-90-ccw'] as const)('puts the box where %s puts the pixels', kind => {
  const width = 7, height = 5, turned = kind.startsWith('rotate-90'), box = { x: 1, y: 2, w: 3, h: 2 };
  const data = new Uint8Array(width * height * 4);
  // Rows of a texture run from the bottom up.
  for (let y = box.y; y < box.y + box.h; y += 1) for (let x = box.x; x < box.x + box.w; x += 1) data[((height - 1 - y) * width + x) * 4 + 3] = 255;
  const source: RawTextureSnapshot = { version: 1, role: 'resource-color', origin: 'webgl-lower-left', storage: 'rgba8', width, height, data };
  const entry = { layerId: 'a', source: true, mask: false }, after = turned ? { width: height, height: width } : { width, height };
  const moved = transformDocumentGeometryResourceBundle(
    { operation: { kind }, beforePlan: [{ ...entry, width, height }], afterPlan: [{ ...entry, ...after }] },
    { entries: [{ layerId: 'a', source, mask: null }], byteLength: data.byteLength }, 1 << 20,
  ).entries[0]!.source!;
  const seen: { x: number; y: number }[] = [];
  for (let y = 0; y < after.height; y += 1) for (let x = 0; x < after.width; x += 1) {
    if (moved.data[((after.height - 1 - y) * after.width + x) * 4 + 3]! > 0) seen.push({ x, y });
  }
  const x = Math.min(...seen.map(at => at.x)), y = Math.min(...seen.map(at => at.y));
  expect(movedBox({ kind }, { width, height }, box)).toEqual({ x, y, w: Math.max(...seen.map(at => at.x)) - x + 1, h: Math.max(...seen.map(at => at.y)) - y + 1 });
});
