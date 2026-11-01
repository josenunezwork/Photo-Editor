import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import * as digest from '@/lib/automation/core/digest';
import * as pngWriter from '@/lib/export/pngWriter';
import { buildGeneralImageCohortContactSheet, type GeneralImageCohortContactSheetSource } from './cohortContactSheet';

async function source(width: number, height: number, pixel: readonly number[] = [255, 0, 0, 255]): Promise<GeneralImageCohortContactSheetSource> {
  const rgba = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < rgba.length; offset += 4) rgba.set(pixel, offset);
  return { width, height, sourcePixelDigest: await digest.sha256Bytes(rgba), readPixels: async () => new Uint8Array(rgba) };
}
const current = { isCurrent: () => true };
afterEach(() => vi.restoreAllMocks());

describe('deterministic cohort contact sheet', () => {
  it('binds exact decoded samples, geometry and numeric indexes to stable preview bytes', async () => {
    const sources = [await source(2, 1), await source(1, 2, [0, 255, 0, 255])];
    const first = await buildGeneralImageCohortContactSheet(sources, current);
    const second = await buildGeneralImageCohortContactSheet(sources, current);
    expect(first.png).toEqual(second.png);
    expect(first.sheetDigest).toBe(second.sheetDigest);
    expect(first.identity).toMatchObject({ width: 1152, height: 320, cells: [
      { index: 0, sourcePixelDigest: sources[0]!.sourcePixelDigest, sourceWidth: 2, sourceHeight: 1, x: 0, y: 0, width: 384, height: 320 },
      { index: 1, sourcePixelDigest: sources[1]!.sourcePixelDigest, sourceWidth: 1, sourceHeight: 2, x: 384, y: 0, width: 384, height: 320 },
    ] });
    expect(first.identity.pngSha256).toBe(await digest.sha256Bytes(first.png));
    const decoded = await decodePngPixels(first.png);
    const at = (x: number, y: number) => Array.from(decoded.data.subarray((y * decoded.width + x) * 4, (y * decoded.width + x) * 4 + 4));
    expect(at(191, 171)).toEqual([255, 0, 0, 255]);
    expect(at(575, 171)).toEqual([0, 255, 0, 255]);
    expect(at(8, 4)).toEqual([240, 240, 240, 255]);
  });

  it('renders transparency on a deterministic checker without changing admitted source bytes', async () => {
    const rgba = Uint8Array.from([200, 100, 37, 0]);
    const supplied = new Uint8Array(rgba);
    const result = await buildGeneralImageCohortContactSheet([{ width: 1, height: 1, sourcePixelDigest: await digest.sha256Bytes(rgba), readPixels: async () => supplied }], current);
    expect(Array.from(rgba)).toEqual([200, 100, 37, 0]);
    expect(Array.from(supplied)).toEqual([0, 0, 0, 0]);
    const decoded = await decodePngPixels(result.png);
    const offset = (171 * decoded.width + 191) * 4;
    expect(Array.from(decoded.data.subarray(offset, offset + 4))).toEqual([192, 192, 192, 255]);
  });

  it('fits extreme aspect ratios inside the fixed image area without stretching or upscaling', async () => {
    const result = await buildGeneralImageCohortContactSheet([await source(1000, 1), await source(1, 1000, [0, 255, 0, 255])], current);
    const decoded = await decodePngPixels(result.png);
    const pixel = (x: number, y: number) => Array.from(decoded.data.subarray((y * decoded.width + x) * 4, (y * decoded.width + x) * 4 + 4));
    expect(pixel(8, 171)).toEqual([255, 0, 0, 255]);
    expect(pixel(7, 171)).toEqual([32, 32, 32, 255]);
    expect(pixel(575, 32)).toEqual([0, 255, 0, 255]);
    expect(pixel(575, 31)).toEqual([32, 32, 32, 255]);
  });

  it('refuses invalid count, source size, aggregate pixels and substituted source bytes before producing a sheet', async () => {
    const one = await source(1, 1);
    for (const sources of [[], Array.from({ length: 13 }, () => one), [{ ...one, width: 2_000_001 }],
      Array.from({ length: 7 }, (_, index) => ({ ...one, width: 2000, height: 1000, sourcePixelDigest: String(index).repeat(64) }))]) {
      await expect(buildGeneralImageCohortContactSheet(sources, current)).rejects.toThrow();
    }
    const readPixels = vi.fn(async () => Uint8Array.from([0, 0, 0, 255]));
    await expect(buildGeneralImageCohortContactSheet([{ ...one, readPixels }], current)).rejects.toThrow('Contact sheet source identity changed.');
  });

  it('releases each source buffer before loading the next and stops after an asynchronous stale read', async () => {
    const first = await source(1, 1);
    const second = await source(1, 1, [0, 255, 0, 255]);
    const firstBytes = Uint8Array.from([255, 0, 0, 255]);
    const secondRead = vi.fn(async () => { expect(firstBytes.every(value => value === 0)).toBe(true); return Uint8Array.from([0, 255, 0, 255]); });
    await buildGeneralImageCohortContactSheet([{ ...first, readPixels: async () => firstBytes }, { ...second, readPixels: secondRead }], current);
    expect(secondRead).toHaveBeenCalledOnce();
    const controller = new AbortController();
    const staleBytes = Uint8Array.from([255, 0, 0, 255]);
    await expect(buildGeneralImageCohortContactSheet([{ ...first, readPixels: async () => { controller.abort(); return staleBytes; } }, second], { signal: controller.signal, isCurrent: () => true })).rejects.toMatchObject({ name: 'AbortError' });
    expect(staleBytes.every(value => value === 0)).toBe(true);
  });

  it('checks currentness after hashing preview bytes', async () => {
    const one = await source(1, 1);
    const originalHash = digest.sha256Bytes;
    const controller = new AbortController();
    let calls = 0;
    vi.spyOn(digest, 'sha256Bytes').mockImplementation(async (...args) => { const result = await originalHash(...args); if (++calls === 2) controller.abort(); return result; });
    await expect(buildGeneralImageCohortContactSheet([one], { signal: controller.signal, isCurrent: () => true })).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('bounds twelve members and final PNG bytes, and checks currentness before reading', async () => {
    const sources = await Promise.all(Array.from({ length: 12 }, (_, index) => source(1, 1, [index, 0, 0, 255])));
    const full = await buildGeneralImageCohortContactSheet(sources, current);
    expect(full.identity).toMatchObject({ width: 1152, height: 1280 });
    expect(full.png.byteLength).toBeLessThanOrEqual(6_000_000);
    const readPixels = vi.fn(sources[0]!.readPixels);
    await expect(buildGeneralImageCohortContactSheet([{ ...sources[0]!, readPixels }], { isCurrent: () => false })).rejects.toMatchObject({ name: 'AbortError' });
    expect(readPixels).not.toHaveBeenCalled();
    vi.spyOn(pngWriter, 'encodeRgba8Png').mockReturnValue(new Uint8Array(6_000_001));
    await expect(buildGeneralImageCohortContactSheet([sources[0]!], current)).rejects.toThrow('Contact sheet preview exceeds its byte limit.');
  });

});
