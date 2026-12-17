import { expect, it } from 'vitest';
import { evaluateGeneratedVsLocalDraft } from './generatedDraftSelection';

const W = 96, H = 96, roi = { x: 0, y: 0, width: W, height: H };
const inside = (x: number, y: number) => x >= 32 && x < 64 && y >= 32 && y < 64;
/** A plain wall with fine grain; `object` is the level drawn inside the matte, null for the bare wall. */
const raster = (object: number | null, jitter = 0) => {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const grain = (x * 7 + y * 13) % 5 - 2, level = (inside(x, y) && object !== null ? object : 170) + grain + (inside(x, y) ? jitter : 0);
    data.set([level, level, level, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
};
const alpha = new Uint8Array(W * H), band = new Uint8Array(W * H);
for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
  if (inside(x, y)) alpha[y * W + x] = 255;
  else if (x >= 26 && x < 70 && y >= 26 && y < 70) band[y * W + x] = 255;
}
const judge = (before: ReturnType<typeof raster>, local: ReturnType<typeof raster>, generated: ReturnType<typeof raster>) =>
  evaluateGeneratedVsLocalDraft({ taskKind: 'clean-plate', before, local, generated, matte: { roi, alpha, band, reliable: true }, core: alpha });

it('counts a reply that gave the object back, re-encoded, as no removal', () => {
  expect(judge(raster(60), raster(150), raster(60, 6))).toMatchObject({ winner: 'local', reason: 'no-op-on-source' });
});

it('does not call a removed object unchanged', () => {
  expect(judge(raster(60), raster(150), raster(null)).reason).not.toBe('no-op-on-source');
});

it('does not call a faint watermark unchanged, where a correct removal moves every pixel only a little', () => {
  expect(judge(raster(184), raster(176), raster(null)).reason).not.toBe('no-op-on-source');
});
