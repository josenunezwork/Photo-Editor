import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { makeChart, sampleFloat, samplePoints, storeForOrientation } from './chart';
import { isRefusal, refuseHeldOutPath, validateManifest, type CompatManifest } from './manifest';

const corpus = resolve(import.meta.dirname, '../../../tests/fixtures/compat');
const manifest = JSON.parse(readFileSync(join(corpus, 'manifest.json'), 'utf8')) as CompatManifest;

describe('committed compat manifest', () => {
  it('is valid and lists files that exist', () => {
    expect(validateManifest(manifest)).toEqual([]);
    for (const entry of manifest.files) {
      const bytes = readFileSync(join(corpus, entry.file)).byteLength;
      if (entry.file === 'broken-empty.jpg') expect(bytes).toBe(0);
      else expect(bytes).toBeGreaterThan(0);
    }
  });

  it('covers each round-2 case and stays small', () => {
    const files = new Map(manifest.files.map((e) => [e.file, e]));
    for (const name of ['jpeg-iccv4-p3.jpg', 'png-cicp-p3.png', 'png-prophoto16.png', 'tiff-prophoto16.tif', 'jpeg-grey-gamma22.jpg', 'tiff-float32.tif',
      'tiff-adobergb8.tif', 'jxl-lossless.jxl', 'webp-animated.webp', 'apng-animated.png', 'psd-text-smart-adjust.psd', 'psd-rgb32.psd',
      'tiff-photoshop-layers.tif', 'jpeg-xmp-orient6.jpg', 'huge-12000x8000.jpg', 'tiny-1x1.png', 'tiny-3x2.png', 'broken-empty.jpg',
      'broken-truncated.jpg', 'broken-truncated.png', 'name-png-as.jpg', 'name-emoji-📷🌈.png']) expect(files.has(name), name).toBe(true);
    expect(files.get('broken-truncated.jpg')!.expected.outcome).toBe('refuse');
    expect(files.get('jxl-lossless.jxl')!.expected.outcome).toBe('open-or-refuse');
    expect(files.get('huge-12000x8000.jpg')!.expected).toMatchObject({ width: 12000, height: 8000 });
    const total = manifest.files.reduce((sum, e) => sum + readFileSync(join(corpus, e.file)).byteLength, 0);
    expect(total).toBeLessThan(12 * 1024 * 1024);
  });

  it('keeps file names NFC so git and the file system agree on them', () => {
    for (const entry of manifest.files) expect(entry.file.normalize('NFC')).toBe(entry.file);
  });

  it('records the tools that made it', () => {
    for (const tool of ['cjpeg', 'tiffcp', 'heif-enc', 'avifenc', 'cwebp', 'img2webp', 'cjxl', 'pillow', 'ag-psd']) expect(manifest.tools[tool]).toBeTruthy();
  });

  it('expects the procedural chart values for the lossless control file', () => {
    const control = manifest.files.find((e) => e.file === 'png-rgba8.png')!;
    if (isRefusal(control.expected)) throw new Error('control must open');
    const chart = makeChart();
    for (const s of control.expected.samples) {
      const point = samplePoints().find((p) => p.id === s.id)!;
      const v = sampleFloat(chart, point);
      for (let c = 0; c < 4; c += 1) expect(Math.abs(s.rgba[c]! - v[c]!)).toBeLessThan(0.51);
    }
  });
});

describe('validateManifest', () => {
  const clone = () => JSON.parse(JSON.stringify(manifest)) as { files: { file: string; expected: Record<string, unknown> & { samples: { rgba: number[]; x: number }[] } }[] } & Record<string, unknown>;

  it('rejects broken entries', () => {
    const a = clone();
    a.files[0]!.expected.samples[0]!.rgba = [300, 0, 0, 255];
    expect(validateManifest(a).join()).toContain('rgba invalid');
    const b = clone();
    b.files[1]!.file = b.files[0]!.file.toUpperCase();
    expect(validateManifest(b).join()).toContain('duplicate');
    const c = clone();
    c.files[0]!.file = 'heldout-thing.png';
    expect(validateManifest(c).join()).toContain('held-out');
    const d = clone();
    d.files[0]!.expected.samples[0]!.x = 10_000;
    expect(validateManifest(d).join()).toContain('outside image');
    const e = clone();
    e.files[0]!.expected.hasAlpha = !e.files[0]!.expected.hasAlpha;
    expect(validateManifest(e).join()).toContain('hasAlpha');
    expect(validateManifest(null)).toEqual(['manifest is not an object']);
    const f = clone();
    (f.files[0] as { expected: unknown }).expected = { outcome: 'refuse' };
    expect(validateManifest(f).join()).toContain('refusal without why');
    const g = clone();
    g.files[0]!.expected.outcome = 'maybe';
    expect(validateManifest(g).join()).toContain('unknown outcome');
    const h = clone();
    h.files[0]!.expected.sampleRadius = 99;
    expect(validateManifest(h).join()).toContain('bad sampleRadius');
    const i = clone();
    (i.files[0] as { expected: unknown }).expected = { outcome: 'refuse', why: 'x', samples: [] };
    expect(validateManifest(i).join()).toContain('must not list samples');
    expect(validateManifest({ ...clone(), version: 1 }).join()).toContain('version must be 2');
  });

  it('refuses held-out paths', () => {
    expect(() => refuseHeldOutPath('/x/holdout/a.png')).toThrow(/held-out/);
    expect(() => refuseHeldOutPath('/x/compat/a.png')).not.toThrow();
  });
});

describe('chart orientation helper', () => {
  it('stores a chart so that EXIF orientation 6 and 8 restore it', () => {
    const chart = makeChart();
    for (const o of [6, 8] as const) {
      const stored = storeForOrientation(chart, o);
      expect([stored.width, stored.height]).toEqual([chart.height, chart.width]);
      // Undo: orientation 6 = rotate stored 90 degrees clockwise for display.
      const sx = o === 6 ? 30 : stored.width - 1 - 30;
      const sy = o === 6 ? stored.height - 1 - 5 : 5;
      const dx = 5;
      const dy = 30;
      const s = (sy * stored.width + sx) * 4;
      const d = (dy * chart.width + dx) * 4;
      expect([...stored.data.subarray(s, s + 4)]).toEqual([...chart.data.subarray(d, d + 4)]);
    }
  });
});
