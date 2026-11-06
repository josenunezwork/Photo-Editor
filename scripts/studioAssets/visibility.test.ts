import { mkdtemp, mkdir, readFile, writeFile, rm, readdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256 } from '../graphicsPack/contract';
import * as decoder from '../graphicsPack/decode';
import { args } from './args';
import { json, type Options } from './contract';
import { runAssets, verifyAssets } from './main';
import { buildPlan } from './plan';
import { produce, type Report } from './produce';

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }); });
function png(gray: number, logo = false): Uint8Array {
  const width = logo ? 17 : 32, height = 16, data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([gray, gray, gray, logo && i / 4 % width === 16 ? 0 : 255], i);
  return encodeRgba8Png({ width, height, data });
}
async function fixture(): Promise<Options> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'studio-visibility-')); roots.push(root);
  const input = join(root, 'photos'); await mkdir(input);
  await writeFile(join(input, 'black.png'), png(0));
  const logo = join(root, 'dark.png'), lightLogo = join(root, 'light.png');
  await writeFile(logo, png(0, true)); await writeFile(lightLogo, png(255, true));
  return { input, out: join(root, 'out'), assumeSrgb: true, allowHeld: false, job: { mode: 'mark', logo, anchor: 'top-left', inset: 0, opacity: 65,
    visibility: { lightLogo, minRatio: 1.6, regions: [{ name: 'wordmark', x: 0, y: 0, width: 16, height: 16 }] } } };
}
const mark = (options: Options) => { if (options.job.mode !== 'mark') throw new Error('expected mark'); return options.job; };

