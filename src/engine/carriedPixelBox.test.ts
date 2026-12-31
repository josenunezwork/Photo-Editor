import { expect, it } from 'vitest';

import { carryTextureBox, movedBox, noteTextureBox, textureBox } from './carriedPixelBox';
import { transformDocumentGeometryResourceBundle } from './documentGeometryResources';
import type { RawTextureSnapshot } from './gl/rawTextureSnapshot';
import type { Texture } from './gl/texture';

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

it('forgets the box when a brush paints on the layer, before a turn and after it', () => {
  const texture = () => ({ storageMutationGeneration: 0 }) as Texture, box = { x: 1, y: 2, w: 3, h: 2 }, size = { width: 7, height: 5 };
  let revision = 4;
  const before = texture(), turned = texture(), again = texture();
  noteTextureBox(before, box, () => revision);
  carryTextureBox({ kind: 'rotate-180' }, size, before, turned);
  revision += 1; // The turn is reported.
  expect(textureBox(turned)).toEqual({ x: 3, y: 1, w: 3, h: 2 });
  revision += 1; // A stroke, drawn by the card: the texture's own count stays.
  expect(textureBox(turned)).toBeUndefined();
  carryTextureBox({ kind: 'rotate-180' }, size, turned, again);
  revision += 1;
  expect(textureBox(again)).toBeUndefined();
});
