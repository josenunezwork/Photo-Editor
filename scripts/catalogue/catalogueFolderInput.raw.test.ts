/**
 * Camera RAW (DNG) and `.hif` on the catalogue CLI: admitted by the folder scan, taken over by Method on release,
 * developed by the editor's RAW decoder in `decodeSourceSrgbCached`, and reported (never dropped) by the callers that
 * still read through `decodeSourceSrgb` alone. Inputs are synthetic, written to `.tmp/` by the test.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';
import { writeSyntheticDng } from '@/lib/image/rawDng.testFixture';
import { decodeRawImage, RAW_WASM_SHA256 } from '@/lib/image/rawImageDecode';
import { decodeSourceSrgb } from '../marketplaceBatch/decode';
import { NO_ORIGINALS, scanCatalogueFolder } from './catalogueFolderInput';
import { decodedSourceKey, decodeRawSource, decodeSourceSrgbCached } from './localMethod';
import { heldReleaseSources } from './release';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function folder(): Promise<string> {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/raw-input-test-')); roots.push(root);
  return root;
}

const PATCHES: [number, number, number][] = [[200, 60, 40], [60, 160, 80], [50, 80, 190], [128, 128, 128]];
const dng = () => writeSyntheticDng({ patches: PATCHES, columns: 2, patchSize: 16 }).bytes;
const HEIF_ENC = '/opt/homebrew/bin/heif-enc';

describe('camera RAW and .hif on the catalogue CLI', () => {
  it('admits the RAW kinds the decoder reads and .hif, and lists the others as skipped photos', async () => {
    const root = await folder();
    for (const name of ['a.dng', 'b.DNG', 'c.hif', 'd.nef', 'e.cr2', 'f.cr3', 'g.arw', 'h.orf', 'i.rw2', 'j.raf', 'k.jpg']) await writeFile(join(root, name), name);
    const scan = await scanCatalogueFolder(root);
    expect(scan.images).toEqual(['a.dng', 'b.DNG', 'c.hif', 'd.nef', 'g.arw', 'k.jpg']);
    expect(scan.skipped).toEqual(['e.cr2', 'f.cr3', 'h.orf', 'i.rw2', 'j.raf']
      .map(source => ({ source, reason: 'unsupported-format', photo: true })));
    expect(NO_ORIGINALS).toMatch(/PNG, JPEG, WebP or HEIC/u);
  });

  it('hands DNG and .hif originals to Method on release, as it does every format Prepare cannot read', () => {
    const row = (source: string) => ({ sourceImage: source, listingId: source, imageId: source, status: 'prepared' as const,
      complete: true, approvedForRelease: false, sourceSha256: 'a'.repeat(64), outputs: [], exceptions: [] });
    expect(heldReleaseSources([row('a.dng'), row('c.hif'), row('k.jpg')])).toEqual(['a.dng', 'c.hif']);
  });

  it('develops a DNG to upright sRGB pixels through decodeSourceSrgbCached, with or without the run cache', async () => {
    const decoded = await decodeSourceSrgbCached(dng(), undefined, 'consume', null);
    if (!decoded.ok) throw new Error(decoded.reason);
    const { width, height, rgba, orientation, alphaInput } = decoded.source;
    expect([width, height, orientation, alphaInput]).toEqual([32, 32, 1, false]);
    // Developed as the editor opens it, so a photo looks the same in both.
    const wasm = new Uint8Array(readFileSync(new URL('../../native/raw-wasm/raw_decoder.wasm', import.meta.url)));
    expect(rgba).toEqual((await decodeRawImage(dng(), { maxPixels: 1024, wasm, demosaic: 'rcd' })).data);
    expect(await decodeRawSource(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(64).fill(0)]))).toBeNull();
    const damaged = await decodeRawSource(dng().slice(0, 400));
    expect(damaged && !damaged.ok ? damaged.reason : '').toMatch(/^decode-failed: /u);
  });

  it('reports a DNG as unreadable with a reason where only decodeSourceSrgb reads (audit-set, the reference photo)', async () => {
    const decoded = await decodeSourceSrgb(dng());
    expect(decoded.ok).toBe(false);
    expect(decoded.ok ? '' : decoded.reason).toMatch(/^unsupported-format: /u);
  });

  it('keys the decode cache on the RAW decoder sources (rawSource.ts, rawImageDecode.ts) and its pinned binary, and nothing else new', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const hash = createHash('sha256').update('decodeSourceSrgb-v1\0').update(process.version);
    for (const name of ['../marketplaceBatch/decode.ts', '../marketplaceBatch/iccConvert.ts', './rawSource.ts', '../../src/lib/image/rawImageDecode.ts']) {
      hash.update('\0').update(readFileSync(fileURLToPath(new URL(name, import.meta.url))));
    }
    hash.update('\0').update(RAW_WASM_SHA256);
    const identity = hash.digest('hex');
    expect(decodedSourceKey(bytes)).toBe(createHash('sha256').update(identity).update('\0').update(bytes).digest('hex'));
  });

  it('decodes a .hif written by heif-enc', async (context) => {
    if (!existsSync(HEIF_ENC)) { context.skip(`${HEIF_ENC} is not installed; the .hif decode cell is skipped`); return; }
    const root = await folder();
    const png = new PNG({ width: 16, height: 16 });
    for (let i = 0; i < 16 * 16; i += 1) png.data.set([40, 120, 200, 255], i * 4);
    await writeFile(join(root, 'in.png'), PNG.sync.write(png));
    execFileSync(HEIF_ENC, ['--quality', '95', '-o', join(root, 'shot.hif'), join(root, 'in.png')], { stdio: 'ignore' });
    const scan = await scanCatalogueFolder(root);
    expect(scan.images).toEqual(['in.png', 'shot.hif']);
    const decoded = await decodeSourceSrgbCached(new Uint8Array(readFileSync(join(root, 'shot.hif'))), undefined, 'consume', null);
    if (!decoded.ok) throw new Error(decoded.reason);
    expect([decoded.source.format, decoded.source.width, decoded.source.height]).toEqual(['heic', 16, 16]);
    expect(Math.abs(decoded.source.rgba[2]! - 200)).toBeLessThan(12);
  });
});