describe('visibility command integration', () => {
  it('parses opt-in flags together and fails malformed/incomplete commands', () => {
    const base = ['mark', '--input', '/photos', '--out', '/delivery', '--logo', '/dark.png', '--anchor', 'bottom-right', '--inset', '24', '--opacity', '65'];
    const flags = ['--light-logo', '/light.png', '--critical-regions', '[{"name":"wordmark","x":0,"y":0,"width":16,"height":16}]', '--min-visibility', '1.6'];
    expect(args([...base, ...flags])).toMatchObject({ run: { job: { visibility: { minRatio: 1.6 } } } });
    expect(args(base)).toMatchObject({ run: { job: { mode: 'mark' } } });
    for (const bad of [flags.slice(0, 2), flags.slice(2), [...flags, '--light-logo', '/extra.png'], ['--critical-regions', '{}']]) expect(() => args([...base, ...bad])).toThrow();
  });

  it('publishes selected original identity and scores, then independently rederives verification', async () => {
    const options = await fixture(), report = await runAssets(options);
    expect(report.rows[0]!.visibility).toMatchObject({ selectedArtwork: { variant: 'light', sha256: sha256(await readFile(mark(options).visibility!.lightLogo)) } });
    expect(await verifyAssets(options.out)).toEqual(report);
    const proof = await readFile(join(options.out, 'proof.html'), 'utf8');
    expect(proof).toContain(report.rows[0]!.visibility!.selectedArtwork!.sha256);
    expect(proof).toContain('wordmark');
    const plan = await buildPlan(options, performance.now());
    const single = await buildPlan({ ...options, job: { mode: 'mark', logo: mark(options).logo, anchor: 'top-left', inset: 0, opacity: 65 } }, performance.now());
    expect(plan.workBound).toBeGreaterThan(single.workBound);
    expect(plan.totalSourceBytes).toBe(single.totalSourceBytes + plan.lightLogo!.size);
  });

  it.each(['strict', 'partial', 'zero'])('retains %s delivery semantics with diagnostic scores', async kind => {
    const options = await fixture();
    await writeFile(join(options.input, 'held.png'), png(0));
    mark(options).opacity = 1;
    await writeFile(join(options.input, 'black.png'), png(255));
    options.allowHeld = kind !== 'strict';
    if (kind === 'zero') await rm(join(options.input, 'black.png'));
    // At 1%, white on black cannot reach 1.6; black on white is also below it.
    await expect(runAssets(options)).rejects.toThrow('delivery-refused');
    expect(await readdir(options.out)).not.toContain('COMPLETE.json');
    const receipt = JSON.parse(await readFile(join(options.out, 'receipt.json'), 'utf8')) as { report: Report };
    expect(receipt.report.rows.every(row => row.visibility?.selectedArtwork === null)).toBe(true);
  });

  it('explicitly delivers a nonempty subset while holding transparent source rows', async () => {
    const options = await fixture(); options.allowHeld = true;
    await writeFile(join(options.input, 'transparent.png'), png(100, true));
    const report = await runAssets(options);
    expect(report).toMatchObject({ status: 'partial', delivered: 1, held: 1 });
    expect(report.rows[1]).toMatchObject({ reason: 'nonopaque-photo', output: null, visibility: { selectedArtwork: null } });
    expect(await verifyAssets(options.out)).toEqual(report);
  });

  it('rejects both in-folder artwork files as photo candidates', async () => {
    const options = await fixture(), job = mark(options);
    job.logo = join(options.input, 'dark.png'); job.visibility!.lightLogo = join(options.input, 'light.png');
    await writeFile(job.logo, png(0, true)); await writeFile(job.visibility!.lightLogo, png(255, true));
    expect((await buildPlan(options, performance.now())).sources.map(source => source.status)).toEqual(['candidate', 'skipped', 'skipped']);
  });

  it('rejects same file, different masks and invalid rectangles before output creation', async () => {
    const options = await fixture(), job = mark(options), original = job.visibility!.lightLogo;
    job.visibility!.lightLogo = job.logo;
    await expect(runAssets(options)).rejects.toThrow('duplicate-supplied-logo');
    job.visibility!.lightLogo = original;
    await writeFile(original, png(255));
    await expect(runAssets(options)).rejects.toThrow('logo-dimensions-mismatch');
    await writeFile(original, png(255, true));
    job.visibility!.regions[0]!.width = 18;
    await expect(runAssets(options)).rejects.toThrow('critical-region-out-of-bounds');
    await expect(readdir(options.out)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses known strict scan holds before decoding either supplied artwork', async () => {
    const options = await fixture(); await writeFile(join(options.input, 'broken.png'), 'invalid');
    const decode = vi.spyOn(decoder, 'decodeSource');
    await expect(runAssets(options)).rejects.toThrow('scan-time holds');
    expect(decode).not.toHaveBeenCalled();
    await expect(readdir(options.out)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('fails closed if an internal visibility plan loses either artwork binding', async () => {
    const options = await fixture(), plan = await buildPlan(options, performance.now());
    delete plan.lightLogo;
    await expect(produce(plan, async () => { throw new Error('unexpected emission'); }, performance.now())).rejects.toThrow('visibility-artwork-binding-required');
  });

  it.each(['source', 'dark', 'light', 'choice'])('rejects %s tamper, including rehashed claimed choice', async kind => {
    const options = await fixture(); await runAssets(options);
    if (kind === 'choice') {
      const path = join(options.out, 'receipt.json');
      const receipt = JSON.parse(await readFile(path, 'utf8')) as { report: Report };
      receipt.report.rows[0]!.visibility!.selectedArtwork!.variant = 'dark';
      await writeFile(path, json(receipt));
      await writeFile(join(options.out, 'COMPLETE.json'), json({ schemaVersion: 1, status: 'complete', receiptSha256: sha256(json(receipt)) }));
    } else {
      const path = kind === 'source' ? join(options.input, 'black.png') : kind === 'dark' ? mark(options).logo : mark(options).visibility!.lightLogo;
      await writeFile(path, png(75, kind !== 'source'));
    }
    await expect(verifyAssets(options.out)).rejects.toThrow();
  });
});
