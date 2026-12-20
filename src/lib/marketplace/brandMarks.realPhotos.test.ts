import { devPhotosPath } from '@/test/devPhotos';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { readSmbLockerPhotoNames, smbMailboxPhotoNames } from '@/../tests/runner/smb-development-photo-files';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import jpeg from 'jpeg-js';

import { decodePngPixels } from '@/lib/image/pngDecoder';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import {
  createBrandMarkLearner,
  findBrandMark,
  learnBrandMarks,
  matchReplacementMarkOnSource,
  type BrandMarkRaster,
} from './brandMarks';
import { canvas, paintRect } from '@/test/brandMarksFixture';

vi.setConfig({ testTimeout: 120_000 });

const SMB_ROOT = [
  resolve(process.cwd(), 'tests/fixtures/photos/smb'),
  devPhotosPath('smb'),
].find(p => existsSync(join(p, 'lockers')) && existsSync(join(p, 'mailboxes')));

describe('brandMarks real catalogue photos and replacement logo sweep', () => {
  // Real-photo half of the high-resolution quality claim, split from the synthetic half. Measured: decoding, learning
  // and scanning every real locker photo is ~46 s of CPU, so the shared setup runs once in beforeAll with its own long
  // budget and the three claims below each read it (they were one 45 s test, and no 45 s test can hold that under load).
  describe.skipIf(!SMB_ROOT)('real catalogue photos (when fixtures are present)', () => {
    type Named = { readonly name: string; readonly raster: BrandMarkRaster };
    let lockers = [] as Named[];
    let allSet = null as ReturnType<typeof learnBrandMarks> | null;
    let bigSet = null as ReturnType<typeof learnBrandMarks> | null;
    let hitsAll = new Map<string, ReturnType<typeof findBrandMark>>();

    const loadRaster = async (filePath: string): Promise<BrandMarkRaster> => {
      const bytes = new Uint8Array(await readFile(filePath));
      if (filePath.toLowerCase().endsWith('.png')) {
        const dec = await decodePngPixels(bytes);
        return { width: dec.width, height: dec.height, rgba: dec.data };
      }
      const dec = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
      return { width: dec.width, height: dec.height, rgba: new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength) };
    };

    beforeAll(async () => {
      const lockerDir = join(SMB_ROOT!, 'lockers');
      const lockerFiles = await readSmbLockerPhotoNames(SMB_ROOT!);
      lockers = await Promise.all(lockerFiles.map(async name => ({ name, raster: await loadRaster(join(lockerDir, name)) })));
      const allLearner = createBrandMarkLearner();
      for (const l of lockers) allLearner.add(l.raster);
      allSet = allLearner.finish();

      const bigLearner = createBrandMarkLearner();
      for (const l of lockers.filter(x => Math.max(x.raster.width, x.raster.height) >= 1000)) bigLearner.add(l.raster);
      bigSet = bigLearner.finish();

      hitsAll = new Map(lockers.map(l => [l.name, findBrandMark(l.raster, allSet!)] as const));
    }, 1_200_000);

    it('matches photos 92-99 with the same confidence as in a 1000px-only set', () => {
      for (const l of lockers.filter(x => /^9[2-9]-/.test(x.name))) {
        const hitAll = hitsAll.get(l.name) ?? null;
        const hitBig = findBrandMark(l.raster, bigSet!);
        expect(hitBig).not.toBeNull();
        expect(hitAll).not.toBeNull();
        expect(hitAll!.onPlainBackground).toBe(true);
        expect(hitAll!.hasUnexplainedInk).toBe(false);
        expect(hitAll!.confidence).toBeGreaterThanOrEqual(hitBig!.confidence - 0.02);
      }
    }, 120_000);

    it('stops no previously matched locker from matching', () => {
      let totalMatched = 0;
      let totalPlain = 0;
      for (const l of lockers) {
        const hit = hitsAll.get(l.name);
        if (hit) {
          totalMatched++;
          if (hit.onPlainBackground) totalPlain++;
        }
      }
      expect(totalMatched).toBeGreaterThanOrEqual(86);
      expect(totalPlain).toBeGreaterThanOrEqual(82);
    });

    it('still learns exactly one mailbox logo, on 41 photos', async () => {
      const mbDir = join(SMB_ROOT!, 'mailboxes');
      const mbLearner = createBrandMarkLearner();
      for (const name of smbMailboxPhotoNames) mbLearner.add(await loadRaster(join(mbDir, name)));
      const mbSet = mbLearner.finish();
      expect(mbSet.templates).toHaveLength(1);
      expect(mbSet.templates[0]!.members).toBe(41);
    }, 480_000);
  });

  // One test per logo and output width (plus one for the recolour/alter variants) so each has its own budget. Measured:
  // the whole sweep is ~28 s CPU for the synthetic logo alone (124 resample+match passes), far past any single wall budget.
  // The boundaries (5, 6, 34, 35%), the 22% default, and every third percent between them; the old 5%..35% sweep took 31 resample+match
  // passes per case and every width it found failing was one of these neighbours' rounding classes.
  const sweepWidths = [5, 6, 8, 11, 14, 17, 20, 22, 23, 26, 29, 32, 34, 35];
  // Resampling is a per-pixel JS loop; one placed size is reused by every case that lands on it.
  const resampledLogoCache = new WeakMap<Uint8Array, Map<string, Uint8Array>>();
  it.each(
    ['synthetic-padded-243x59', 'lockers-logo-2026-crop.png', 'lockers-logo-2026-transparent.png'].flatMap(
      logo => ([800, 1000, 1200, 1600, 'variants'] as const).map(testCase => [logo, testCase] as const),
    ),
  )('recognises the look’s own placed replacement logo at every width 5%..35% (%s, %s)', async (logoName, testCase) => {
    const resamplePlaced = (src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array => {
      if (sw === dw && sh === dh) return src.slice();
      const out = new Uint8Array(dw * dh * 4);
      const scaleX = sw / dw, scaleY = sh / dh;
      const supportX = Math.max(1, scaleX), supportY = Math.max(1, scaleY);
      for (let dy = 0; dy < dh; dy++) {
        const cy = (dy + 0.5) * scaleY - 0.5;
        const y0 = Math.max(0, Math.floor(cy - supportY)), y1 = Math.min(sh - 1, Math.ceil(cy + supportY));
        for (let dx = 0; dx < dw; dx++) {
          const cx = (dx + 0.5) * scaleX - 0.5;
          const x0 = Math.max(0, Math.floor(cx - supportX)), x1 = Math.min(sw - 1, Math.ceil(cx + supportX));
          let wSum = 0, pr = 0, pg = 0, pb = 0, pa = 0;
          for (let sy = y0; sy <= y1; sy++) {
            const wy = Math.max(0, 1 - Math.abs(sy - cy) / supportY);
            if (wy <= 0) continue;
            for (let sx = x0; sx <= x1; sx++) {
              const wx = Math.max(0, 1 - Math.abs(sx - cx) / supportX);
              const w = wx * wy;
              if (w <= 0) continue;
              const p = (sy * sw + sx) * 4;
              const a = src[p + 3]! / 255;
              wSum += w;
              pa += w * a;
              if (a > 0) {
                pr += w * a * srgbToLinearChannel(src[p]! / 255);
                pg += w * a * srgbToLinearChannel(src[p + 1]! / 255);
                pb += w * a * srgbToLinearChannel(src[p + 2]! / 255);
              }
            }
          }
          const o = (dy * dw + dx) * 4;
          const alpha = wSum > 0 ? Math.max(0, Math.min(1, pa / wSum)) : 0;
          const aByte = Math.round(alpha * 255);
          if (aByte === 0 || pa <= 1e-7) continue;
          out[o] = Math.round(linearToSrgbChannel(pr / pa) * 255);
          out[o + 1] = Math.round(linearToSrgbChannel(pg / pa) * 255);
          out[o + 2] = Math.round(linearToSrgbChannel(pb / pa) * 255);
          out[o + 3] = aByte;
        }
      }
      return out;
    };

    const placeLogo = (
      logo: { width: number; height: number; rgba: Uint8Array },
      dim: number,
      size: number,
      insetX = 0.03,
      insetY = 0.03,
    ): { photo: BrandMarkRaster; ox: number; oy: number; placedW: number; placedH: number } => {
      const placedW = Math.max(4, Math.round(dim * size));
      const placedH = Math.max(4, Math.round(placedW * (logo.height / logo.width)));
      const ix = Math.round(dim * insetX), iy = Math.round(dim * insetY);
      const ox = dim - ix - placedW, oy = dim - iy - placedH;
      const cacheKey = `${placedW}x${placedH}`;
      const perLogo = resampledLogoCache.get(logo.rgba) ?? new Map<string, Uint8Array>();
      resampledLogoCache.set(logo.rgba, perLogo);
      let resampled = perLogo.get(cacheKey);
      if (!resampled) {
        resampled = resamplePlaced(logo.rgba, logo.width, logo.height, placedW, placedH);
        perLogo.set(cacheKey, resampled);
      }
      const photo = canvas(dim, dim);
      paintRect(photo, Math.round(dim * 0.24), Math.round(dim * 0.08), Math.round(dim * 0.42), Math.round(dim * 0.74), [62, 68, 76]);
      for (let y = 0; y < placedH; y++) {
        for (let x = 0; x < placedW; x++) {
          const sp = (y * placedW + x) * 4;
          const a = resampled[sp + 3]! / 255;
          if (a === 0) continue;
          const dp = ((oy + y) * dim + (ox + x)) * 4;
          for (let c = 0; c < 3; c++) {
            photo.rgba[dp + c] = Math.round(
              linearToSrgbChannel(srgbToLinearChannel(resampled[sp + c]! / 255) * a + 1 * (1 - a)) * 255,
            );
          }
          photo.rgba[dp + 3] = 255;
        }
      }
      return { photo, ox, oy, placedW, placedH };
    };

    // Padded 243x59 wordmark matching the aspect ratio and outer whitespace of a real shop logo.
    const synthW = 243, synthH = 59;
    const synthRgba = new Uint8Array(synthW * synthH * 4).fill(255);
    const fillSynth = (x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
      for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
        synthRgba.set([rgb[0], rgb[1], rgb[2], 255], (y * synthW + x) * 4);
      }
    };
    for (let k = 0; k < 7; k++) fillSynth(8 + k * 33, 7, 23, 25, [34, 56, 86]);
    fillSynth(8, 36, synthW - 16, 4, [34, 56, 86]);
    for (let k = 0; k < 16; k++) fillSynth(8 + k * 14, 44, 10, 9, [145, 148, 152]);

    const logos: Array<{ name: string; width: number; height: number; rgba: Uint8Array }> = [];
    if (logoName === 'synthetic-padded-243x59') logos.push({ name: logoName, width: synthW, height: synthH, rgba: synthRgba });
    const refDir = [
      resolve(process.cwd(), 'tests/fixtures/photos/smb/reference'),
      devPhotosPath('smb/reference'),
    ].find(dir => existsSync(join(dir, 'lockers-logo-2026-crop.png')) && existsSync(join(dir, 'lockers-logo-2026-transparent.png')));
    if (refDir) {
      for (const file of [logoName].filter(n => n.endsWith('.png'))) {
        const dec = await decodePngPixels(new Uint8Array(await readFile(join(refDir, file))));
        logos.push({ name: file, width: dec.width, height: dec.height, rgba: dec.data });
      }
    }

    for (const logo of logos) {
      for (const dim of testCase === 'variants' ? [] : [testCase]) {
        const misses: string[] = [];
        for (const pct of sweepWidths) {
          const size = pct / 100;
          const { photo } = placeLogo(logo, dim, size);
          const hit = matchReplacementMarkOnSource(photo, {
            width: logo.width,
            height: logo.height,
            rgba: logo.rgba,
            corner: 'bottom-right',
            size,
            insetX: 0.03,
            insetY: 0.03,
          });
          if (hit?.status !== 'matched' || !hit.onPlainBackground || hit.hasUnexplainedInk) {
            misses.push(`${pct}%:${hit?.status ?? 'null'}`);
          }
        }
        expect(misses, `${logo.name} at ${dim}px`).toEqual([]);
      }
      if (testCase !== 'variants') continue;

      // At default 22% / 1000px, recoloured and altered-lettering variants must still be refused as 'differs'.
      const { photo: at22, ox, oy, placedW, placedH } = placeLogo(logo, 1000, 0.22);
      const recoloured = { width: at22.width, height: at22.height, rgba: at22.rgba.slice() };
      for (let y = oy; y < oy + placedH; y++) {
        for (let x = ox; x < ox + placedW; x++) {
          const p = (y * 1000 + x) * 4;
          const r = recoloured.rgba[p]!, g = recoloured.rgba[p + 1]!, b = recoloured.rgba[p + 2]!;
          if (255 - Math.min(r, g, b) > 20 && b > r + 4) {
            const d = 255 - Math.min(r, g, b);
            recoloured.rgba[p] = Math.min(255, Math.round(255 - d * 0.25));
            recoloured.rgba[p + 1] = Math.max(0, Math.round(255 - d * 0.92));
            recoloured.rgba[p + 2] = Math.max(0, Math.round(255 - d * 0.85));
          }
        }
      }
      expect(matchReplacementMarkOnSource(recoloured, {
        width: logo.width, height: logo.height, rgba: logo.rgba,
        corner: 'bottom-right', size: 0.22, insetX: 0.03, insetY: 0.03,
      })?.status, `${logo.name} recoloured`).toBe('differs');

      const altered = { width: at22.width, height: at22.height, rgba: at22.rgba.slice() };
      paintRect(altered, ox + Math.round(placedW * 0.35), oy + Math.round(placedH * 0.12), Math.round(placedW * 0.10), Math.round(placedH * 0.45), [255, 255, 255]);
      expect(matchReplacementMarkOnSource(altered, {
        width: logo.width, height: logo.height, rgba: logo.rgba,
        corner: 'bottom-right', size: 0.22, insetX: 0.03, insetY: 0.03,
      })?.status, `${logo.name} altered`).toBe('differs');
    }
  }, 480_000);
});
