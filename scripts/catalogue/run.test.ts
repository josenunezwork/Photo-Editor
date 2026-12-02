import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../graphicsPack/decode';
import * as marketplaceDecode from '../marketplaceBatch/decode';
import * as marketplaceEncode from '../marketplaceBatch/exportImage';
import * as marketplaceSegmentation from '../marketplaceBatch/segmentation';
import { BatchJournal, batchInput, refuseHeldOutPath } from './batchJournal';
import { hash, parseListings, type Listing } from './identity';
import * as framing from './presentationFrameProgram';
import type { ImageRow } from './report';
import { runCatalogue } from './run';
import { builtinStages } from './stages';

const fixtures = resolve('scripts/catalogue/fixtures');
const fixturePath = (name: string) => batchInput(join(fixtures, name));

async function catalogueFixture(root: string, ids: string[], imagesPerListing = Infinity) {
  const options = {
    listings: join(root, 'listings.json'), assets: join(root, 'assets'), spec: join(root, 'spec.json'),
    out: join(root, 'out'), resume: false, dryRun: false, only: [], shard: null,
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
    // Triage thumbnails use their own cache and quality setting. Count the marketplace and final image encodes.
    const counts = () => [decode.mock.calls.length, segment.mock.calls.length, frame.mock.calls.length,
      encode.mock.calls.filter(([, , , , quality]) => quality !== 74).length];
    const clear = () => [decode, segment, frame, encode].forEach(spy => spy.mockClear());
    expect(counts()).toEqual([2, 2, 2, 6]);
    const same = (await runCatalogue({ ...options, resume: true }, () => {}))!;
    expect(same.rows).toEqual(before.rows);
    expect(counts()).toEqual([2, 2, 2, 6]);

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
}, 120_000);

it('holds shared vendor badges and a single diagonal overlay while preserving a clean release', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp('.tmp/catalogue-mark-guard-'));
  try {
    const { options, writeListings } = await catalogueFixture(root, []);
    const spec = JSON.parse(await readFile(options.spec, 'utf8'));
    await writeFile(options.spec, JSON.stringify({
      ...spec, mark: null, shadow: 'keep', blockingQc: [],
      stages: { separation: 'editor', tone: 'none' },
    }));
    const width = 256, height = 256;
    const paths = ['badge-a.png', 'badge-b.png', 'badge-c.png', 'diagonal.png', 'clean.png'];
    for (const [i, path] of paths.entries()) {
      const data = new Uint8Array(width * height * 4).fill(255);
      const paint = (x0: number, y0: number, w: number, h: number, rgb: readonly number[]) => {
        for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set(rgb, (y * width + x) * 4);
      };
      const variant = i < 3 ? i : 0;
      paint(88 - variant * 16, 35 + variant * 12, 80 + variant * 32, 186 - variant * 24, [36, 70, 115, 255]);
      if (i < 3) {
        paint(199, 225, 42, 16, [28, 40, 62, 255]);
        for (let glyph = 0; glyph < 5; glyph++) paint(203 + 7 * glyph, 230, 3, 6, [250, 250, 250, 255]);
      }
      if (path === 'diagonal.png') {
        for (let glyph = 0; glyph < 7; glyph++) paint(30 + 27 * glyph, 187 - 23 * glyph, 3, 18, [215, 25, 30, 255]);
      }
      await writeFile(join(options.assets, path), encodeRgba8Png({ width, height, data }));
    }
    const listings = paths.map((path, i) => ({ id: 'mark-' + i, title: 'Product', images: [{ path }] }));
    await writeListings(listings.slice(0, 3).concat(listings.slice(4)));
    const shared = (await runCatalogue(options, () => {}))!;
    const clean = shared.rows.find(row => row.sourceImage === 'clean.png')!;
    expect(clean).toMatchObject({ status: 'prepared', approvedForRelease: true });
    expect(clean.outputs[0]?.sha256).toBe('f55fee1bc060a91744bb33d34594db1c0a3333e3154638b3b03379e125aec218');
    for (const row of shared.rows.filter(row => row.sourceImage.startsWith('badge-'))) {
      expect(row).toMatchObject({ status: 'held', approvedForRelease: false });
      expect(row.exceptions).toContainEqual(expect.objectContaining({
        stage: 'mark', reason: 'vendor-mark-present', blocking: true,
      }));
    }
    expect(await readFile(join(options.out, 'summary.md'), 'utf8')).toContain('npm run method run --method <look>');

    const legacyOptions = { ...options, out: join(root, 'partial') };
    await writeListings(listings.slice(0, 1));
    const small = (await runCatalogue(legacyOptions, () => {}))!;
    expect(small.rows[0]).toMatchObject({ status: 'prepared', approvedForRelease: true });
    await writeListings(listings.slice(0, 3).concat(listings.slice(4)));
    const resumed = (await runCatalogue({ ...legacyOptions, resume: true, only: ['mark-4'] }, () => {}))!;
    const retained = resumed.rows.find(row => row.sourceImage === 'badge-a.png')!;
    expect(retained).toMatchObject({ status: 'held', approvedForRelease: false });
    expect(retained.outputs).toEqual(small.rows[0]!.outputs);

    await writeListings(listings.slice(3, 4));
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
}, 120_000);
