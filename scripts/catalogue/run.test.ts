import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../graphicsPack/decode';
import * as marketplaceDecode from '../marketplaceBatch/decode';
import * as marketplaceEncode from '../marketplaceBatch/exportImage';
import * as marketplaceSegmentation from '../marketplaceBatch/segmentation';
import { BatchJournal, batchInput, refuseHeldOutPath } from './batchJournal';
import { PersistentPhotoWorker } from './batchSupervisor';
import * as editorSession from './editorSession';
import { hash, parseListings, type Listing } from './identity';
import * as framing from './presentationFrameProgram';
import * as prepareMarkGuard from './prepareMarkGuard';
import * as rawSource from './rawSource';
import * as qualifyPool from './releaseQualifyWorkerPool';
import type { ImageRow } from './report';
import { runCatalogue } from './run';
import { builtinStages, StageFailure } from './stages';
import { parseArgs, prepareConcurrency, PREPARE_CONCURRENCY_ENV } from './args';
import { SRGB_PROFILE } from '@/lib/image/documentColorSettings';
import { checkMarketplaceImage, MARKETPLACE_PROFILES } from '@/lib/marketplace';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { NO_HARDWARE_EVIDENCE } from './hardwareTone';

vi.mock('node:os', async importOriginal => {
  const os = await importOriginal<typeof import('node:os')>();
  return { ...os, availableParallelism: vi.fn(os.availableParallelism) };
});

// One real headless editor session (Vite loopback server + Chromium) for the whole file. The editor separation stage
// starts one per image when no session is passed in, and several cases here run it over four to ten images, so each
// start is a browser launch. Cases share the one session through a wrapper whose close() is a no-op; afterAll closes
// the real one. Its caches are keyed by the source sha, and every case that counts analysis or render calls does it on
// its own wrapper around this session, so what a case asserts does not depend on what an earlier case warmed.
const realStartEditorSession = editorSession.startCatalogueEditorSession;
let sharedEditorSession = null as Promise<editorSession.CatalogueEditorSession> | null;
beforeEach(() => {
  vi.spyOn(editorSession, 'startCatalogueEditorSession').mockImplementation(async () => {
    const pending = sharedEditorSession ??= realStartEditorSession();
    const session = await pending.catch(error => { if (sharedEditorSession === pending) sharedEditorSession = null; throw error; });
    return { ...session, close: async () => {} };
  });
});
afterAll(async () => {
  const pending = sharedEditorSession;
  sharedEditorSession = null;
  if (pending) await (await pending.catch(() => null))?.close();
});

const fixtures = resolve('scripts/catalogue/fixtures');
const fixturePath = (name: string) => batchInput(join(fixtures, name));

async function catalogueFixture(root: string, ids: string[], imagesPerListing = Infinity) {
  const options = {
    listings: join(root, 'listings.json'), assets: join(root, 'assets'), spec: join(root, 'spec.json'),
    out: join(root, 'out'), resume: false, dryRun: false, only: [], shard: null, concurrency: 1,
  };
  const listings = parseListings(JSON.parse(await readFile(await fixturePath('listings.json'), 'utf8')))
    .filter(listing => ids.includes(listing.id))
    .map(listing => ({ ...listing, images: listing.images.slice(0, imagesPerListing) }));
  await mkdir(join(options.assets, 'inputs'), { recursive: true });
  for (const { images } of listings) for (const image of images) {
    await copyFile(await fixturePath(image.path), join(options.assets, image.path));
  }
  await copyFile(await fixturePath('shop-mark.png'), join(root, 'shop-mark.png'));
  await copyFile(await fixturePath('shop-presentation.json'), options.spec);
  const writeListings = (current: Listing[]) => writeFile(options.listings, JSON.stringify({ listings: current }));
  await writeListings(listings);
  return { options, listings, writeListings };
}

