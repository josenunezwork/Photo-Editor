import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../graphicsPack/decode';
import { BatchJournal, batchInput, refuseHeldOutPath } from './batchJournal';
import { hash, parseListings, type Listing } from './identity';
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
