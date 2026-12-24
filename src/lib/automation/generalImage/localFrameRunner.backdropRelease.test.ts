import { describe, expect, it, vi } from 'vitest';
import { findBackdropInMatte } from '@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte';
import { generalImageRetainedFrameMatte } from './framingRaster';
import { executeLocalPhotoFrame, renderRetainedLocalPhotoFrame, type LocalFrameBackdropRelease } from './localFrameRunner';
import { localMethodWorkingSource } from './methodLocalSubject';

const SIZE = 480;
type Shape = (x: number, y: number) => boolean;
const box = (l: number, t: number, r: number, b: number): Shape => (x, y) => x >= l && x < r && y >= t && y < b;
const oval = (cx: number, cy: number, rx: number, ry: number): Shape => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const body = box(154, 169, 316, 376);
const handleOuter: Shape = (x, y) => oval(336, 270, 48, 70)(x, y) && x > 300;
const handleGap: Shape = (x, y) => oval(336, 270, 23, 41)(x, y) && x > 323;
const handle: Shape = (x, y) => handleOuter(x, y) && !handleGap(x, y);

/** A terracotta mug with a handle on a light, slightly uneven backdrop, and the matte a coarse cut-out gives it: the gap
 * inside the handle counted as product. */
function mugPhoto() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const matte = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x, px = x + 0.5, py = y + 0.5;
      const product = body(px, py) || handle(px, py);
      const mottle = ((Math.imul(x * 73856093 ^ y * 19349663, 2654435761) >>> 0) % 7) - 3;
      const light = 236 - Math.round(8 * y / SIZE) + mottle;
      data.set(product ? [188, 96, 64, 255] : [light, light - 1, light - 3, 255], i * 4);
      matte[i] = product || handleGap(px, py) ? 255 : 0;
    }
  }
  return { image: { width: SIZE, height: SIZE, data }, matte };
}

const transparent = {
  frame: false, square: false, ratio: null, size: null, margin: null, marginPixels: null,
  background: { kind: 'transparent', rgb: [0, 0, 0], label: '', isWhiteStudio: false },
} as const;

const release: LocalFrameBackdropRelease = (width, height, rgba, matte) => findBackdropInMatte(width, height, rgba, matte)?.most ?? null;

function run(options?: Parameters<typeof executeLocalPhotoFrame>[4], sourceAlphaCutout = false) {
  const { image, matte } = mugPhoto();
  const facts = { matte, working: localMethodWorkingSource({ width: SIZE, height: SIZE, rgba: image.data }), workingAlpha: null,
    sourceAlphaCutout, refractiveTrimap: false };
  const result = executeLocalPhotoFrame(transparent, image, image, facts, options);
  expect(result).not.toBeNull();
  return { image, result: result! };
}

function mean(plane: Uint8Array, shape: Shape, stride = 1, offset = 0): number {
  let sum = 0, n = 0;
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (!shape(i % SIZE + 0.5, Math.floor(i / SIZE) + 0.5)) continue;
    sum += plane[i * stride + offset]!;
    n++;
  }
  return sum / n;
}

describe('a new cut-out releasing the backdrop its matte holds', () => {
  it('opens the gap inside a handle in the draft, in the kept matte and in the Keep replay, and keeps the mug', () => {
    const { image, result } = run({ releaseBackdrop: release });
    const kept = generalImageRetainedFrameMatte(result.frame)!.alpha;
    expect(mean(kept, handleGap)).toBeLessThan(5);
    expect(mean(kept, body)).toBe(255);
    expect(mean(result.rgba, handleGap, 4, 3)).toBeLessThan(5);
    expect(mean(result.rgba, body, 4, 3)).toBe(255);
    // Keep replays the matte the draft kept, so the two agree pixel for pixel.
    const replay = renderRetainedLocalPhotoFrame(image, result.frame.transform.output, result.frame);
    expect(replay).toEqual(result.rgba);
  });

  it('keeps a detached part the main product says nothing about, even when the release would clear everything', () => {
    // Beside the mug a separate green tag, too small to be a product of its own.
    const tag = box(40, 420, 80, 450), { image, matte } = mugPhoto();
    for (let i = 0; i < matte.length; i++) if (tag(i % SIZE + 0.5, Math.floor(i / SIZE) + 0.5)) { matte[i] = 255; image.data.set([40, 140, 70, 255], i * 4); }
    const facts = { matte, working: localMethodWorkingSource({ width: SIZE, height: SIZE, rgba: image.data }), workingAlpha: matte,
      sourceAlphaCutout: false, refractiveTrimap: false };
    let mainOnTag = 255;
    const result = executeLocalPhotoFrame(transparent, image, image, facts, { releaseBackdrop: (width, height, rgba, main) => {
      mainOnTag = mean(main, tag);
      const most = findBackdropInMatte(width, height, rgba, main)!.most!;
      return most.map((value, i) => Math.min(value, main[i]!));
    } })!;
    expect(mainOnTag).toBe(0);
    const kept = generalImageRetainedFrameMatte(result.frame)!.alpha;
    expect(mean(kept, tag)).toBe(255);
    expect(mean(kept, handleGap)).toBeLessThan(5);
  });

  it('changes nothing for a caller that does not ask for it, nor when the release finds nothing', () => {
    const before = run();
    expect(mean(generalImageRetainedFrameMatte(before.result.frame)!.alpha, handleGap)).toBe(255);
    const none = run({ releaseBackdrop: () => null });
    expect(none.result.rgba).toEqual(before.result.rgba);
    expect(none.result.frame).toEqual(before.result.frame);
  });

  it('never asks for a release on a photo that already has its own transparency', () => {
    const spy = vi.fn(release);
    run({ releaseBackdrop: spy }, true);
    expect(spy).not.toHaveBeenCalled();
  });
});
