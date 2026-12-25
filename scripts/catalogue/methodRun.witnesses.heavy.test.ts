import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, describe } from 'vitest';
import { localMethodFixture } from '@/test/localMethodFixture';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { executeMethodWork } from './methodWorker';
import { runMethodFiles } from './methodRun';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { type DecodedSource, decodeSource as decodeSource2 } from '../marketplaceBatch/decode';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

/** One synthetic product on white with the same bottom-right shop badge on every photo. */
function badgePhoto(x: number, rgb: readonly [number, number, number]) {
  const w = 600, h = 600, rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 60; y < 500; y++) for (let px = x; px < x + 260; px++) rgba.set([...rgb, 255], (y * w + px) * 4);
  for (let y = h - 54; y < h - 14; y++) for (let px = w - 138; px < w - 14; px++) {
    const rx = px - (w - 138), ry = y - (h - 54);
    const border = rx < 3 || rx >= 121 || ry < 3 || ry >= 37;
    const letter = ry >= 10 && ry < 30 && ((rx >= 14 && rx < 34) || (rx >= 46 && rx < 68) || (rx >= 80 && rx < 106));
    if (border || letter) rgba.set([36, 72, 132, 255], (y * w + px) * 4);
  }
  return encodeRgba8Png({ width: w, height: h, data: rgba });
}

async function folder() {
  const root = await mkdtemp(join(tmpdir(), 'local-method-witnesses-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  await writeFile(join(input, 'a.png'), badgePhoto(150, [64, 82, 108]));
  await writeFile(join(input, 'b.png'), badgePhoto(120, [128, 76, 62]));
  await writeFile(join(input, 'c.png'), badgePhoto(180, [54, 114, 78]));
  return { root, input, method: await localMethodFixture() };
}

it('learns set marks from the witness sources while running only the named sources', async () => {
  const { root, input, method } = await folder();
  const base = { method, input, jobs: 1, execute: executeMethodWork, sources: ['c.png'] };
  const starved = await runMethodFiles({ ...base, out: join(root, 'held-only') });
  expect(starved.brandMarks).toMatchObject({ mode: 'auto', photos: 1, templates: 0, notCheckedReason: 'too-few-photos' });

  const options = { ...base, out: join(root, 'witnessed'), witnessSources: ['a.png', 'b.png', 'c.png'] };
  const witnessed = await runMethodFiles(options);
  expect(witnessed).toMatchObject({ count: 1, brandMarks: { mode: 'auto', photos: 3, templates: 1 } });
  expect(witnessed.rows.map(row => row.source)).toEqual(['c.png']);
  expect(JSON.parse(await readFile(join(options.out, 'run.json'), 'utf8')).witnessSources).toEqual(['a.png', 'b.png', 'c.png']);
  expect(await runMethodFiles({ ...options, resume: true })).toEqual(witnessed);
  const { witnessSources: _witnesses, ...unwitnessed } = options;
  await expect(runMethodFiles({ ...unwitnessed, resume: true })).rejects.toThrow('The look, settings or prepared inputs changed');
});

describe('heroSpec', () => {
  const decodeSource = decodeSource2;
  function hero(options: { shadowY?: number; vignette?: boolean; lowContrast?: boolean; noContact?: boolean } = {}): DecodedSource {
    const width = 120, height = 100;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const edge = Math.min(x, y, width - 1 - x, height - 1 - y);
      const subject = x >= 24 && x < 96 && y >= 12 && y < 86 &&
        (!options.noContact || y < 30 + Math.min(x - 24, 95 - x) * 1.6);
      const shadow = options.shadowY !== undefined && y >= options.shadowY && y < options.shadowY + 3 && x >= 25 && x < 95;
      const value = subject ? (options.lowContrast ? 235 : 70) : shadow ? 227 : options.vignette ? Math.min(255, 242 + edge) : 251;
      rgba.set([value, value, value, 255], (y * width + x) * 4);
    }
    return { width, height, rgba, orientation: 1, format: 'png', alphaInput: false };
  }

  const runCli = promisify(execFile);
  const executeCli = (script: string, args: string[]) => runCli(process.execPath,
    ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/' + script, ...args], { timeout: 25_000 });

  it('derives a reusable consistency spec, applies it in fix and lets explicit dimensions and margin win', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hero-consistency-'));
    try {
      const input = join(root, 'assets'), heroPath = join(root, 'hero.png'), out = join(root, 'review');
      await mkdir(input);
      const packshot = hero();
      const inputPng = encodeRgba8Png({ ...packshot, data: packshot.rgba });
      await writeFile(join(input, 'sku.png'), inputPng);
      for (let p = 0; p < packshot.rgba.length; p += 4) {
        if (packshot.rgba[p] === 251) packshot.rgba.set([242, 243, 244], p);
      }
      await writeFile(heroPath, encodeRgba8Png({ ...packshot, data: packshot.rgba }));
      await executeCli('consistencyCli.ts', ['--input', input, '--out', out, '--hero', heroPath,
        '--width', '100', '--margin', '0.15']);
      const reportPath = join(out, 'report.json');
      const report = JSON.parse(await readFile(reportPath, 'utf8'));
      expect(report).toMatchObject({
        policy: { width: 100, height: 100, margin: 0.15 },
        spec: { background: '#f2f3f4', shadow: 'none', framing: { margin: 0.15, baseline: { fraction: 0.86 } } },
        hero: { derivedSpec: { sizes: [{ width: 120, height: 100 }], framing: { margin: 0.13 } },
          warnings: expect.arrayContaining(['Supply separate artwork in spec.mark.file to place a mark.']) },
      });
      expect(report.rows[0].measurement.subject.groundline).toBe(0.86);
      expect(report.rows[0].flags).toContainEqual(expect.objectContaining({ metric: 'background-colour', target: [242, 243, 244] }));
      const fixed = join(root, 'fixed');
      await executeCli('consistencyCli.ts', ['--report', reportPath, '--out', fixed, '--on-error', 'report-and-continue']);
      const manifest = JSON.parse(await readFile(join(fixed, 'manifest.json'), 'utf8'));
      expect(manifest.rows[0].operations).toMatchObject({ background: '#f2f3f4', shadow: 'none', baseline: { requested: 0.86 } });
      const decoded = decodeSource(await readFile(join(fixed, manifest.rows[0].output)));
      expect(decoded.ok && [...decoded.source.rgba.subarray(0, 4)]).toEqual([242, 243, 244, 255]);
      expect(await readFile(join(input, 'sku.png'))).toEqual(Buffer.from(inputPng));
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 180_000);
});
