import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { localMethodFixture } from '@/test/localMethodFixture';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { executeMethodWork } from './methodWorker';
import { runMethodFiles } from './methodRun';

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

it('refuses witness sources that leave out a photo the run processes', async () => {
  const { root, input, method } = await folder();
  await expect(runMethodFiles({ method, input, out: join(root, 'out'), jobs: 1, execute: executeMethodWork,
    sources: ['c.png'], witnessSources: ['a.png', 'b.png'] })).rejects.toThrow('witness sources must include every source');
});
