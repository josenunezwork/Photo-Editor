// Verifies catalogue:unmark: shared corner logos (>= 3 distinct photos) are removed only on plain corners,
// unmarked photos stay byte-for-byte identical, and non-plain or touching corners are held.
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { decodeSource } from '../marketplaceBatch/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import { parseUnmarkArgs, unmarkCatalogue } from './unmark';

type Rgb = readonly [number, number, number];

function buildProductPhoto(opts: {
  seed: number;
  width?: number;
  height?: number;
  bg?: Rgb | ((x: number, y: number) => Rgb) | null;
  logo?: 'red-white' | 'dark-gold' | 'none';
  touchLogo?: boolean;
  format?: 'png' | 'jpeg';
  quality?: number;
}): Uint8Array {
  const width = opts.width ?? 180;
  const height = opts.height ?? 180;
  const rgba = new Uint8Array(width * height * 4);
  if (opts.bg !== null) {
    const bgFn: (x: number, y: number) => Rgb = typeof opts.bg === 'function' ? opts.bg : () => (opts.bg as Rgb | undefined) ?? [236, 231, 223];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [r, g, b] = bgFn(x, y);
        const p = (y * width + x) * 4;
        rgba[p] = r; rgba[p + 1] = g; rgba[p + 2] = b; rgba[p + 3] = 255;
      }
    }
  }
  // Distinct product shape and color per seed so each counts as a different product.
  const cx = Math.round(width * (opts.touchLogo ? 0.68 : 0.45 + (opts.seed % 3) * 0.05));
  const cy = Math.round(height * (opts.touchLogo ? 0.72 : 0.45 + (opts.seed % 2) * 0.06));
  const rx = Math.round(width * (opts.touchLogo ? 0.28 : 0.16 + (opts.seed % 4) * 0.03));
  const ry = Math.round(height * (opts.touchLogo ? 0.25 : 0.18 + ((opts.seed + 1) % 3) * 0.03));
  const pr = 40 + (opts.seed * 67) % 165;
  const pg = 45 + (opts.seed * 83) % 160;
  const pb = 50 + (opts.seed * 97) % 155;
  for (let y = Math.max(8, cy - ry); y < Math.min(height - 8, cy + ry); y++) {
    for (let x = Math.max(8, cx - rx); x < Math.min(width - 8, cx + rx); x++) {
      const norm = opts.seed % 2 === 0
        ? ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2
        : Math.max(Math.abs(x - cx) / rx, Math.abs(y - cy) / ry);
      if (norm <= 1) {
        const p = (y * width + x) * 4;
        rgba[p] = pr; rgba[p + 1] = pg; rgba[p + 2] = pb; rgba[p + 3] = 255;
      }
    }
  }
  if (opts.logo && opts.logo !== 'none') {
    const u = Math.min(width, height);
    const x0 = Math.round(width - u * 0.22);
    const y0 = Math.round(height - u * 0.11);
    const bw = Math.round(u * 0.18);
    const bh = Math.round(u * 0.07);
    const fill: Rgb = opts.logo === 'red-white' ? [200, 69, 47] : [31, 42, 68];
    const ink: Rgb = opts.logo === 'red-white' ? [255, 255, 255] : [212, 166, 74];
    for (let y = y0; y < y0 + bh; y++) {
      for (let x = x0; x < x0 + bw; x++) {
        const p = (y * width + x) * 4;
        rgba[p] = fill[0]; rgba[p + 1] = fill[1]; rgba[p + 2] = fill[2]; rgba[p + 3] = 255;
      }
    }
    for (let y = y0 + Math.round(bh * 0.22); y < y0 + Math.round(bh * 0.78); y++) {
      for (let x = x0 + Math.round(bw * 0.12); x < x0 + Math.round(bw * 0.88); x++) {
        if ((x - x0) % 8 < 4) {
          const p = (y * width + x) * 4;
          rgba[p] = ink[0]; rgba[p + 1] = ink[1]; rgba[p + 2] = ink[2]; rgba[p + 3] = 255;
        }
      }
    }
  }
  return encodeOutput(rgba, width, height, opts.format ?? 'png', opts.quality ?? 94).bytes;
}

