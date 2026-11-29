import { expect, it } from 'vitest';
import { inferRequestedTextBadgeColour, overlayStrokeFootprint, scopedOverlayStrokeFootprint } from './overlayStrokeFootprint';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, pixelBoxToNormalizedBox } from './sceneModel';
import { extractSurroundContrastMarkMask } from './sceneModelAnalysis';

it.each([
  ['sticker', 'stickers'], ['badge', 'badges'], ['logo', 'logos'], ['seal', 'seals'],
  ['emblem', 'emblems'], ['mark', 'marks'], ['text', 'texts'], ['watermark', 'watermarks'],
  ['overlay', 'overlays'], ['label', 'labels'], ['stamp', 'stamps'], ['caption', 'captions'],
])('recognizes the same scoped colour for %s and %s', (singular, plural) => {
  for (const noun of [singular, plural]) {
    expect(inferRequestedTextBadgeColour([`red ${noun}`], { isText: true, isBadge: true })).toBe('red');
  }
});

it('recovers diagonal translucent ink on bronze without taking a separate red product block', async () => {
  const width = 320, height = 192;
  const data = new Uint8Array(width * height * 4);
  const ink = new Uint8Array(width * height);
  const block = new Uint8Array(width * height);
  const permission = new Uint8Array(width * height);
  const near = { x: 16, y: 16, width: 288, height: 160 };
  const bronze = [81, 55, 46];
  const red = [105, 10, 17];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const base = x < width / 2 ? [255, 255, 255] : bronze;
      // Offset a row of open letterforms so each stroke crosses the photo on a diagonal.
      const u = (x - 32) % 24, v = y - Math.floor(94 - x * 0.19);
      const letter = x >= 32 && x < 272 && v >= 0 && v < 22 && (u < 4 || (u < 16 && (v < 4 || v >= 18)));
      if (letter) ink[i] = 255;
      if (x >= 241 && x < 285 && y >= 105 && y < 151) block[i] = 255;
      const rgb = block[i] ? [198, 22, 28] : letter ? base.map((value, channel) => Math.round(value * 0.77 + red[channel]! * 0.23)) : base;
      data.set([...rgb, 255], i * 4);
      if (x >= near.x && x < near.x + near.width && y >= near.y && y < near.y + near.height) permission[i] = 255;
    }
  }
  const contrast = extractSurroundContrastMarkMask({ data, width, height }, near)?.core;
  const ordinary = overlayStrokeFootprint(data, width, height, 'red', undefined, permission);
  const { footprint, blockedSolid } = scopedOverlayStrokeFootprint(data, width, height, 'red', near, permission, contrast);
  expect(blockedSolid).toBe(true);
  expect(footprint).not.toBeNull();
  const darkInk = ink.reduce((count, value, i) => count + Number(value > 0 && i % width >= width / 2), 0);
  const recall = (alpha: Uint8Array | undefined) => ink.reduce((count, value, i) =>
    count + Number(value > 0 && i % width >= width / 2 && Boolean(alpha?.[i])), 0) / darkInk;
  expect(recall(ordinary?.alpha)).toBeLessThan(0.98);
  expect(recall(footprint?.alpha)).toBeGreaterThanOrEqual(0.98);
  expect(footprint?.alpha.some((value, i) => value > 0 && (block[i] || !permission[i]))).toBe(false);

  const size = { width, height };
  const scene = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: size, documentRevision: 'scoped-overlay',
    tools: { segmentText: async () => [], segmentBox: async () => [] },
  })!;
  const grounded = await scene.groundPartQuery('mark', {
    kind: 'find', noun: 'red overlay text', count: 'all', near: pixelBoxToNormalizedBox(near, size),
  });
  expect(grounded.status).toBe('resolved');
  expect(scene.getPart('mark')?.provenance).toBe('tier1-mark-stroke');
  expect(scene.getPart('mark')?.mask.resolveWorkingMask()).toEqual(footprint?.alpha);
});
