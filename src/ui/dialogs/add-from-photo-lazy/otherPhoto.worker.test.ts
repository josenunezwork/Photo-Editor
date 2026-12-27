import { afterEach, describe, expect, it, vi } from 'vitest';

import { completeMark } from '@/ui/canvas/move-thing-lazy/completeMark';

import { handleOtherPhotoRequest, type CutThing, type OtherPhotoState } from './otherPhoto.worker';
import { OPEN_GROUND, settleMark } from './settleMark';

function filledRgba(width: number, height: number, rgba: readonly [number, number, number, number]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let at = 0; at < data.length; at += 4) {
    data[at] = rgba[0];
    data[at + 1] = rgba[1];
    data[at + 2] = rgba[2];
    data[at + 3] = rgba[3];
  }
  return data;
}

describe('otherPhoto.worker', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('copies an ImageBitmap into RAM on open and closes it, so clearing the bitmap later cannot blank cut()', async () => {
    const width = 24, height = 24;
    let backing = filledRgba(width, height, [180, 90, 40, 255]);
    const close = vi.fn(() => { backing = new Uint8Array(width * height * 4); });

    class FakeImageBitmap {
      readonly width = width;
      readonly height = height;
      close = close;
    }

    class FakeOffscreenCanvas {
      width: number;
      height: number;
      private pixels: Uint8ClampedArray;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this.pixels = new Uint8ClampedArray(w * h * 4);
      }
      getContext() {
        return {
          imageSmoothingQuality: 'high',
          clearRect: () => { this.pixels.fill(0); },
          putImageData: (image: { data: Uint8ClampedArray }) => { this.pixels.set(image.data); },
          drawImage: (_source: unknown, sx: number, sy: number, sw: number, sh: number) => {
            for (let row = 0; row < sh; row += 1) {
              const from = ((sy + row) * width + sx) * 4;
              this.pixels.set(backing.subarray(from, from + sw * 4), row * sw * 4);
            }
          },
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(this.pixels.slice(0, w * h * 4)),
          }),
        };
      }
    }

    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);

    const state: OtherPhotoState = { photo: null };
    const bitmap = new FakeImageBitmap() as unknown as ImageBitmap;
    await handleOtherPhotoRequest({ id: 1, kind: 'open', photo: bitmap }, state);
    // The bitmap was read and closed immediately during open; its backing is now all zeros.
    expect(close).toHaveBeenCalledTimes(1);
    expect(backing.every((value) => value === 0)).toBe(true);

    const mark = new Float32Array(width * height);
    for (let y = 6; y < 18; y += 1) for (let x = 6; x < 18; x += 1) mark[y * width + x] = 1;
    const cut = await handleOtherPhotoRequest({ id: 2, kind: 'cut', mark, width, height }, state) as CutThing | null;
    expect(cut).not.toBeNull();
    let opaque = 0;
    for (let at = 0; at < cut!.mask.length; at += 1) {
      if (cut!.mask[at]! > 0.5 && cut!.data[at * 4 + 3]! === 255) opaque += 1;
    }
    expect(opaque).toBeGreaterThan(50);
  });

  it('returns null from cut() when the held pixels are all transparent', async () => {
    const width = 20, height = 20;
    const state: OtherPhotoState = { photo: null };
    await handleOtherPhotoRequest({ id: 1, kind: 'open', photo: { width, height, data: new Uint8Array(width * height * 4) } }, state);
    const mark = new Float32Array(width * height);
    for (let y = 5; y < 15; y += 1) for (let x = 5; x < 15; x += 1) mark[y * width + x] = 1;
    const cut = await handleOtherPhotoRequest({ id: 2, kind: 'cut', mark, width, height }, state);
    expect(cut).toBeNull();
  });

  it('keeps a pale shoe sole behind an outer edge and opens an enclosed handle loop on patterned ground', () => {
    const width = 140, height = 120, data = new Uint8Array(width * height * 4), mark = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      // Patterned wood-like ground so flat-studio opening tests abstain.
      const grain = ((x + y * 2) % 7 < 3 ? 10 : -10) + ((y % 11 === 0) ? -14 : 0);
      let r = 205 + grain, g = 188 + grain, b = 162 + grain;
      // Terracotta body [30..80, 26..84] + thin handle loop [80..104, 38..72] enclosing patterned ground [80..98, 44..66].
      const inBody = x >= 30 && x < 80 && y >= 26 && y < 84;
      const inLoopOuter = x >= 80 && x < 104 && y >= 38 && y < 72;
      const inHole = x >= 80 && x < 98 && y >= 44 && y < 66;
      // Pale white rim/sole at bottom [30..80, 84..92] with a clear outer edge against the warmer ground.
      const inSole = x >= 30 && x < 80 && y >= 84 && y < 92;
      if (inBody || (inLoopOuter && !inHole)) { r = 172; g = 86; b = 52; }
      else if (inSole) { r = 236; g = 234; b = 228; }
      if (inBody || inLoopOuter || inSole) mark[i] = 1;
      data.set([r, g, b, 255], i * 4);
    }
    const settled = settleMark(mark, { width, height, data });
    // Pale sole is preserved (never punched out as leaked ground).
    expect(settled[88 * width + 55]!).toBeGreaterThanOrEqual(0.5);
    // Enclosed patterned ground inside the thin handle loop is opened.
    expect(settled[55 * width + 89]!).toBe(OPEN_GROUND);
    // Body and handle rim remain solid.
    expect(settled[55 * width + 55]!).toBeGreaterThanOrEqual(0.5);
    expect(settled[55 * width + 101]!).toBeGreaterThanOrEqual(0.5);
  });

  it('does not punch out a rounded ground-colored badge inside a solid bag', () => {
    const width = 140, height = 140, data = new Uint8Array(width * height * 4), mark = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x, inBag = x >= 26 && x < 114 && y >= 24 && y < 116;
      const inBadge = Math.hypot(x - 92, y - 46) <= 12;
      const grain = (x + y * 2) % 5 < 2 ? 6 : -6;
      const rgb = inBag ? (inBadge ? [196, 182, 158] : [36, 44, 62]) : [198 + grain, 184 + grain, 160 + grain];
      if (inBag) mark[i] = 1;
      data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i * 4);
    }
    const settled = settleMark(mark, { width, height, data });
    expect(settled[46 * width + 92]!).toBeGreaterThanOrEqual(0.5);
  });

  it('completeMark recovers a crisp dark border on a light sign over a mid-gray wall', () => {
    const width = 180, height = 140, data = new Uint8Array(width * height * 4), mark = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = y * width + x, inSign = x >= 40 && x < 140 && y >= 34 && y < 106;
      const inRim = inSign && (x < 46 || x >= 134 || y < 40 || y >= 100);
      const rgb = !inSign ? [176, 174, 170] : inRim ? [38, 38, 40] : [232, 228, 220];
      // Initial mark includes most of the sign and its bottom/right border, missing the top border.
      if (inSign && y >= 40) mark[i] = 1;
      data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i * 4);
    }
    const completed = completeMark(mark, { width, height, data });
    let recovered = 0;
    for (let y = 34; y < 40; y += 1) for (let x = 46; x < 134; x += 1) if (completed[y * width + x]! >= 0.5) recovered += 1;
    expect(recovered).toBeGreaterThan(6 * 88 * 0.75);
  });
});