it('reuses CPU separation across a branding revision and reruns placement and encoding', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-separation-'));
  const decode = vi.spyOn(marketplaceDecode, 'decodeSourceSrgb');
  // The review page reads its thumbnails through this wrapper, which calls decodeSourceSrgb once per PNG or JPEG.
  const thumbnailDecode = vi.spyOn(rawSource, 'decodeSourceSrgbOrRaw');
  const segment = vi.spyOn(marketplaceSegmentation, 'segmentSource');
  const frame = vi.spyOn(framing, 'runPresentationFrame');
  const encode = vi.spyOn(marketplaceEncode, 'encodeOutput');
  try {
    const { options, writeListings } = await catalogueFixture(root, []);
    const width = 251, height = 221;
    const images = ['product.png', 'adjacent.png'];
    for (const [index, path] of images.entries()) {
      const data = new Uint8Array(width * height * 4).fill(255);
      const box = index === 0 ? { left: 99, top: 37, right: 151, bottom: 185 } : { left: 28, top: 15, right: 222, bottom: 205 };
      for (let y = box.top; y < box.bottom; y++) for (let x = box.left; x < box.right; x++) {
        data.set([25, 55, 90, 255], (y * width + x) * 4);
      }
      await writeFile(join(options.assets, path), encodeRgba8Png({ width, height, data }));
    }
    await writeListings(images.map((path, i) => ({ id: 'product-' + i, title: 'Product', images: [{ path }] })));
    const original = JSON.parse(await readFile(options.spec, 'utf8'));
    const spec = {
      ...original, format: 'jpeg', sizes: [{ name: 'hero', width, height }, { name: 'mini', width: 31, height: 39 }],
      framing: { rule: 'centre', margin: 0.04 }, blockingQc: [],
      mark: { file: 'shop-mark.png', anchor: 'bottom-right', opacity: 75,
        mode: 'relative', widthFraction: 0.2, insetFraction: 0.04, minHeightPx: 10 },
    };
    await writeFile(options.spec, JSON.stringify(spec));
    const before = (await runCatalogue(options, () => {}))!;
    // Triage thumbnails use their own cache, decode wrapper and quality setting. Count the marketplace decodes and the
    // marketplace and final image encodes.
    const counts = () => [decode.mock.calls.length - thumbnailDecode.mock.calls.length, segment.mock.calls.length, frame.mock.calls.length,
      encode.mock.calls.filter(([, , , , quality]) => quality !== 74).length];
    const clear = () => [decode, thumbnailDecode, segment, frame, encode].forEach(spy => spy.mockClear());
    expect(counts()).toEqual([2, 2, 2, 6]);
    // One before and one after thumbnail for each of the two photos; an unchanged resume reads them from the cache.
    expect(thumbnailDecode).toHaveBeenCalledTimes(4);
    const same = (await runCatalogue({ ...options, resume: true }, () => {}))!;
    expect(same.rows).toEqual(before.rows);
    expect(counts()).toEqual([2, 2, 2, 6]);
    expect(thumbnailDecode).toHaveBeenCalledTimes(4);

    const revised = { ...spec, mark: { ...spec.mark, opacity: 88 } };
    await writeFile(options.spec, JSON.stringify(revised));
    clear();
    const warm = (await runCatalogue({ ...options, resume: true }, () => {}))!;
    expect(counts()).toEqual([0, 0, 2, 6]);
    clear();
    const cold = (await runCatalogue({ ...options, out: join(root, 'clean') }, () => {}))!;
    expect(counts()).toEqual([2, 2, 2, 6]);
    const outcomes = (rows: ImageRow[]) => rows.map(row => ({
      status: row.status, approved: row.approvedForRelease,
      segmentation: row.marketplace?.verdict,
      reasons: row.exceptions.map(({ stage, reason, blocking }) => ({ stage, reason, blocking })),
      outputs: row.outputs.map(({ size, sha256 }) => ({ size, sha256 })),
    }));
    expect(outcomes(warm.rows)).toEqual(outcomes(cold.rows));
    for (const [index, warmRow] of warm.rows.entries()) {
      for (const [outputIndex, output] of warmRow.outputs.entries()) {
        const cleanOutput = cold.rows[index]!.outputs[outputIndex]!;
        expect(await readFile(join(options.out, output.path))).toEqual(await readFile(join(root, 'clean', cleanOutput.path)));
      }
    }
    expect(warm.rows[0]!.outputs[0]!.sha256).not.toBe(before.rows[0]!.outputs[0]!.sha256);
    expect(warm.rows[0]!.outputs[0]!.evidence).toMatchObject({ markPolicy: { applied: true } });
    expect(warm.rows[1]!.outputs[0]!.evidence).toMatchObject({ markPolicy: { applied: false, reviewReason: 'mark-clearance' } });
    expect(warm.rows[1]!.outputs[0]!.sha256).toBe(before.rows[1]!.outputs[0]!.sha256);

    const checkpointDirectory = join(options.out, '.separation-checkpoints');
    const files = await readdir(checkpointDirectory);
    expect(files).toHaveLength(2);
    const [first, second] = files.map(file => join(checkpointDirectory, file)) as [string, string];
    const bytes = await readFile(first);
    // A valid payload under the wrong key and an intact payload with a bad digest both require cold work.
    await writeFile(second, bytes);
    bytes[0] = bytes[0]! ^ 1;
    await writeFile(first, bytes);
    await writeFile(options.spec, JSON.stringify(spec));
    clear();
    const repaired = (await runCatalogue({ ...options, resume: true }, () => {}))!;
    expect(counts()).toEqual([2, 2, 2, 6]);
    expect(outcomes(repaired.rows)).toEqual(outcomes(before.rows));

    const source = join(options.assets, images[0]!);
    const replacement = await decodeSource(await readFile(source));
    replacement.data[0] = 252;
    await writeFile(source, encodeRgba8Png(replacement));
    clear();
    const changed = (await runCatalogue({ ...options, resume: true }, () => {}))!;
    expect(counts().slice(0, 3)).toEqual([1, 1, 1]);
    expect(changed.rows[0]!.sourceSha256).not.toBe(repaired.rows[0]!.sourceSha256);
    expect(changed.rows[1]).toEqual(repaired.rows[1]);

    // A tone stage can change the consumed raster without changing the original file identity.
    const tone = vi.spyOn(builtinStages.tone.get('none')!, 'run').mockImplementationOnce(async (path, context) => {
      const toned = await decodeSource(await readFile(path));
      toned.data.set([230, 230, 230, 255]);
      const destination = join(context.directory, 'toned-source.png');
      await writeFile(destination, encodeRgba8Png(toned));
      return destination;
    });
    await writeFile(options.spec, JSON.stringify(revised));
    clear();
    const retone = (await runCatalogue({ ...options, resume: true }, () => {}))!;
    expect(counts().slice(0, 3)).toEqual([1, 1, 2]);
    expect(retone.rows[0]!.sourceSha256).toBe(changed.rows[0]!.sourceSha256);
    tone.mockRestore();

    const matted = await decodeSource(await readFile(source));
    matted.data[3] = 0;
    await writeFile(source, encodeRgba8Png(matted));
    clear();
    const matteRevision = (await runCatalogue({ ...options, resume: true }, () => {}))!;
    expect(counts().slice(0, 2)).toEqual([1, 1]);
    expect(segment.mock.calls[0]?.[0].alphaMask?.[0]).toBe(0);
    expect(matteRevision.rows[0]!.sourceSha256).not.toBe(retone.rows[0]!.sourceSha256);
    expect(matteRevision.rows[1]).toEqual(retone.rows[1]);
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);

it('updates price snapshots and only reruns stages for a changed dependency, damaged output or unproven legacy row', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-listing-reuse-'));
  const separation = vi.spyOn(builtinStages.separation.get('marketplace-cpu')!, 'run');
  const tone = vi.spyOn(builtinStages.tone.get('none')!, 'run');
  try {
    const { options, listings, writeListings } = await catalogueFixture(root, ['SKU-002', 'SKU-020'], 1);
    const before = (await runCatalogue(options, () => {}))!;
    expect(before.rows.map(row => row.status), before.rows.flatMap(row => row.exceptions.map(entry => `${entry.listingId} ${entry.reason}`)).join('\n'))
      .toEqual(['held', 'prepared']);
    expect(before.rows.map(row => row.outputs.length)).toEqual([1, 1]);
    expect(separation).toHaveBeenCalledTimes(2);
    expect(tone).toHaveBeenCalledTimes(2);
    const journalRows = async () => [...(await BatchJournal.read<ImageRow>(await batchInput(options.out), false)).rows()]
      .map(row => row.result!);
    const beforeReceipts = await journalRows();
    expect(beforeReceipts.every(row => /^[a-f0-9]{64}$/u.test(row.renderFingerprint ?? ''))).toBe(true);
    expect(before.rows.every(row => !Object.hasOwn(row, 'renderFingerprint'))).toBe(true);

    const revised: Listing[] = listings.map(listing => ({ ...listing, price: 123.45 }));
    await writeListings(revised);
    const [heldId, preparedId] = before.rows.map(row => row.imageId) as [string, string];
    const resume = async (rendered: string[], reason: string) => {
      separation.mockClear();
      tone.mockClear();
      const result = (await runCatalogue({ ...options, resume: true }, () => {}))!;
      expect(separation.mock.calls.map(([, context]) => basename(dirname(context.directory))), reason).toEqual(rendered);
      expect(tone, reason).toHaveBeenCalledTimes(rendered.length);
      return result;
    };
    const dryLog: string[] = [];
    await runCatalogue({ ...options, resume: true, dryRun: true }, line => dryLog.push(line));
    expect(dryLog.filter(line => line.includes('"action":"reuse"'))).toHaveLength(2);
    const after = await resume([], 'price-only update');
    for (const [index, row] of after.rows.entries()) {
      const original = before.rows[index]!;
      expect(row).toMatchObject({ status: original.status, approvedForRelease: original.approvedForRelease,
        outputs: original.outputs, exceptions: original.exceptions, evidenceDirectory: original.evidenceDirectory,
        renderOrigin: { fingerprint: original.fingerprint, listingSnapshotSha256: original.listingSnapshotSha256 } });
      expect(row.fingerprint).not.toBe(original.fingerprint);
      expect(row.listingSnapshotSha256).not.toBe(original.listingSnapshotSha256);
      expect(after.listingSnapshots[row.listingSnapshotSha256]).toEqual(revised[index]);
      for (const output of row.outputs) expect(hash(await readFile(join(options.out, output.path)))).toBe(output.sha256);
    }
    const afterReceipts = await journalRows();
    expect(afterReceipts.map(row => row.renderFingerprint)).toEqual(beforeReceipts.map(row => row.renderFingerprint));
    expect(afterReceipts.map(({ renderFingerprint: _renderFingerprint, ...row }) => row)).toEqual(after.rows);
    // The journal and snapshot sidecars must recover a price revision before manifest publication.
    await writeFile(join(options.out, 'manifest.json'), JSON.stringify(before));
    expect((await resume([], 'interrupted manifest publication')).rows).toEqual(after.rows);
    for (const listing of revised) listing.price = 130;
    await writeListings(revised);
    const repriced = await resume([], 'second price revision');
    expect(repriced.rows.map(row => row.renderOrigin)).toEqual(after.rows.map(row => row.renderOrigin));

    const source = join(options.assets, revised[0]!.images[0]!.path);
    await writeFile(source, Buffer.concat([await readFile(source), Buffer.of(0)]));
    const sourceChange = await resume([heldId], 'source bytes');
    expect(sourceChange.rows[0]!.sourceSha256).not.toBe(after.rows[0]!.sourceSha256);

    const markPath = join(root, 'shop-mark.png');
    const mark = await decodeSource(await readFile(markPath));
    const visibleAlpha = mark.data.findIndex((value, index) => index % 4 === 3 && value > 0);
    expect(visibleAlpha).toBeGreaterThan(0);
    mark.data[visibleAlpha - 1] = 255 - mark.data[visibleAlpha - 1]!;
    await writeFile(markPath, encodeRgba8Png(mark));
    await resume([heldId, preparedId], 'mark bytes');

    revised[1]!.images[0]!.view = 'rear';
    await writeListings(revised);
    await resume([preparedId], 'image view');

    revised[1]!.title = 'A different title';
    await writeListings(revised);
    const renamed = await resume([preparedId], 'title used in the output name');
    const prepared = renamed.rows[1]!;
    expect(basename(prepared.outputs[0]!.path)).toContain('a-different-title');

    const outputPath = join(options.out, prepared.outputs[0]!.path);
    await writeFile(outputPath, 'damaged candidate');
    revised[1]!.price = 150;
    await writeListings(revised);
    const repaired = (await resume([preparedId], 'candidate digest mismatch on a price revision')).rows[1]!;
    expect(repaired.outputs[0]!.path).not.toBe(prepared.outputs[0]!.path);
    expect(repaired.outputs[0]!.sha256).toBe(prepared.outputs[0]!.sha256);
    expect(await readFile(outputPath, 'utf8')).toBe('damaged candidate');

    revised[0]!.unclassified = 'changed';
    await writeListings(revised);
    const current = await resume([heldId], 'unclassified listing metadata');

    const legacy = { ...current, rows: current.rows.map(({ renderOrigin: _origin, ...row }) => row) };
    await writeFile(join(options.out, 'manifest.json'), JSON.stringify(legacy));
    await rm(join(options.out, 'rows.ndjson'));
    await resume([], 'unchanged legacy snapshot');
    revised[1]!.price = 155;
    await writeListings(revised);
    await resume([preparedId], 'price revision without a legacy render fingerprint');
  } finally {
    separation.mockRestore();
    tone.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it('preserves editor approval on a price edit and reruns an unchanged source when its peer changes the tone target', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-tone-reuse-'));
  const separation = vi.spyOn(builtinStages.separation.get('editor')!, 'run');
  const tone = vi.spyOn(builtinStages.tone.get('match')!, 'run');
  try {
    const { options, listings, writeListings } = await catalogueFixture(root, ['SKU-003', 'SKU-005']);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({ ...spec, format: 'jpeg', mark: null, shadow: 'keep', blockingQc: ['segmentation', 'drift'],
      stages: { separation: 'editor', tone: 'match' } }));
    const readToneTarget = async () => {
      const plan = JSON.parse(await readFile(join(options.out, 'tone-plan.json'), 'utf8')) as {
        groups: Record<string, { targetLuminance: number; referenceCount: number }>;
      };
      return plan.groups['sku:sku-005'];
    };
    const before = (await runCatalogue(options, () => {}))!;
    const held = before.rows.find(row => row.listingId === 'SKU-003')!;
    const prepared = before.rows.find(row => row.listingId === 'SKU-005')!;
    expect(held).toMatchObject({ status: 'held', approvedForRelease: false });
    expect(prepared).toMatchObject({ status: 'prepared', approvedForRelease: true });
    expect(separation).toHaveBeenCalledTimes(3);
    expect(tone).toHaveBeenCalledTimes(3);
    const beforeTarget = await readToneTarget();
    expect(beforeTarget?.referenceCount).toBe(2);

    separation.mockClear();
    tone.mockClear();
    await writeListings(listings.map(listing => ({ ...listing, price: 125 })));
    const revised = (await runCatalogue({ ...options, resume: true }, () => {}))!;
    expect(separation).not.toHaveBeenCalled();
    expect(tone).not.toHaveBeenCalled();
    expect(revised.rows.map(row => row.approvedForRelease)).toEqual(before.rows.map(row => row.approvedForRelease));
    expect(revised.rows.map(row => row.outputs)).toEqual(before.rows.map(row => row.outputs));

    const peerPath = join(options.assets, listings[1]!.images[1]!.path);
    const peer = await decodeSource(await readFile(peerPath));
    for (let i = 0; i < peer.data.length; i += 4) {
      if (Math.min(peer.data[i]!, peer.data[i + 1]!, peer.data[i + 2]!) >= 230) continue;
      for (let channel = i; channel < i + 3; channel++) peer.data[channel] = Math.round(peer.data[channel]! * 0.6);
    }
    await writeFile(peerPath, encodeRgba8Png(peer));
    const changed = (await runCatalogue({ ...options, resume: true }, () => {}))!;
    const changedTarget = await readToneTarget();
    expect(changedTarget?.referenceCount).toBe(2);
    expect(changedTarget?.targetLuminance).not.toBe(beforeTarget?.targetLuminance);
    const rerendered = changed.rows.find(row => row.imageId === prepared.imageId)!;
    const previous = revised.rows.find(row => row.imageId === prepared.imageId)!;
    expect(rerendered.sourceSha256).toBe(previous.sourceSha256);
    expect(rerendered.listingSnapshotSha256).toBe(previous.listingSnapshotSha256);
    expect(separation.mock.calls.filter(([, context]) => context.sourceSha256 === prepared.sourceSha256)).toHaveLength(1);
    expect(tone.mock.calls.filter(([, context]) => context.sourceSha256 === prepared.sourceSha256)).toHaveLength(1);
    expect(rerendered.evidenceDirectory).not.toBe(previous.evidenceDirectory);
  } finally {
    separation.mockRestore();
    tone.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 300_000);

function markGuardPhotos() {
  const width = 256, height = 256;
  const photo = (variant: number, options: { badge?: boolean; leg?: boolean; diagonal?: boolean }) => {
    const data = new Uint8Array(width * height * 4).fill(255);
    const paint = (x0: number, y0: number, w: number, h: number, rgb: readonly number[]) => {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set(rgb, (y * width + x) * 4);
    };
    paint(88 - variant * 16, 35 + variant * 12, 80 + variant * 32, 186 - variant * 24, [36, 70, 115, 255]);
    if (options.leg) {
      // A pale grey leg joined to the product that reaches 3 px into the badge.
      paint(160, 200, 56, 8, [210, 212, 215, 255]);
      paint(205, 200, 11, 28, [210, 212, 215, 255]);
    }
    if (options.badge) {
      paint(199, 225, 42, 16, [28, 40, 62, 255]);
      for (let glyph = 0; glyph < 5; glyph++) paint(203 + 7 * glyph, 230, 3, 6, [250, 250, 250, 255]);
    }
    if (options.diagonal) {
      for (let glyph = 0; glyph < 7; glyph++) paint(30 + 27 * glyph, 187 - 23 * glyph, 3, 18, [215, 25, 30, 255]);
    }
    return encodeRgba8Png({ width, height, data });
  };
  return new Map([
    ['badge-a.png', photo(0, { badge: true })],
    ['badge-b.png', photo(1, { badge: true })],
    ['badge-c.png', photo(2, { badge: true })],
    ['diagonal.png', photo(0, { diagonal: true })],
    ['clean.png', photo(0, {})],
    ['touching.png', photo(0, { badge: true, leg: true })],
  ]);
}

const markExceptions = (row: ImageRow | undefined, reason: string) => row?.exceptions.filter(entry => entry.reason === reason) ?? [];

it('cleans isolated vendor badges, holds a touching badge and a diagonal overlay, and keeps a clean release', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-mark-guard-'));
  try {
    const { options, writeListings } = await catalogueFixture(root, []);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({
      ...spec, mark: null, shadow: 'keep', blockingQc: [],
      stages: { separation: 'editor', tone: 'none' },
    }));
    const photos = markGuardPhotos();
    for (const [path, bytes] of photos) await writeFile(join(options.assets, path), bytes);
    const listings = [...photos.keys()].map((path, i) => ({ id: 'mark-' + i, title: 'Product', images: [{ path }] }));
    const setListings = listings.filter(listing => listing.images[0]!.path !== 'diagonal.png');
    await writeListings(setListings);
    const shared = (await runCatalogue(options, () => {}))!;
    const byName = (rows: ImageRow[], name: string) => rows.find(row => row.sourceImage === name)!;
    const clean = byName(shared.rows, 'clean.png');
    expect(clean).toMatchObject({ status: 'prepared', approvedForRelease: true });
    expect(clean.outputs[0]?.sha256).toBe('f55fee1bc060a91744bb33d34594db1c0a3333e3154638b3b03379e125aec218');
    expect(clean.exceptions.filter(entry => entry.stage === 'mark')).toEqual([]);
    for (const name of ['badge-a.png', 'badge-b.png', 'badge-c.png']) {
      const row = byName(shared.rows, name);
      expect(row, name).toMatchObject({ status: 'prepared', approvedForRelease: true });
      expect(row.sourceSha256).toBe(hash(photos.get(name)!));
      const removed = markExceptions(row, 'vendor-mark-removed');
      expect(removed).toEqual([expect.objectContaining({
        stage: 'mark', blocking: false,
        evidence: expect.objectContaining({ cleanedSha256: expect.stringMatching(/^[a-f0-9]{64}$/u), guardOutcome: 'applied' }),
      })]);
      const cleanedSha256 = (removed[0]!.evidence as { cleanedSha256: string }).cleanedSha256;
      expect(cleanedSha256).not.toBe(row.sourceSha256);
      expect(hash(await readFile(join(options.out, row.evidenceDirectory!, 'source.png')))).toBe(cleanedSha256);
      expect(markExceptions(row, 'vendor-mark-present')).toEqual([]);
    }
    const touching = byName(shared.rows, 'touching.png');
    expect(touching).toMatchObject({ status: 'held', approvedForRelease: false });
    expect(markExceptions(touching, 'vendor-mark-present')).toEqual([expect.objectContaining({
      stage: 'mark', blocking: true, evidence: expect.objectContaining({ guardOutcome: 'capability-mask-touched-product' }),
    })]);
    // The held photo is rendered from its original bytes, so the leg cannot have been touched.
    expect(await readFile(join(options.out, touching.evidenceDirectory!, 'source.png'))).toEqual(Buffer.from(photos.get('touching.png')!));
    const summaryText = await readFile(join(options.out, 'summary.md'), 'utf8');
    expect(summaryText).toContain('npm run method run --method <look>');
    expect(summaryText).toContain('3 vendor marks removed');
    expect(JSON.parse(await readFile(join(options.out, 'summary.json'), 'utf8'))).toMatchObject({ released: 4, held: 1, vendorMarksRemoved: 3 });

    // A partial resume keeps a release made from the cleaned source and does not record the removal twice.
    const cleanId = setListings.find(listing => listing.images[0]!.path === 'clean.png')!.id;
    const kept = (await runCatalogue({ ...options, resume: true, only: [cleanId] }, () => {}))!;
    const keptBadge = byName(kept.rows, 'badge-a.png');
    expect(keptBadge).toMatchObject({ status: 'prepared', approvedForRelease: true, outputs: byName(shared.rows, 'badge-a.png').outputs });
    expect(markExceptions(keptBadge, 'vendor-mark-removed')).toHaveLength(1);
    // A changed source holds the retained release again.
    const changedSource = await decodeSource(Buffer.from(photos.get('badge-a.png')!));
    changedSource.data[(128 * 256 + 100) * 4] = 40;
    await writeFile(join(options.assets, 'badge-a.png'), encodeRgba8Png(changedSource));
    const changed = (await runCatalogue({ ...options, resume: true, only: [cleanId] }, () => {}))!;
    expect(byName(changed.rows, 'badge-a.png')).toMatchObject({ status: 'held', approvedForRelease: false });
    expect(markExceptions(byName(changed.rows, 'badge-a.png'), 'source-mark-check-unavailable')).toEqual([expect.objectContaining({
      stage: 'qc', blocking: true, evidence: 'source-changed-since-release',
    })]);
    await writeFile(join(options.assets, 'badge-a.png'), photos.get('badge-a.png')!);

    // A release made before the set could learn the badge was rendered with it, so a later partial resume holds it.
    const legacyOptions = { ...options, out: join(root, 'partial') };
    await writeListings(setListings.slice(0, 1));
    const small = (await runCatalogue(legacyOptions, () => {}))!;
    expect(small.rows[0]).toMatchObject({ status: 'prepared', approvedForRelease: true });
    await writeListings(setListings);
    const resumed = (await runCatalogue({ ...legacyOptions, resume: true, only: [cleanId] }, () => {}))!;
    const retained = byName(resumed.rows, 'badge-a.png');
    expect(retained).toMatchObject({ status: 'held', approvedForRelease: false });
    expect(retained.outputs).toEqual(small.rows[0]!.outputs);
    expect(markExceptions(retained, 'vendor-mark-present')).toEqual([expect.objectContaining({ blocking: true })]);

    await writeListings(listings.filter(listing => listing.images[0]!.path === 'diagonal.png'));
    const single = (await runCatalogue({ ...options, out: join(root, 'single') }, () => {}))!;
    expect(single.rows[0]).toMatchObject({ status: 'held', approvedForRelease: false,
      exceptions: expect.arrayContaining([expect.objectContaining({
        stage: 'qc', reason: 'overlay-text', blocking: true,
        evidence: expect.objectContaining({ kinds: expect.arrayContaining(['diagonal-stamp']) }),
      })]),
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 300_000);

it('analyses, renders and marks a cleaned source under one cache key', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-mark-key-'));
  const sessions = vi.spyOn(editorSession, 'startSupervisedCatalogueEditorSession');
  const analysed: string[] = [], rendered: string[] = [];
  sessions.mockImplementation(async () => {
    const session = await editorSession.startCatalogueEditorSession();
    return {
      ...session,
      analyzeSource: request => { analysed.push(request.cacheKey); return session.analyzeSource(request); },
      renderCandidate: request => { rendered.push(request.cacheKey); return session.renderCandidate(request); },
      close: () => session.close(),
    };
  });
  try {
    const { options, writeListings } = await catalogueFixture(root, []);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({
      ...spec, format: 'jpeg', shadow: 'keep', blockingQc: [], sizes: [{ name: 'square', width: 256, height: 256 }],
      framing: { rule: 'centre', margin: 0.075 },
      mark: { file: 'shop-mark.png', anchor: 'bottom-right', opacity: 85, mode: 'relative', widthFraction: 0.16, insetFraction: 0.02, minHeightPx: 10 },
      stages: { separation: 'editor', tone: 'match' },
    }));
    const photos = markGuardPhotos();
    const names = ['badge-a.png', 'badge-b.png', 'badge-c.png', 'clean.png'];
    for (const name of names) await writeFile(join(options.assets, name), photos.get(name)!);
    await writeListings(names.map((path, i) => ({ id: 'key-' + i, title: 'Product', images: [{ path }] })));
    const result = (await runCatalogue(options, () => {}))!;
    const keys = result.rows.map(row => {
      const removed = markExceptions(row, 'vendor-mark-removed')[0];
      return removed ? (removed.evidence as { cleanedSha256: string }).cleanedSha256 : row.sourceSha256!;
    });
    expect(result.rows.filter(row => markExceptions(row, 'vendor-mark-removed').length)).toHaveLength(3);
    expect(new Set(analysed)).toEqual(new Set(keys));
    expect(rendered).toEqual(keys);
    for (const row of result.rows) {
      expect(row.exceptions.filter(entry => entry.reason.includes('binding')), row.sourceImage).toEqual([]);
      expect(row.outputs, row.sourceImage).toHaveLength(1);
      expect(row.outputs[0]!.evidence, row.sourceImage).toMatchObject({ markPolicy: expect.anything() });
    }
    expect(result.rows.some(row => (row.outputs[0]!.evidence as { markPolicy: { applied: boolean } }).markPolicy.applied
      && markExceptions(row, 'vendor-mark-removed').length)).toBe(true);
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);

it.each([false, true])('keeps fallback cleans out of shared tone analysis (hardware: %s)', async hardwareTone => {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-fallback-tone-'));
  const analysed: Parameters<editorSession.CatalogueEditorSession['analyzeSource']>[0][] = [];
  const rendered: Parameters<editorSession.CatalogueEditorSession['renderCandidate']>[0][] = [];
  const photos = markGuardPhotos();
  const original = photos.get('badge-a.png')!;
  const originalSha = hash(original);
  const createGuard = prepareMarkGuard.createPrepareMarkGuard;
  let applyFallback = false;
  let fallbackCalls = 0;
  let cleaned = null as prepareMarkGuard.CleanSourceResult | null;
  vi.spyOn(prepareMarkGuard, 'createPrepareMarkGuard').mockImplementation(count => {
    const guard = createGuard(count);
    return {
      ...guard,
      async cleanSource(bytes) {
        const result = await guard.cleanSource(bytes);
        if (hash(bytes) !== originalSha) return result;
        expect(result.bytes).not.toBeNull();
        if (!applyFallback) {
          const finding: prepareMarkGuard.PrepareMarkFinding = {
            stage: 'mark', reason: 'vendor-mark-present', blocking: true,
            evidence: { guardOutcome: 'capability-mask-touched-product' },
          };
          return { bytes: null, cleanedSha256: null, finding, findings: [finding] };
        }
        fallbackCalls++;
        const finding: prepareMarkGuard.PrepareMarkFinding = {
          stage: 'mark', reason: 'vendor-mark-removed', blocking: false,
          evidence: { guardOutcome: 'template-fallback-applied', cleanedSha256: result.cleanedSha256 },
        };
        const fallback: prepareMarkGuard.CleanSourceResult & { readonly toneInput: 'original' } = {
          ...result, finding, findings: [finding], toneInput: 'original',
        };
        cleaned = fallback;
        return fallback;
      },
    };
  });
  vi.spyOn(editorSession, 'startSupervisedCatalogueEditorSession').mockImplementation(async () => {
    const session = await editorSession.startCatalogueEditorSession();
    return {
      ...session,
      analyzeSource: request => { analysed.push(request); return session.analyzeSource(request); },
      renderCandidate: request => { rendered.push(request); return session.renderCandidate(request); },
      close: () => session.close(),
    };
  });
  try {
    const { options, writeListings } = await catalogueFixture(root, []);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({
      ...spec, format: 'jpeg', mark: null, shadow: 'keep', blockingQc: [],
      sizes: [{ name: 'square', width: 256, height: 256 }],
      framing: { rule: 'centre', margin: 0.075 }, stages: { separation: 'editor', tone: 'match' },
    }));
    const names = ['product_1.jpg', 'product_2.png', 'product_3.png', 'product_4.png'];
    const sourceNames = ['badge-a.png', 'badge-b.png', 'badge-c.png', 'clean.png'];
    for (const [index, name] of names.entries()) await writeFile(join(options.assets, name), photos.get(sourceNames[index]!)!);
    await writeListings([{ id: 'tone-group', title: 'Product', images: names.map(path => ({ path })) }]);
    const toneOptions = { ...options, ...(hardwareTone ? { hardwareTone: true as const } : {}) };
    const before = (await runCatalogue(toneOptions, () => {}))!;
    const beforePlan = await readFile(join(options.out, 'tone-plan.json'));
    analysed.length = rendered.length = 0;
    applyFallback = true;
    const out = join(root, 'fallback');
    const after = (await runCatalogue({ ...toneOptions, out }, () => {}))!;
    expect(fallbackCalls).toBe(1);
    expect(analysed).toHaveLength(names.length);
    expect(analysed[0]!.fileName).toBe('product_1.jpg');
    expect(analysed[0]!.cacheKey).toBe(originalSha);
    expect(hash(analysed[0]!.bytes)).toBe(originalSha);
    expect(Buffer.from(analysed[0]!.bytes)).toEqual(Buffer.from(original));
    expect(await readFile(join(out, 'tone-plan.json'))).toEqual(beforePlan);
    if (!hardwareTone) {
      const plan = JSON.parse(beforePlan.toString());
      expect(Object.values(plan.groups)).toEqual([expect.objectContaining({
        targetLuminance: expect.any(Number), targetNeutralPoint: expect.anything(),
      })]);
      expect(Object.keys(plan.adjustments).length).toBeGreaterThan(0);
    }
    for (const [index, row] of after.rows.entries()) {
      const old = before.rows[index]!;
      expect(row.outputs).toHaveLength(1);
      if (index === 0) {
        expect(cleaned?.cleanedSha256).toBeTruthy();
        expect(rendered[0]!.cacheKey).toBe(cleaned!.cleanedSha256);
        expect(hash(rendered[0]!.bytes)).toBe(cleaned!.cleanedSha256);
        expect(markExceptions(row, 'vendor-mark-removed')[0]!.evidence).toMatchObject({ cleanedSha256: cleaned!.cleanedSha256 });
        expect(row.fingerprint).not.toBe(old.fingerprint);
        expect(old.approvedForRelease).toBe(false);
      } else {
        expect(row.fingerprint).toBe(old.fingerprint);
        expect(row.outputs.map(output => output.sha256)).toEqual(old.outputs.map(output => output.sha256));
        expect(await readFile(join(out, row.outputs[0]!.path))).toEqual(await readFile(join(options.out, old.outputs[0]!.path)));
        const removal = markExceptions(row, 'vendor-mark-removed')[0];
        if (removal) {
          const sha = (removal.evidence as { cleanedSha256: string }).cleanedSha256;
          expect(analysed[index]!.cacheKey).toBe(sha);
          expect(hash(analysed[index]!.bytes)).toBe(sha);
          expect(sha).not.toBe(row.sourceSha256);
        }
      }
    }
    expect(after.rows.filter(row => markExceptions(row, 'vendor-mark-removed').length)).toHaveLength(3);
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);

const parallelFrame: editorSession.CatalogueEditorSession['renderCandidate'] = async input => {
  const source = await decodeSource(Buffer.from(input.bytes));
  const subject = new Uint8Array(source.width * source.height);
  for (let y = 80; y < 240; y++) subject.fill(255, y * source.width + 80, y * source.width + 200);
  const renderedSizes: editorSession.RenderedSizePayload[] = [];
  for (const size of input.sizes) {
    const { continuation, evidence } = await framing.runPresentationFrame({
      source, sourceSha256: input.cacheKey, subject, ...size,
      margin: input.margin, background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', mark: input.markBinding,
      render(raster, plan) {
        const evidence = frameSubjectOnBackground({
          ...raster, rgba: raster.data, subjectAlpha: subject, shadow: 'none',
          targetSize: plan, targetFill: 1 - 2 * input.margin,
        });
        return { raster: { width: evidence.width, height: evidence.height, data: evidence.rgba }, evidence };
      },
    });
    const profile = MARKETPLACE_PROFILES.shopify;
    const checked = checkMarketplaceImage({
      output: { width: size.width, height: size.height, data: evidence.rgba }, alpha: evidence.alpha,
      resampledSource: evidence.resampledSource, profiles: [profile],
    });
    renderedSizes.push({
      ...size, continuation, rgba: evidence.rgba, canvasAlpha: evidence.alpha, shadowFootprint: evidence.shadowFootprint,
      marketplaceOutput: {
        profileId: profile.id, path: size.name, format: 'png', presetHash: input.cacheKey,
        metrics: checked.metrics, verdict: checked.verdicts[0]!,
      },
    });
  }
  return {
    width: source.width, height: source.height, sizes: renderedSizes, colorProfile: SRGB_PROFILE,
    segmentationStatus: 'ok', segmentationReason: null, cutoutMethod: 'alpha-input', sourceBorderContact: 0,
    sourceCutoutCoverage: null, sourceCutoutNormBbox: null, sourceEnvelope: null,
    timingsMs: { decodeMs: 0, cutoutMs: 0, gpuRefineMs: 0, toneMs: 0, compositeMs: 0 },
  };
};

async function parallelFixture(root: string) {
  const fixture = await catalogueFixture(root, []);
  const spec = JSON.parse(await readFile(fixture.options.spec, 'utf8'));
  await writeFile(fixture.options.spec, JSON.stringify({ ...spec, mark: null, blockingQc: [],
    sizes: [{ name: 'shop', width: 64, height: 64 }], stages: { separation: 'editor', tone: 'match' } }));
  const names = Array.from({ length: 6 }, (_, i) => `parallel-${i}.png`);
  for (const [index, name] of names.entries()) {
    const data = new Uint8Array(320 * 320 * 4).fill(255);
    for (let y = 80; y < 240; y++) for (let x = 80; x < 200; x++) data.set([40 + index * 10, 70, 90, 255], (y * 320 + x) * 4);
    await writeFile(join(fixture.options.assets, name), encodeRgba8Png({ width: 320, height: 320, data }));
  }
  await fixture.writeListings(names.map(path => ({ id: path, title: 'Product', images: [{ path }] })));
  return fixture.options;
}

// Concurrent Prepare starts one child process per slot to qualify outputs. Spawning and warming those children
// dominates these tests under load; the pool's fallback is the in-process qualifier, which yields identical bytes,
// so only the test that asserts the off-thread path starts real children.
// `together` holds the first calls until that many sessions work at once. How far the photos overlap otherwise depends on
// the machine's I/O, so a peak of 4 cannot be expected without it; when fewer can ever overlap, the test times out.
function parallelSessions(reverse: boolean, failName?: string, inProcessQualify = true, together = 0) {
  if (inProcessQualify) {
    vi.spyOn(qualifyPool, 'startQualifyWorker').mockImplementation(() => ({ ...qualifyPool.inProcessQualifier, warm: async () => {} }));
  }
  const analysis = new Map<string, number>();
  const names = new Map<string, string>();
  const rendered: { name: string; session: number }[] = [];
  const closed: number[] = [], completed: string[] = [];
  let created = 0, active = 0, peak = 0;
  const settled: string[] = [];
  const waiting: { name: string; resolve: () => void }[] = [];
  let allTogether = () => {};
  const barrier = together > 0 ? new Promise<void>(resolve => { allTogether = resolve; }) : Promise.resolve();
  const rendezvous = async (name: string) => {
    if (!reverse || created !== 3) return;
    await new Promise<void>(resolve => {
      waiting.push({ name, resolve });
      if (waiting.length === 3) {
        const group = waiting.splice(0).sort((a, b) => b.name.localeCompare(a.name));
        queueMicrotask(() => { for (const entry of group) entry.resolve(); });
      }
    });
  };
  vi.spyOn(editorSession, 'verifyHeadlessEditorAvailable').mockResolvedValue();
  vi.spyOn(editorSession, 'startSupervisedCatalogueEditorSession').mockImplementation(async () => {
    const session = created++;
    let busy = false;
    const invoke = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
      expect(busy).toBe(false);
      busy = true; active++; peak = Math.max(peak, active);
      if (active === together) allTogether();
      try { await barrier; const result = await fn(); await rendezvous(name); settled.push(name); return result; }
      finally { busy = false; active--; }
    };
    return {
      startupMs: 0,
      analyzeSource: input => invoke(input.fileName, async () => {
        analysis.set(input.cacheKey, session);
        names.set(input.cacheKey, input.fileName);
        return { width: 320, height: 320, originalWidth: 320, originalHeight: 320,
          colorProfile: SRGB_PROFILE, segmentationStatus: 'ok', segmentationReason: null,
          cutoutMethod: 'alpha-input', sourceBorderContact: 0, sourceEnvelope: null,
          toneSample: { id: input.fileName, subjectLuminance: 0.3, neutralPoint: [1, 1, 1],
            neutralSource: 'identity', p99ChannelLinear: 0.8, sampledPixels: 100 },
          ...(input.hardwareTone ? { anchorEvidence: NO_HARDWARE_EVIDENCE } : {}),
          timingsMs: { decodeMs: 0, cutoutMs: 0 } };
      }),
      renderCandidate: input => invoke(names.get(input.cacheKey) ?? input.cacheKey, async () => {
        rendered.push({ name: input.cacheKey, session });
        if (failName && names.get(input.cacheKey) === failName) throw new Error('row-scoped synthetic render failure');
        const result = await parallelFrame(input);
        completed.push(input.fileName);
        return result;
      }),
      close: async () => { closed.push(session); },
    };
  });
  return { analysis, rendered, closed, completed, settled, stats: () => ({ created, peak }) };
}

it('holds a product past the spec enlargement limit, whatever its marketplace verdict, and leaves the rest released', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-enlargement-'));
  vi.spyOn(qualifyPool, 'startQualifyWorker').mockImplementation(() => ({ ...qualifyPool.inProcessQualifier, warm: async () => {} }));
  try {
    const { options, writeListings } = await catalogueFixture(root, []);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    const base = { ...spec, format: 'jpeg', quality: 95, shadow: 'keep', mark: null, filename: '{listingId}.{ext}',
      framing: { rule: 'centre', margin: 0.075 }, sizes: [{ name: 'square', width: 1000, height: 1000 }],
      blockingQc: ['segmentation', 'drift', 'halo', 'fill', 'centre', 'background', 'components'], stages: { separation: 'editor', tone: 'match' } };
    const products = [580, 540, 430, 300, 200];
    for (const product of products) {
      const data = new Uint8Array(1000 * 1000 * 4).fill(255), start = (1000 - product) / 2;
      for (let y = start; y < start + product; y++) for (let x = start; x < start + product; x++) data.set([70, 90, 110, 255], (y * 1000 + x) * 4);
      await writeFile(join(options.assets, `p${product}.png`), encodeRgba8Png({ width: 1000, height: 1000, data }));
    }
    await writeListings(products.map(product => ({ id: `p${product}`, title: 'Product', images: [{ path: `p${product}.png` }] })));
    const released = async (value: unknown, out: string) => {
      await writeFile(options.spec, JSON.stringify(value));
      return (await runCatalogue({ ...options, out: join(root, out) }, () => {}))!.rows;
    };
    // Without a limit nothing changes: every size is released, as before.
    expect((await released(base, 'before')).map(row => row.approvedForRelease)).toEqual([true, true, true, true, true]);
    const rows = await released({ ...base, maxEnlargement: 1.5 }, 'limited');
    expect(rows.map(row => row.approvedForRelease)).toEqual([true, false, false, false, false]);
    expect(rows.map(row => row.exceptions.filter(entry => entry.blocking).map(entry => entry.reason))).toEqual([[],
      ['enlargement(needs=1.57x,limit=1.50x)'], ['enlargement(needs=1.98x,limit=1.50x)'],
      ['enlargement(needs=2.83x,limit=1.50x)'], ['enlargement(needs=4.25x,limit=1.50x)']]);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 300_000);

it.each([false, true])('parallel prepare preserves artifacts and affinity under reversed completion (hardware %s)', async hardware => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-'));
  try {
    const originalOptions = await parallelFixture(root);
    const comparableViewsPath = join(root, 'views.json');
    const listings = JSON.parse(await readFile(originalOptions.listings, 'utf8')) as { listings: Listing[] };
    const labels = await Promise.all(listings.listings.map(async listing => ({ path: listing.images[0]!.path,
      view: 'front', finish: 'blue', sourceSha256: hash(await readFile(join(originalOptions.assets, listing.images[0]!.path))) })));
    await writeFile(comparableViewsPath, JSON.stringify({ schema: 'catalogue-comparable-views-v1', labels }));
    const options = { ...originalOptions, comparableViewsPath };
    const clock = () => vi.spyOn(performance, 'now').mockReturnValue(100);
    clock();
    const serial = parallelSessions(false);
    const serialManifest = (await runCatalogue({ ...options, concurrency: 1, ...(hardware ? { hardwareTone: true as const } : {}) }, () => {}))!;
    expect(serialManifest.rows.flatMap(row => row.outputs)).toHaveLength(6);
    expect(serial.rendered).toHaveLength(6);
    const artifacts = ['manifest.json', 'tone-plan.json', 'tone-references.json', 'rows.ndjson'];
    const before = await Promise.all(artifacts.map(name => readFile(join(options.out, name))));
    expect(before[3]!.toString().trim().split('\n').map(line => (JSON.parse(line) as { key: string }).key))
      .toEqual(serialManifest.rows.map(row => row.imageId));
    vi.restoreAllMocks(); clock();
    const parallel = parallelSessions(true, undefined, hardware);
    // Each parallel slot qualifies its outputs in its own child process; the bytes must match the serial in-process run.
    const startWorker = qualifyPool.startQualifyWorker;
    const offThread = { workers: 0, qualified: 0, fallbacks: [] as string[] };
    vi.spyOn(qualifyPool, 'startQualifyWorker').mockImplementation(onFallback => {
      offThread.workers++;
      const worker = startWorker(reason => { offThread.fallbacks.push(reason); onFallback?.(reason); });
      return { ...worker, qualify: async job => { offThread.qualified++; return worker.qualify(job); } };
    });
    const out = join(root, 'parallel');
    await runCatalogue({ ...options, out, concurrency: 3, ...(hardware ? { hardwareTone: true as const } : {}) }, () => {});
    expect(offThread).toEqual({ workers: 3, qualified: 6, fallbacks: [] });
    expect(parallel.stats()).toEqual({ created: 3, peak: 3 });
    expect(parallel.settled.slice(0, 3)).toEqual(['parallel-2.png', 'parallel-1.png', 'parallel-0.png']);
    expect(parallel.closed.sort()).toEqual([0, 1, 2]);
    expect(parallel.rendered).toHaveLength(6);
    for (const render of parallel.rendered) expect(render.session).toBe(parallel.analysis.get(render.name));
    for (const [index, name] of artifacts.entries()) expect(await readFile(join(out, name)), name).toEqual(before[index]);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('parallel prepare continues after a row-scoped failure and resumes a durable prefix', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-resume-'));
  try {
    const options = await parallelFixture(root);
    vi.spyOn(performance, 'now').mockReturnValue(100);
    parallelSessions(false, 'parallel-1.png');
    const baseline = (await runCatalogue({ ...options, concurrency: 1 }, () => {}))!;
    expect(baseline.rows.filter(row => row.status === 'error')).toHaveLength(1);
    vi.restoreAllMocks(); vi.spyOn(performance, 'now').mockReturnValue(100);
    const sessions = parallelSessions(false, 'parallel-1.png');
    const append = BatchJournal.prototype.append;
    let appends = 0;
    const journal = vi.spyOn(BatchJournal.prototype, 'append').mockImplementation(async function (this: BatchJournal<unknown>, row) {
      if (appends++ === 2) throw new Error('simulated publication interruption');
      await append.call(this, row);
    });
    const out = join(root, 'interrupted');
    await expect(runCatalogue({ ...options, out, concurrency: 3 }, () => {})).rejects.toThrow('simulated publication interruption');
    expect(sessions.stats().created).toBe(3);
    expect(sessions.closed.sort()).toEqual([0, 1, 2]);
    expect((await readFile(join(out, 'rows.ndjson'), 'utf8')).trim().split('\n')).toHaveLength(2);
    journal.mockRestore();
    const resumed = (await runCatalogue({ ...options, out, concurrency: 1, resume: true }, () => {}))!;
    // A failed row is retried; complete attempts retain their original relative evidence paths.
    expect(resumed.rows.map(row => [row.imageId, row.status, row.approvedForRelease, row.outputs.map(output => output.sha256)]))
      .toEqual(baseline.rows.map(row => [row.imageId, row.status, row.approvedForRelease, row.outputs.map(output => output.sha256)]));
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('prepare concurrency accepts integers 1 through 8 and rejects invalid values', () => {
  const args = ['--listings', 'l.json', '--assets', 'assets', '--spec', 's.json', '--out', 'out', '--local-only', '--on-error', 'report-and-continue'];
  for (const value of ['1', '3', '8']) expect(parseArgs([...args, '--concurrency', value])).toMatchObject({ concurrency: Number(value) });
  for (const value of ['0', '9', '1.5', '-1', 'NaN', 'Infinity', '3x']) expect(() => parseArgs([...args, '--concurrency', value])).toThrow();
  expect(() => parseArgs([...args, '--concurrency'])).toThrow();
  expect(() => parseArgs([...args, '--concurrency', '2', '--concurrency', '3'])).toThrow();
});

it('prepare concurrency defaults to the machine and direct API validation precedes writes', async () => {
  const machine = { parallelism: () => 18, availableBytes: () => 20 * 1024 ** 3, env: {} };
  expect(prepareConcurrency(undefined, machine)).toBe(4);
  expect(prepareConcurrency(8, machine)).toBe(8);
  for (const concurrency of [0, 9, 1.5, NaN, Infinity, -1]) {
    await expect(runCatalogue({ listings: 'missing', assets: 'missing', spec: 'missing', out: 'missing',
      resume: false, dryRun: false, only: [], shard: null, concurrency }, () => {})).rejects.toThrow('--concurrency');
  }
});

it('prepare without a concurrency flag sizes its sessions from the machine and keeps serial rows', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-default-'));
  try {
    const { concurrency, ...options } = await parallelFixture(root);
    const clock = () => vi.spyOn(performance, 'now').mockReturnValue(100);
    clock();
    parallelSessions(false);
    const serial = await runCatalogue({ ...options, concurrency }, () => {});
    vi.restoreAllMocks(); clock();
    vi.stubEnv(PREPARE_CONCURRENCY_ENV, '');
    vi.mocked(availableParallelism).mockReturnValue(32);
    vi.spyOn(process, 'availableMemory').mockReturnValue(64 * 1024 ** 3);
    const sessions = parallelSessions(false, undefined, true, 4);
    const logs: string[] = [];
    const automatic = await runCatalogue({ ...options, out: join(root, 'automatic') }, line => logs.push(line));
    expect(sessions.stats()).toEqual({ created: 4, peak: 4 });
    expect(sessions.analysis.size).toBe(6);
    expect(sessions.rendered).toHaveLength(6);
    expect(sessions.closed.sort()).toEqual([0, 1, 2, 3]);
    expect(logs.some(line => line.startsWith('Editor sessions: 4; requested auto;'))).toBe(true);
    expect(automatic?.rows).toEqual(serial?.rows);
    // The env pin keeps a caller that runs inside one browser slot serial on the same big machine.
    vi.stubEnv(PREPARE_CONCURRENCY_ENV, '1');
    const pinned = parallelSessions(false);
    await runCatalogue({ ...options, out: join(root, 'pinned') }, () => {});
    expect(pinned.stats()).toEqual({ created: 1, peak: 1 });
  } finally { vi.unstubAllEnvs(); vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('parallel prepare closes late successful startups and preserves the primary failure', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-start-'));
  try {
    const options = await parallelFixture(root);
    vi.spyOn(editorSession, 'verifyHeadlessEditorAvailable').mockResolvedValue();
    const closed: number[] = [];
    let starts = 0;
    vi.spyOn(editorSession, 'startSupervisedCatalogueEditorSession').mockImplementation(async () => {
      const index = starts++;
      if (index === 1) throw new Error('startup failure');
      await new Promise<void>(resolve => setImmediate(resolve));
      return { startupMs: 0,
        analyzeSource: async () => { throw new Error('must not analyze after failed startup'); },
        renderCandidate: async () => { throw new Error('must not render after failed startup'); },
        close: async () => { closed.push(index); if (index === 0) throw new Error('close failure'); } };
    });
    const logs: string[] = [];
    await expect(runCatalogue({ ...options, concurrency: 3 }, line => logs.push(line))).rejects.toThrow('startup failure');
    expect(starts).toBe(3);
    expect(closed.sort()).toEqual([0, 2]);
    expect(logs).toContain('Catalogue cleanup failed: close failure');
    // A new invocation can acquire the released output lock.
    await expect(runCatalogue({ ...options, concurrency: 3, resume: true }, () => {})).resolves.toMatchObject({ rows: expect.any(Array) });
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
});

it('parallel prepare preserves affinity on a non-prefix selection and cleans sources in the slot children', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-selection-'));
  try {
    const options = await parallelFixture(root);
    // Real slot children: this test asserts the off-thread clean path.
    const sessions = parallelSessions(false, undefined, false);
    const createGuard = prepareMarkGuard.createPrepareMarkGuard;
    let cleans = 0, offThread = 0, learned = 0;
    vi.spyOn(prepareMarkGuard, 'createPrepareMarkGuard').mockImplementation(count => {
      const guard = createGuard(count);
      return { ...guard,
        learn: async sources => { learned++; await guard.learn(sources); },
        cleanSource: async (bytes, offload) => {
          cleans++;
          // In-process cleans stay serialized inside the guard (prepareMarkGuard.test.ts); here every clean has a child.
          return guard.cleanSource(bytes, offload && (async job => {
            const outcome = await offload(job);
            if (outcome && 'result' in outcome) offThread++;
            return outcome;
          }));
        } };
    });
    const result = (await runCatalogue({ ...options, concurrency: 3, only: ['parallel-1.png', 'parallel-4.png', 'parallel-5.png'] }, () => {}))!;
    expect(sessions.stats().created).toBe(3);
    expect(result.rows).toHaveLength(3);
    expect(sessions.analysis.size).toBe(6);
    expect(sessions.rendered).toHaveLength(3);
    for (const row of sessions.rendered) expect(row.session).toBe(sessions.analysis.get(row.name));
    expect({ learned, cleans, offThread }).toEqual({ learned: 1, cleans: 6, offThread: 6 });
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it.each([1, 3])('parallel prepare resumes a successful durable prefix byte-identically at concurrency %s', async concurrency => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-exact-resume-'));
  try {
    const options = await parallelFixture(root);
    vi.spyOn(performance, 'now').mockReturnValue(100);
    parallelSessions(false);
    await runCatalogue(options, () => {});
    const baseline = await readFile(join(options.out, 'manifest.json'));
    const append = BatchJournal.prototype.append;
    let appends = 0;
    const journal = vi.spyOn(BatchJournal.prototype, 'append').mockImplementation(async function (this: BatchJournal<unknown>, row) {
      if (appends++ === 2) throw new Error('simulated publication interruption');
      await append.call(this, row);
    });
    const out = join(root, 'interrupted');
    await expect(runCatalogue({ ...options, out, concurrency: 3 }, () => {})).rejects.toThrow('simulated publication interruption');
    journal.mockRestore();
    await runCatalogue({ ...options, out, concurrency, resume: true }, () => {});
    expect(await readFile(join(out, 'manifest.json'))).toEqual(baseline);
    for (const name of ['tone-plan.json', 'tone-references.json']) {
      expect(await readFile(join(out, name))).toEqual(await readFile(join(options.out, name)));
    }
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('parallel prepare runs no-tone renders concurrently without creating analysis requests', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-no-tone-'));
  try {
    const options = await parallelFixture(root);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({ ...spec, stages: { separation: 'editor', tone: 'none' } }));
    const sessions = parallelSessions(true);
    const result = (await runCatalogue({ ...options, concurrency: 3 }, () => {}))!;
    expect(sessions.stats()).toEqual({ created: 3, peak: 3 });
    expect(sessions.analysis.size).toBe(0);
    expect(result.rows.flatMap(row => row.outputs)).toHaveLength(6);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it.each([{ only: [] }, { only: ['parallel-1.png'] }])('parallel prepare keeps CPU separation serial even with selection $only', async ({ only }) => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-cpu-'));
  try {
    const options = await parallelFixture(root);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({ ...spec, stages: { separation: 'marketplace-cpu', tone: 'match' } }));
    const sessions = parallelSessions(false);
    let active = 0, peak = 0, rows = 0;
    vi.spyOn(builtinStages.separation.get('marketplace-cpu')!, 'run').mockImplementation(async () => {
      active++; rows++; peak = Math.max(peak, active);
      try { await new Promise<void>(resolve => setImmediate(resolve)); throw new StageFailure('marketplace', 'synthetic CPU refusal', null); }
      finally { active--; }
    });
    await runCatalogue({ ...options, concurrency: 3, only }, () => {});
    expect(sessions.stats()).toEqual({ created: 1, peak: 1 });
    expect({ rows, peak }).toEqual({ rows: only.length || 6, peak: 1 });
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('parallel prepare balances a sparse no-tone selection across sessions', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-sparse-'));
  try {
    const options = await parallelFixture(root);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({ ...spec, stages: { separation: 'editor', tone: 'none' } }));
    const sessions = parallelSessions(false);
    const result = (await runCatalogue({ ...options, concurrency: 2,
      only: ['parallel-0.png', 'parallel-2.png', 'parallel-4.png'] }, () => {}))!;
    expect(result.rows.flatMap(row => row.outputs)).toHaveLength(3);
    expect(new Set(sessions.rendered.map(row => row.session)).size).toBe(2);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('parallel prepare serial escape stops before admitting another row on publication failure', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-serial-stop-'));
  try {
    const options = await parallelFixture(root);
    const sessions = parallelSessions(false);
    vi.spyOn(BatchJournal.prototype, 'append').mockRejectedValue(new Error('publication failed'));
    await expect(runCatalogue(options, () => {})).rejects.toThrow('publication failed');
    expect(sessions.rendered).toHaveLength(1);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

it('parallel prepare drains an active worker after a fatal row error without publishing beyond the hole', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-parallel-fatal-'));
  let releaseOther = () => {};
  try {
    const options = await parallelFixture(root);
    const sessions = parallelSessions(false);
    const first = hash(await readFile(join(options.assets, 'parallel-0.png')));
    const second = hash(await readFile(join(options.assets, 'parallel-1.png')));
    let announceOther!: () => void;
    const otherStarted = new Promise<void>(resolve => { announceOther = resolve; });
    let announceFatal!: () => void;
    const fatalReached = new Promise<void>(resolve => { announceFatal = resolve; });
    const otherReleased = new Promise<void>(resolve => { releaseOther = resolve; });
    const tone = builtinStages.tone.get('match')!;
    const original = tone.run;
    const stage = vi.spyOn(tone, 'run').mockImplementation(async (source, context) => {
      if (context.sourceSha256 === first) {
        await otherStarted;
        announceFatal();
        throw Object.assign(new Error('synthetic disk full'), { code: 'ENOSPC' });
      }
      if (context.sourceSha256 === second) { announceOther(); await otherReleased; }
      return original(source, context);
    });
    let settled = false;
    const pending = runCatalogue({ ...options, concurrency: 3 }, () => {}).finally(() => { settled = true; });
    const rejected = expect(pending).rejects.toThrow('synthetic disk full');
    await fatalReached;
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(settled).toBe(false);
    expect(sessions.closed).toEqual([]);
    releaseOther();
    await rejected;
    expect(sessions.closed.sort()).toEqual([0, 1, 2]);
    const journal = await readFile(join(options.out, 'rows.ndjson'), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    expect(journal).toBe('');
    stage.mockRestore();
    const resumed = (await runCatalogue({ ...options, concurrency: 3, resume: true }, () => {}))!;
    expect(resumed.rows.flatMap(row => row.outputs)).toHaveLength(6);
  } finally { releaseOther(); vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 30_000);

// Real worker processes that die, around the synthetic frame: 'parallel-1' loses its first worker, 'parallel-2' every one.
const LOSSY_WORKER = `
  import { existsSync, writeFileSync } from 'node:fs';
  process.on('message', ({ work }) => {
    const seen = import.meta.dirname + '/seen';
    if (work === 'parallel-2.png') process.exit(13);
    if (work === 'parallel-1.png' && !existsSync(seen)) { writeFileSync(seen, ''); process.exit(14); }
    process.send({ result: work });
  });
  process.on('disconnect', () => process.exit(0));
`;

it('finishes a batch around dying workers, then continues it on the same arguments with only the unfinished photos', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-lossy-'));
  try {
    const options = { ...await parallelFixture(root), concurrency: 2 };
    const script = resolve(root, 'worker.mjs');
    await writeFile(script, LOSSY_WORKER);
    parallelSessions(false);
    let rendered: string[] = [];
    vi.spyOn(editorSession, 'startSupervisedCatalogueEditorSession').mockImplementation(async losses => {
      const worker = new PersistentPhotoWorker<string, string>('editor', 30_000, script, losses);
      let photo = '';
      return {
        startupMs: 0, beginPhoto: name => { photo = name; }, workerRetries: () => worker.retryCount, close: () => worker.close(),
        analyzeSource: async input => ({ width: 320, height: 320, originalWidth: 320, originalHeight: 320,
          colorProfile: SRGB_PROFILE, segmentationStatus: 'ok', segmentationReason: null, cutoutMethod: 'alpha-input',
          sourceBorderContact: 0, sourceEnvelope: null, timingsMs: { decodeMs: 0, cutoutMs: 0 },
          toneSample: { id: input.fileName, subjectLuminance: 0.3, neutralPoint: [1, 1, 1], neutralSource: 'identity',
            p99ChannelLinear: 0.8, sampledPixels: 100 } }),
        renderCandidate: async input => {
          rendered.push(photo);
          await worker.request(photo, photo);
          return parallelFrame(input);
        },
      };
    });
    const ledger = async () => (await readFile(join(options.out, 'rows.ndjson'), 'utf8')).split('\n').filter(Boolean)
      .map(line => JSON.parse(line) as { result: ImageRow; retries?: number });
    const files = async () => (await readdir(join(options.out, 'candidates'), { recursive: true, withFileTypes: true }))
      .filter(entry => entry.isFile()).map(entry => entry.name).sort();
    const logs: string[] = [];
    const first = (await runCatalogue(options, line => logs.push(line)))!;
    const rows = await ledger();
    expect(rows.map(row => [row.result.sourceImage, row.result.status === 'error', row.retries ?? 0])).toEqual([
      ['parallel-0.png', false, 0], ['parallel-1.png', false, 1], ['parallel-2.png', true, 2],
      ['parallel-3.png', false, 0], ['parallel-4.png', false, 0], ['parallel-5.png', false, 0]]);
    expect(rows[2]!.result.exceptions.at(-1)?.reason).toContain('exited (13)');
    expect(await files()).toEqual(first.rows.flatMap(row => row.outputs.map(output => basename(output.path))).sort());
    expect(await files()).toHaveLength(5);
    expect(logs.at(-1)).toMatch(/Done: 4\n {2}Retried and done: 1\n {4}parallel-1\.png\n {2}Failed: 1\n {4}parallel-2\.png: .*exited \(13\)/u);

    // Power lost while parallel-5 was in flight: half a journal line, no row.json, a partial candidate. parallel-0 is then edited.
    const last = rows.at(-1)!.result;
    const journal = await readFile(join(options.out, 'rows.ndjson'), 'utf8');
    await writeFile(join(options.out, 'rows.ndjson'), journal.slice(0, -40));
    await rm(join(options.out, 'manifest.json'));
    await rm(join(options.out, last.evidenceDirectory, 'row.json'));
    await writeFile(join(options.out, last.outputs[0]!.path), 'partial');
    await copyFile(join(options.assets, 'parallel-3.png'), join(options.assets, 'parallel-0.png'));
    rendered = [];
    const second = (await runCatalogue(options, line => logs.push(line)))!;
    expect(rendered.sort()).toEqual(['parallel-0.png', 'parallel-2.png', 'parallel-5.png']);
    expect(second.rows[5]!.outputs.map(output => output.sha256)).toEqual(last.outputs.map(output => output.sha256));
    expect(logs.at(-1)).toContain('Already done, skipped: 3');

    const spec = await readFile(options.spec, 'utf8');
    await writeFile(options.spec, JSON.stringify({ ...JSON.parse(spec), background: '#eeeeee' }));
    await expect(runCatalogue(options, () => {})).rejects.toThrow('--out holds a run with different settings');
    await writeFile(options.spec, spec);
    rendered = [];
    await runCatalogue({ ...options, fresh: true }, () => {});
    expect(rendered).toHaveLength(6);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 90_000);

it('runs a photo again when the CPU cutout process dies on it', async () => {
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-cpu-loss-'));
  try {
    const options = await parallelFixture(root);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({ ...spec, stages: { separation: 'marketplace-cpu', tone: 'none' } }));
    const listings = JSON.parse(await readFile(options.listings, 'utf8')) as { listings: Listing[] };
    await writeFile(options.listings, JSON.stringify({ listings: listings.listings.slice(0, 1) }));
    const run = vi.spyOn(builtinStages.separation.get('marketplace-cpu')!, 'run')
      .mockRejectedValueOnce(new StageFailure('marketplace', 'marketplace cutout child exited (code null, signal SIGKILL)', null));
    const [row] = (await runCatalogue(options, () => {}))!.rows;
    expect(run).toHaveBeenCalledTimes(2);
    expect(row).toMatchObject({ workerRetries: 1, outputs: [expect.anything()] });
    expect(row!.status).not.toBe('error');
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 60_000);
