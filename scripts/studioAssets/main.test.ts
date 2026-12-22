import { mkdtemp, mkdir, readFile, writeFile, rm, readdir, link, symlink, rename, realpath, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { sha256 } from '../graphicsPack/contract';
import { crc32 } from '../graphicsPack/decode';
import * as decoder from '../graphicsPack/decode';
import { args } from './args';
import { BOUNDS, json, type Options } from './contract';
import { runAssets, verifyAssets } from './main';
import { buildPlan, boundSource, sourceFence } from './plan';
import { produce, type Report } from './produce';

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
async function markerExists(out: string): Promise<boolean> { return (await readdir(out).catch((): string[] => [])).includes('COMPLETE.json'); }
function tinyJpeg(): Buffer {
  return jpeg.encode({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }, 90).data;
}

describe('studio assets', () => {
  it('delivers exact alpha-1 extent and retained hidden RGB, with private files only accounted for', async () => {
    const options = await fixture();
    await writeFile(join(options.input, 'private.txt'), 'DO NOT COPY THIS PRIVATE CONTENT');
    await mkdir(join(options.input, 'private-subfolder'));
    const report = await runAssets(options);
    expect(report).toMatchObject({ status: 'complete', delivered: 1, skipped: 2 });
    expect(report.rows[0]).toMatchObject({ sourceBox: { x: 2, y: 1, width: 3, height: 3 }, outputSize: { width: 7, height: 7 } });
    const image = await decodeRgba8Png(await readFile(join(options.out, report.rows[0]!.output!)));
    expect(Array.from(image.data.slice((3 * 7 + 3) * 4, (3 * 7 + 3) * 4 + 4))).toEqual([11, 22, 33, 0]);
    expect(await verifyAssets(options.out)).toEqual(report);
    expect(await readdir(join(options.out, 'deliverables'))).toEqual(['001-trim.png']);
    expect(await readFile(join(options.out, 'proof.html'), 'utf8')).not.toContain('DO NOT COPY');
  });

  it('uses a real JPEG and supplied transparent logo at native scale and records placement', async () => {
    const options = await fixture(); await rm(join(options.input, 'art.png'));
    const photo = new Uint8Array(20 * 16 * 4); photo.fill(255);
    await writeFile(join(options.input, 'photo.jpg'), jpeg.encode({ width: 20, height: 16, data: photo }, 90).data);
    const logo = join(roots.at(-1)!, 'logo.png');
    await writeFile(logo, encodeRgba8Png({ width: 2, height: 2, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 9, 8, 7, 0, 0, 0, 255, 255]) }));
    options.job = { mode: 'mark', logo, anchor: 'bottom-right', inset: 1, opacity: 75 };
    const report = await runAssets(options);
    expect(report.rows[0]).toMatchObject({ placement: { x: 17, y: 13, width: 2, height: 2 }, outputSize: { width: 20, height: 16 }, visibleChangedPixels: 3 });
    expect(await verifyAssets(options.out)).toEqual(report);
    await writeFile(logo, encodeRgba8Png({ width: 2, height: 2, data: new Uint8Array(16) }));
    await expect(verifyAssets(options.out)).rejects.toThrow();
  });

  it('strict holds have no completion; explicit partial lists held and skipped entries', async () => {
    const options = await fixture();
    await writeFile(join(options.input, 'empty.png'), encodeRgba8Png({ width: 2, height: 2, data: new Uint8Array(16) }));
    await expect(runAssets(options)).rejects.toThrow('delivery-refused');
    expect(await markerExists(options.out)).toBe(false);
    options.out += '-partial'; options.allowHeld = true;
    const report = await runAssets(options);
    expect(report).toMatchObject({ status: 'partial', delivered: 1, held: 1 });
    expect(report.rows[1]).toMatchObject({ status: 'held', reason: 'empty-asset', output: null });
    expect(await verifyAssets(options.out)).toEqual(report);
  });

  it('refuses strict mixed intake before decoding or creating output, with all known holds and counts', async () => {
    const options = await fixture();
    await writeFile(join(options.input, 'photo.jpg'), tinyJpeg());
    await writeFile(join(options.input, 'broken.png'), 'not an image container');
    await writeFile(join(options.input, 'private.txt'), 'private');
    const decode = vi.spyOn(decoder, 'decodeSource');
    await expect(runAssets(options)).rejects.toThrow('delivery-refused: 0 delivered; 1 not rendered; 2 held; 1 skipped; scan-time holds: '
      + JSON.stringify([{ name: 'broken.png', reason: 'source-format-unsupported' }, { name: 'photo.jpg', reason: 'trim-requires-png' }]));
    expect(decode).not.toHaveBeenCalled();
    await expect(readdir(options.out)).rejects.toMatchObject({ code: 'ENOENT' });
  });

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

  it.each([
    [BOUNDS.sourceBytes + 1, 'file-size-type-or-identity-refused'],
    [BOUNDS.totalBytes + 1, 'aggregate-source-byte-limit'],
  ])('still refuses a trim JPEG of %i encoded bytes before decoding', async (size, error) => {
    const options = await fixture(); options.allowHeld = true;
    const path = join(options.input, 'photo.jpg');
    await writeFile(path, tinyJpeg()); await truncate(path, size);
    const decode = vi.spyOn(decoder, 'decodeSource');
    await expect(runAssets(options)).rejects.toThrow(error);
    expect(decode).not.toHaveBeenCalled();
    await expect(readdir(options.out)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('requires an explicit assumption for untagged colour and never completes an empty subset', async () => {
    const options = await fixture(); options.assumeSrgb = false; options.allowHeld = true;
    await expect(runAssets(options)).rejects.toThrow('delivery-refused');
    expect(await markerExists(options.out)).toBe(false);
    expect(await readFile(join(options.out, 'receipt.json'), 'utf8')).toContain('srgb-assumption-required');
  });

  it('keeps decoder corruption and source resource limits fatal even with partial opt-in', async () => {
    const options = await fixture(); options.allowHeld = true;
    const valid = await readFile(join(options.input, 'art.png'));
    const corrupt = Buffer.from(valid);
    for (let offset = 8; offset < corrupt.length; offset += corrupt.readUInt32BE(offset) + 12) {
      const length = corrupt.readUInt32BE(offset);
      if (corrupt.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
        corrupt[offset + 8] = 0;
        corrupt.writeUInt32BE(crc32(corrupt.subarray(offset + 4, offset + length + 8)), offset + length + 8);
      }
    }
    await writeFile(join(options.input, 'broken.png'), corrupt);
    await expect(runAssets(options)).rejects.toThrow();
    expect(await markerExists(options.out)).toBe(false);
    const huge = Buffer.from(valid); huge.writeUInt32BE(8193, 16);
    huge.writeUInt32BE(crc32(huge.subarray(12, 29)), 29);
    await writeFile(join(options.input, 'broken.png'), huge); options.out += '-size';
    await expect(runAssets(options)).rejects.toThrow('source-dimensions-limit');
    expect(await markerExists(options.out)).toBe(false);
  });

  it('skips an in-folder supplied logo by file identity, including filesystem case aliases', async () => {
    const options = await fixture();
    const alias = join(options.input, 'ART.PNG');
    const logo = await readFile(alias).then(() => alias).catch(() => join(options.input, 'art.png'));
    await writeFile(join(options.input, 'photo.png'), encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }));
    options.job = { mode: 'mark', logo, anchor: 'top-left', inset: 0, opacity: 75 };
    const plan = await buildPlan(options, performance.now());
    expect(plan.sources[0]).toMatchObject({ status: 'skipped', reason: 'supplied-logo-not-a-photo' });
  });

  it('bounds the entire flat directory, including skipped entries', async () => {
    const options = await fixture();
    for (let i = 0; i < 256; i++) await writeFile(join(options.input, `private-${i}.txt`), 'x');
    await expect(runAssets(options)).rejects.toThrow('entry-count-limit');
    expect(await markerExists(options.out)).toBe(false);
  });

  it.each(['output', 'receipt', 'proof', 'extra', 'missing', 'source', 'extra-source', 'wrong-pixels-rehashed'])('rejects %s tampering', async kind => {
    const options = await fixture(), report = await runAssets(options);
    const output = join(options.out, report.rows[0]!.output!);
    if (kind === 'output') await writeFile(output, Buffer.from('wrong'));
    if (kind === 'receipt') await writeFile(join(options.out, 'receipt.json'), '{}');
    if (kind === 'proof') await writeFile(join(options.out, 'proof.html'), '<p>forged</p>');
    if (kind === 'extra') await writeFile(join(options.out, 'deliverables', 'private.txt'), 'extra');
    if (kind === 'missing') await rm(output);
    if (kind === 'source') await writeFile(join(options.input, 'art.png'), encodeRgba8Png({ width: 2, height: 2, data: new Uint8Array(16) }));
    if (kind === 'extra-source') await writeFile(join(options.input, 'extra.txt'), 'changed set');
    if (kind === 'wrong-pixels-rehashed') {
      const image = await decodeRgba8Png(await readFile(output)); image.data[0] = 200;
      const bytes = encodeRgba8Png(image); await writeFile(output, bytes);
      const receipt = JSON.parse(await readFile(join(options.out, 'receipt.json'), 'utf8')) as { files: { file: string; bytes: number; sha256: string }[] };
      const file = receipt.files.find(item => item.file === report.rows[0]!.output)!;
      file.bytes = bytes.length; file.sha256 = sha256(bytes);
      const receiptText = json(receipt); await writeFile(join(options.out, 'receipt.json'), receiptText);
      await writeFile(join(options.out, 'COMPLETE.json'), json({ schemaVersion: 1, status: 'complete', receiptSha256: sha256(receiptText) }));
    }
    await expect(verifyAssets(options.out)).rejects.toThrow();
  });

  it.each(['basename', 'symlink', 'hardlink', 'dirty', 'nested-out'])('refuses %s before publishing', async kind => {
    const options = await fixture(), art = join(options.input, 'art.png');
    if (kind === 'basename') await writeFile(join(options.input, 'art.jpg'), await readFile(art));
    if (kind === 'symlink') await symlink(art, join(options.input, 'linked.png'));
    if (kind === 'hardlink') await link(art, join(options.input, 'linked.png'));
    if (kind === 'dirty') await mkdir(options.out);
    if (kind === 'nested-out') options.out = join(options.input, 'out');
    await expect(runAssets(options)).rejects.toThrow(); expect(await markerExists(options.out)).toBe(false);
  });

  it('refuses a source changed after planning even when replacement has the same bytes', async () => {
    const options = await fixture(), plan = await buildPlan(options, performance.now()), path = join(options.input, 'art.png');
    await rename(path, join(roots.at(-1)!, 'retained.png'));
    await writeFile(path, await readFile(join(roots.at(-1)!, 'retained.png')));
    await expect(boundSource(plan, plan.sources[0]!)).rejects.toThrow('identity');
    await expect(sourceFence(plan)).rejects.toThrow();
  });

  it('parses both verify spellings and rejects duplicate, unknown and nonfinite inputs', () => {
    expect(args(['verify', '--out', 'delivery'])).toEqual({ verify: 'delivery' });
    expect(args(['--verify', '--out', 'delivery'])).toEqual({ verify: 'delivery' });
    for (const argv of [['verify', '--out', 'a', '--out', 'b'], ['verify', '--input', 'x'],
      ['trim', '--input', 'a', '--out', 'b', '--padding', 'Infinity'], ['trim', '--input', 'a', '--out', 'b', '--padding', '1', '--canvas', '0x0']]) {
      expect(() => args(argv)).toThrow();
    }
  });
});

describe('visibility', () => {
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
});