describe('catalogue:unmark', () => {
  it('validates command-line flags and refuses held-out paths', () => {
    expect(() => parseUnmarkArgs(['--in', 'a'])).toThrow('Give --in and --out');
    expect(() => parseUnmarkArgs(['--in', 'a', '--out', 'a'])).toThrow('different folder');
    expect(() => parseUnmarkArgs(['--in', 'a', '--out', 'b', '--corner', 'middle'])).toThrow('--corner must be');
    expect(() => parseUnmarkArgs(['--in', 'a', '--out', 'b', '--bogus', '1'])).toThrow('not an option');
    expect(() => parseUnmarkArgs(['--in', 'holdout/photos', '--out', 'clean'])).toThrow(/held-out/iu);
    expect(parseUnmarkArgs(['--input=inDir', '--out=outDir', '--corner', 'bottom-right'])).toMatchObject({
      corner: 'bottom-right',
    });
  });

  it('removes a shared red corner badge on plain grounds, copies unmarked files byte for byte, and holds non-plain or touching corners', async () => {
    const root = await mkdtemp(join(tmpdir(), 'unmark-'));
    const input = join(root, 'in');
    const out = join(root, 'out');
    await writeFile(join(root, '.keep'), '');
    try {
      await mkdir(input, { recursive: true });
      const files: [string, Uint8Array][] = [
        ['p1.jpg', buildProductPhoto({ seed: 1, logo: 'red-white', format: 'jpeg' })],
        ['p2.jpg', buildProductPhoto({ seed: 2, logo: 'none', format: 'jpeg' })],
        ['p3.png', buildProductPhoto({ seed: 3, logo: 'red-white', format: 'png' })],
        ['p4.jpg', buildProductPhoto({ seed: 4, logo: 'red-white', format: 'jpeg' })],
        ['p5-busy.jpg', buildProductPhoto({
          seed: 5,
          logo: 'red-white',
          format: 'jpeg',
          bg: (x, y) => ((x >> 3) + (y >> 3)) % 2 ? [170, 145, 120] : [225, 210, 190],
        })],
        ['p6-touch.png', buildProductPhoto({ seed: 6, logo: 'red-white', touchLogo: true, format: 'png' })],
      ];
      for (const [name, bytes] of files) await writeFile(join(input, name), bytes);

      const lines: string[] = [];
      const summary = await unmarkCatalogue({ input, out }, line => lines.push(line));
      expect(summary.removed).toBe(3);
      expect(summary.unchanged).toBe(1);
      expect(summary.held).toBe(2);
      expect(summary.hadLogo).toEqual(['p1.jpg', 'p3.png', 'p4.jpg', 'p5-busy.jpg', 'p6-touch.png']);
      expect(lines.join('\n')).toContain('p1.jpg');

      // Unmarked photo is copied byte for byte.
      expect(await readFile(join(out, 'p2.jpg'))).toEqual(Buffer.from(files[1]![1]));

      // Held photos have no output written.
      expect(existsSync(join(out, 'p5-busy.jpg'))).toBe(false);
      expect(existsSync(join(out, 'p6-touch.png'))).toBe(false);

      // Cleaned PNG preserves exact size, format, pixels outside the corner, and replaces the logo with beige ground.
      const cleanedPng = await readFile(join(out, 'p3.png'));
      const decClean = decodeSource(cleanedPng);
      const decOrig = decodeSource(files[2]![1]);
      expect(decClean.ok && decOrig.ok).toBe(true);
      if (decClean.ok && decOrig.ok) {
        expect(decClean.source.format).toBe('png');
        expect([decClean.source.width, decClean.source.height]).toEqual([180, 180]);
        // Center of former badge is now plain beige [236, 231, 223].
        const cx = Math.round(180 - 180 * 0.13), cy = Math.round(180 - 180 * 0.075);
        const p = (cy * 180 + cx) * 4;
        expect(Math.abs(decClean.source.rgba[p]! - 236)).toBeLessThanOrEqual(2);
        expect(Math.abs(decClean.source.rgba[p + 1]! - 231)).toBeLessThanOrEqual(2);
        expect(Math.abs(decClean.source.rgba[p + 2]! - 223)).toBeLessThanOrEqual(2);
        // Pixels outside the bottom-right corner are untouched.
        let outsideDiff = 0;
        for (let y = 0; y < 180; y++) for (let x = 0; x < 180; x++) {
          if (x >= 125 && y >= 150) continue;
          const q = (y * 180 + x) * 4;
          outsideDiff = Math.max(outsideDiff, Math.abs(decClean.source.rgba[q]! - decOrig.source.rgba[q]!));
        }
        expect(outsideDiff).toBe(0);
      }

      // Cleaned JPEG preserves format and size.
      const decJpg = decodeSource(await readFile(join(out, 'p1.jpg')));
      expect(decJpg.ok && decJpg.source.format === 'jpeg' && decJpg.source.width === 180 && decJpg.source.height === 180).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('requires at least three distinct photos to share a mark and honors --corner', async () => {
    const root = await mkdtemp(join(tmpdir(), 'unmark-min3-'));
    const input = join(root, 'in');
    const outMin = join(root, 'out-min');
    const outCorner = join(root, 'out-corner');
    try {
      await mkdir(input, { recursive: true });
      const twoMarked: [string, Uint8Array][] = [
        ['a.png', buildProductPhoto({ seed: 1, logo: 'red-white' })],
        ['b.png', buildProductPhoto({ seed: 2, logo: 'red-white' })],
        ['c.png', buildProductPhoto({ seed: 3, logo: 'none' })],
      ];
      for (const [name, bytes] of twoMarked) await writeFile(join(input, name), bytes);

      // Only 2 photos carry the logo -> nothing removed, all copied byte for byte.
      const minSummary = await unmarkCatalogue({ input, out: outMin });
      expect(minSummary.removed).toBe(0);
      expect(minSummary.unchanged).toBe(3);
      expect(await readFile(join(outMin, 'a.png'))).toEqual(Buffer.from(twoMarked[0]![1]));

      // Add a 3rd photo with the logo, but filter to top-left -> still untouched.
      await writeFile(join(input, 'd.png'), buildProductPhoto({ seed: 4, logo: 'red-white' }));
      // A phone photo it cannot read is not called done.
      await writeFile(join(input, 'phone.HEIC'), 'x');
      const lines: string[] = [];
      const cornerSummary = await unmarkCatalogue({ input, out: outCorner, corner: 'top-left' }, line => lines.push(line));
      expect(cornerSummary.leftOutPhotos).toBe(1);
      expect(lines.at(-1)).toContain('4 of 5 photos');
      expect(cornerSummary.removed).toBe(0);
      expect(cornerSummary.unchanged).toBe(4);
      expect(await readFile(join(outCorner, 'a.png'))).toEqual(Buffer.from(twoMarked[0]![1]));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('removes a shared solid dark badge smoothly across a gradient plain backdrop', async () => {
    const root = await mkdtemp(join(tmpdir(), 'unmark-dark-'));
    const input = join(root, 'in');
    const out = join(root, 'out');
    const grad = (_x: number, y: number): Rgb => [
      Math.round(244 - (y / 180) * 28),
      Math.round(240 - (y / 180) * 28),
      Math.round(234 - (y / 180) * 28),
    ];
    try {
      await mkdir(input, { recursive: true });
      for (const seed of [1, 2, 3]) {
        await writeFile(join(input, `g${String(seed)}.png`), buildProductPhoto({ seed, bg: grad, logo: 'dark-gold' }));
      }
      const cleanBytes = buildProductPhoto({ seed: 4, bg: grad, logo: 'none' });
      await writeFile(join(input, 'g4.png'), cleanBytes);

      const summary = await unmarkCatalogue({ input, out });
      expect(summary.removed).toBe(3);
      expect(summary.unchanged).toBe(1);
      expect(summary.held).toBe(0);
      expect(await readFile(join(out, 'g4.png'))).toEqual(Buffer.from(cleanBytes));

      const dec = decodeSource(await readFile(join(out, 'g1.png')));
      expect(dec.ok).toBe(true);
      if (dec.ok) {
        const cx = Math.round(180 - 180 * 0.13), cy = Math.round(180 - 180 * 0.075);
        const [er, eg, eb] = grad(cx, cy);
        const p = (cy * 180 + cx) * 4;
        expect(Math.abs(dec.source.rgba[p]! - er)).toBeLessThanOrEqual(2);
        expect(Math.abs(dec.source.rgba[p + 1]! - eg)).toBeLessThanOrEqual(2);
        expect(Math.abs(dec.source.rgba[p + 2]! - eb)).toBeLessThanOrEqual(2);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('cleans a shared corner logo on transparent PNG cutouts and quality-75 JPEGs while holding touching cutouts', async () => {
    const root = await mkdtemp(join(tmpdir(), 'unmark-alpha-q75-'));
    const inJpg = join(root, 'in-jpg');
    const outJpg = join(root, 'out-jpg');
    const inAlpha = join(root, 'in-alpha');
    const outAlpha = join(root, 'out-alpha');
    try {
      await mkdir(inJpg, { recursive: true });
      await mkdir(inAlpha, { recursive: true });
      for (const seed of [1, 2, 3]) {
        await writeFile(join(inJpg, `q${String(seed)}.jpg`), buildProductPhoto({
          seed, logo: 'red-white', format: 'jpeg', quality: 75,
        }));
      }
      const cleanTransparent = buildProductPhoto({ seed: 4, bg: null, logo: 'none', format: 'png' });
      await writeFile(join(inJpg, 't-marked.png'), buildProductPhoto({ seed: 5, bg: null, logo: 'red-white', format: 'png' }));
      await writeFile(join(inJpg, 't-clean.png'), cleanTransparent);

      const jpgSummary = await unmarkCatalogue({ input: inJpg, out: outJpg });
      expect(jpgSummary.removed).toBe(4);
      expect(jpgSummary.unchanged).toBe(1);
      expect(jpgSummary.held).toBe(0);
      expect(await readFile(join(outJpg, 't-clean.png'))).toEqual(Buffer.from(cleanTransparent));

      const dec = decodeSource(await readFile(join(outJpg, 't-marked.png')));
      expect(dec.ok).toBe(true);
      if (dec.ok) {
        const cx = Math.round(180 - 180 * 0.13), cy = Math.round(180 - 180 * 0.075);
        expect(dec.source.rgba[(cy * 180 + cx) * 4 + 3]).toBe(0);
      }

      // All-transparent cutout folder: cleans detached logos, copies clean byte-for-byte, holds touching cutout.
      for (const seed of [1, 2, 3]) {
        await writeFile(join(inAlpha, `a${String(seed)}.png`), buildProductPhoto({ seed, bg: null, logo: 'red-white', format: 'png' }));
      }
      await writeFile(join(inAlpha, 'a-touch.png'), buildProductPhoto({ seed: 6, bg: null, logo: 'red-white', touchLogo: true, format: 'png' }));
      const alphaSummary = await unmarkCatalogue({ input: inAlpha, out: outAlpha });
      expect(alphaSummary.removed).toBe(3);
      expect(alphaSummary.held).toBe(1);
      expect(existsSync(join(outAlpha, 'a-touch.png'))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('cleans light logos on dark backdrops and matches surrounding color and grain without JPEG chroma tint', async () => {
    const root = await mkdtemp(join(tmpdir(), 'unmark-dark-grain-'));
    const inDark = join(root, 'in-dark'), outDark = join(root, 'out-dark');
    const inGrain = join(root, 'in-grain'), outGrain = join(root, 'out-grain');
    const grainyBg = (x: number, y: number): Rgb => {
      const h = (Math.imul(x + 17, 0x9e3779b1) ^ Math.imul(y + 31, 0x85ebca77)) >>> 0;
      const n = (((Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 24) & 0xff) / 255 - 0.5) * 8;
      return [Math.round(178 + n), Math.round(194 + n), Math.round(202 + n)];
    };
    try {
      await mkdir(inDark, { recursive: true });
      await mkdir(inGrain, { recursive: true });
      for (const seed of [1, 2, 3]) {
        await writeFile(join(inDark, `d${String(seed)}.png`), buildProductPhoto({ seed, bg: [43, 46, 51], logo: 'red-white', format: 'png' }));
        await writeFile(join(inGrain, `g${String(seed)}.jpg`), buildProductPhoto({ seed, width: 240, height: 240, bg: grainyBg, logo: 'red-white', format: 'jpeg', quality: 75 }));
      }
      const cleanDark = buildProductPhoto({ seed: 4, bg: [43, 46, 51], logo: 'none', format: 'png' });
      await writeFile(join(inDark, 'd4.png'), cleanDark);

      const darkSummary = await unmarkCatalogue({ input: inDark, out: outDark });
      expect(darkSummary.removed).toBe(3);
      expect(darkSummary.unchanged).toBe(1);
      expect(await readFile(join(outDark, 'd4.png'))).toEqual(Buffer.from(cleanDark));

      const grainSummary = await unmarkCatalogue({ input: inGrain, out: outGrain });
      expect(grainSummary.removed).toBe(3);
      expect(grainSummary.held).toBe(0);
      const dec = decodeSource(await readFile(join(outGrain, 'g1.jpg')));
      expect(dec.ok).toBe(true);
      if (dec.ok) {
        const { width: w, height: h, rgba } = dec.source;
        const x0 = Math.round(w - w * 0.2), x1 = Math.round(w - w * 0.06);
        const y0 = Math.round(h - h * 0.1), y1 = Math.round(h - h * 0.05);
        let r = 0, g = 0, b = 0, n = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
          const p = (y * w + x) * 4; r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; n++;
        }
        const mr = r / n, mg = g / n, mb = b / n;
        // Mean inside former red logo must match cool gray-blue [178, 194, 202] with no cyan ringing tint.
        expect(Math.abs(mr - 178)).toBeLessThanOrEqual(2);
        expect(Math.abs(mg - 194)).toBeLessThanOrEqual(2);
        expect(Math.abs(mb - 202)).toBeLessThanOrEqual(2);
        let sq = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
          const p = (y * w + x) * 4;
          sq += (rgba[p]! - mr) ** 2 + (rgba[p + 1]! - mg) ** 2 + (rgba[p + 2]! - mb) ** 2;
        }
        // Grain must be synthesized rather than flattened to a noiseless rectangle.
        expect(Math.sqrt(sq / (n * 3))).toBeGreaterThan(1.0);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('goes on in the same folder, and makes a photo again when one more photo shows the logo', async () => {
    const root = await mkdtemp(join(tmpdir(), 'unmark-again-')), input = join(root, 'in'), out = join(root, 'out');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await mkdir(input);
      for (const seed of [1, 2, 3, 4]) await writeFile(join(input, `p${String(seed)}.png`), buildProductPhoto({ seed, logo: seed < 3 ? 'red-white' : 'none' }));
      expect((await unmarkCatalogue({ input, out })).unchanged).toBe(4);
      await writeFile(join(input, 'p5.png'), buildProductPhoto({ seed: 5, logo: 'red-white' }));
      const after = await unmarkCatalogue({ input, out }), clean = await unmarkCatalogue({ input, out: join(root, 'clean') });
      expect(after.rows).toEqual(clean.rows);
      expect(after.removed).toBe(3);
      for (const { file } of after.rows) expect(await readFile(join(out, file))).toEqual(await readFile(join(root, 'clean', file)));
    } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
  });
});
