import { mkdtemp, mkdir, writeFile, rm, readdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256 } from '../graphicsPack/contract';
import * as decoder from '../graphicsPack/decode';
import { BOUNDS, type Options } from './contract';
import { runAssets, verifyAssets } from './main';
import { buildPlan } from './plan';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture(): Promise<Options> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'studio-assets-')); roots.push(root);
  const input = join(root, 'approved'); await mkdir(input);
  const data = new Uint8Array(7 * 6 * 4);
  data.set([193, 72, 21, 1], (1 * 7 + 2) * 4);
  data.set([11, 22, 33, 0], (2 * 7 + 3) * 4);
  data.set([41, 81, 151, 255], (3 * 7 + 4) * 4);
  await writeFile(join(input, 'art.png'), encodeRgba8Png({ width: 7, height: 6, data }));
  return { input, out: join(root, 'delivery'), assumeSrgb: true, allowHeld: false, job: { mode: 'trim', padding: 2 } };
}
function tinyJpeg(): Buffer {
  return jpeg.encode({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }, 90).data;
}

describe('studio assets', () => {

  it('delivers a PNG among 180 real held JPEGs without reserving their render budgets', async () => {
    const options = await fixture(); options.allowHeld = true;
    const pngPlan = await buildPlan(options, performance.now()), jpegBytes = tinyJpeg();
    for (let i = 0; i < 180; i++) await writeFile(join(options.input, `photo-${String(i).padStart(3, '0')}.jpg`), jpegBytes);
    await writeFile(join(options.input, 'private.txt'), 'private');
    const plan = await buildPlan(options, performance.now());
    expect(pngPlan.diskBound + 180 * (4 * 5 + 24_000_000)).toBeGreaterThan(BOUNDS.disk);
    expect(plan.totalSourceBytes).toBe(pngPlan.totalSourceBytes + 180 * jpegBytes.length);
    expect([plan.totalSourcePixels, plan.workBound, plan.diskBound]).toEqual([pngPlan.totalSourcePixels, pngPlan.workBound, pngPlan.diskBound]);
    expect(plan.sources.filter(source => source.status === 'held')).toHaveLength(180);
    const decode = vi.spyOn(decoder, 'decodeSource');
    const report = await runAssets(options);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(report).toMatchObject({ status: 'partial', delivered: 1, held: 180, skipped: 1 });
    expect(report.rows).toHaveLength(182);
    expect(report.rows[0]).toMatchObject({ name: 'art.png', status: 'delivered', output: 'deliverables/001-trim.png' });
    for (let i = 1; i <= 180; i++) expect(report.rows[i]).toMatchObject({
      index: i, name: `photo-${String(i - 1).padStart(3, '0')}.jpg`, status: 'held', reason: 'trim-requires-png',
      sourceSha256: sha256(jpegBytes), sourceSize: { width: 2, height: 2 }, output: null,
    });
    expect(await readdir(join(options.out, 'deliverables'))).toEqual(['001-trim.png']);
    expect(await verifyAssets(options.out)).toEqual(report);
    expect(decode).toHaveBeenCalledTimes(2);
    await writeFile(join(options.input, 'photo-000.jpg'), Buffer.from(jpegBytes));
    await expect(verifyAssets(options.out)).rejects.toThrow('original-input-or-plan-changed');
  });
});
