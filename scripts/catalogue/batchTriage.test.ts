import { mkdir, mkdtemp, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { writeSyntheticDng } from '@/lib/image/rawDng.testFixture';
import * as decodeModule from '../marketplaceBatch/decode';
import { decodeSource } from '../marketplaceBatch/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import type { Report as MarkReport } from '../studioAssets/produce';
import { parseArgs } from './args';
import { formatCleanSourceRequestsCsv, writeBatchTriage, type TriagePhoto } from './batchTriage';
import { hash } from './identity';
import { runCatalogue } from './run';
import * as stages from './stages';

function corners(width: number, height: number) {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((x < width / 8 || x >= width * 7 / 8) && (y < height / 8 || y >= height * 7 / 8)) {
        data.set([215, 15, 30, 255], (y * width + x) * 4);
      }
    }
  }
  return encodeRgba8Png({ width, height, data });
}

function thumbnails(html: string, format = 'jpeg') {
  return [...html.matchAll(new RegExp(`src="data:image/${format};base64,([^"]+)"`, 'gu'))].map(([, encoded]) => {
    const decoded = decodeSource(Buffer.from(encoded!, 'base64'));
    if (!decoded.ok) throw new Error(decoded.reason);
    return decoded.source;
  });
}

it('keeps all four corner marks in tall and wide overviews and skips the old crop cache', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-triage-corners-'));
  try {
    const tall = corners(108, 216), wide = corners(288, 108);
    const before = join(root, 'before photo.png'), after = join(root, 'after photo.png');
    await writeFile(before, tall);
    await writeFile(after, wide);
    const oldCache = join(root, '.batch-thumbnails');
    await mkdir(oldCache);
    await writeFile(join(oldCache, 'center-144x108-v1-' + hash(tall) + '.jpg'),
      encodeOutput(new Uint8Array(144 * 108 * 4).fill(255), 144, 108, 'jpeg', 74).bytes);
    await writeBatchTriage(root, 'Triage', [
      { photo: 'Corner marks', before, after, status: 'review', stage: 'qc', action: 'Checked', reasons: ['Margins'], severity: [1] },
    ]);

    const html = await readFile(join(root, 'triage.html'), 'utf8');
    const [portrait, landscape] = thumbnails(html);
    for (const [image, xs, ys] of [
      [landscape, [3, 140], [30, 77]],
      [portrait, [47, 96], [3, 104]],
    ] as const) {
      expect(image).toMatchObject({ width: 144, height: 108 });
      for (const x of xs) for (const y of ys) {
        const offset = (y * image!.width + x) * 4;
        expect(image!.rgba[offset]! - image!.rgba[offset + 1]!).toBeGreaterThan(140);
      }
    }
    expect(html).toContain('href="./before%20photo.png"');
    expect(html).toContain('href="./after%20photo.png"');
    expect((await readFile(before)).equals(tall)).toBe(true);
    expect((await readFile(after)).equals(wide)).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('shows identical native coordinates before branding and after export on a retained catalogue row', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-triage-catalogue-'));
  const fixtures = resolve('scripts/catalogue/fixtures');
  const listingFile = join(root, 'one-listing.json'), out = join(root, 'out');
  const args = [
    '--assets', fixtures, '--listings', listingFile, '--spec', join(fixtures, 'shop-presentation.json'),
    '--out', out, '--local-only', '--on-error', 'report-and-continue',
  ];
  try {
    const listings = JSON.parse(await readFile(join(fixtures, 'listings.json'), 'utf8')) as { listings: { id: string }[] };
    await writeFile(listingFile, JSON.stringify({ listings: listings.listings.filter(row => row.id === 'SKU-002') }));
    const manifest = await runCatalogue(parseArgs(args), () => {});
    expect(manifest?.rows).toHaveLength(1);
    const row = manifest!.rows[0]!;
    const output = row.outputs[0]!;
    const markDirectory = join(out, row.evidenceDirectory, 'mark-' + output.size);
    const { report } = JSON.parse(await readFile(join(markDirectory, 'receipt.json'), 'utf8')) as { report: MarkReport };
    const mark = report.rows[0]!;
    const premark = join(out, row.evidenceDirectory, 'mark-input-' + output.size, mark.name);
    const original = join(fixtures, row.sourceImage), exported = join(out, output.path);
    expect(hash(await readFile(original))).toBe(row.sourceSha256);
    expect(hash(await readFile(exported))).toBe(output.sha256);

    const html = await readFile(join(out, 'triage.html'), 'utf8');
    const triage = JSON.parse(await readFile(join(out, 'triage.json'), 'utf8'));
    expect(triage.counts).toEqual({ failed: 0, 'needs-clean-source': 0, review: 1, abstained: 0, completed: 0 });
    expect(resolve(out, triage.rows[0].before)).toBe(original);
    expect(resolve(out, triage.rows[0].after)).toBe(exported);
    expect(html).toContain('Before branding');
    expect(html).toContain('After export');
    expect(thumbnails(html)).toHaveLength(2);
    const details = thumbnails(html, 'png');
    expect(details).toHaveLength(2);
    const box = mark.inspectionBox!;
    for (const [index, path] of [premark, exported].entries()) {
      const decoded = decodeSource(await readFile(path));
      if (!decoded.ok) throw new Error(decoded.reason);
      const { width, rgba } = decoded.source;
      const detail = details[index]!;
      expect(detail).toMatchObject({ width: box.width, height: box.height });
      for (let y = 0; y < box.height; y++) {
        const from = ((box.y + y) * width + box.x) * 4;
        const to = y * detail.width * 4;
        expect(detail.rgba.subarray(to, to + box.width * 4)).toEqual(rgba.subarray(from, from + box.width * 4));
      }
    }

    // A stale intermediate cannot be presented as the framed counterpart on resume.
    await writeFile(premark, await readFile(exported));
    const resumed = await runCatalogue(parseArgs([...args, '--resume']), () => {});
    const retained = resumed?.rows.find(candidate => candidate.imageId === row.imageId);
    expect(retained).toEqual(row);
    const refreshed = await readFile(join(out, 'triage.html'), 'utf8');
    expect(refreshed).not.toContain('Before branding, full size, ' + row.sourceImage);
    expect(refreshed).toContain('Before, full size, ' + row.sourceImage);
    expect(refreshed).toContain('After, full size, ' + row.sourceImage);
    expect(thumbnails(refreshed, 'png')).toHaveLength(1);
    expect(hash(await readFile(exported))).toBe(output.sha256);

    // A legacy journal may supply inspection coordinates even after its before image is absent.
    await unlink(premark);
    expect((await runCatalogue(parseArgs([...args, '--resume']), () => {}))?.rows[0]).toEqual(row);
    const legacy = await readFile(join(out, 'triage.html'), 'utf8');
    expect(legacy).toContain('href="./' + output.path + '"');
    expect(legacy).not.toContain('Before branding');
    expect(thumbnails(legacy, 'png')[0]?.rgba).toEqual(details[1]!.rgba);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 45_000);

it('opens the held small output and reports each size from the CPU catalogue', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-triage-variants-'));
  const fixtures = resolve('scripts/catalogue/fixtures');
  const listings = join(root, 'listings.json'), spec = join(root, 'spec.json'), out = join(root, 'out');
  // Exercise the real CPU pipeline and inject a single-size graphics failure after sizing.
  const sizeOutputs = stages.sizeOutputs;
  const sizing = vi.spyOn(stages, 'sizeOutputs').mockImplementation(async (...args) => (await sizeOutputs(...args)).map(output =>
    output.size === 'unavailable' ? { ...output, source: '', evidence: { reason: 'resample-work-or-memory-limit' } } : output));
  try {
    const input = JSON.parse(await readFile(join(fixtures, 'listings.json'), 'utf8')) as { listings: { id: string }[] };
    await writeFile(listings, JSON.stringify({ listings: input.listings.filter(row => row.id === 'SKU-002') }));
    await writeFile(spec, JSON.stringify({
      version: 1, background: '#ffffff', format: 'png', quality: 95, filename: '{sku}-{size}.{ext}',
      sizes: [{ name: 'shop', width: 256, height: 256 }, { name: 'small', width: 48, height: 48 },
        { name: 'unavailable', width: 64, height: 64 }],
      framing: { rule: 'centre', margin: 0.15 }, blockingQc: [],
      mark: { file: join(fixtures, 'shop-mark.png'), anchor: 'bottom-right', opacity: 75,
        mode: 'relative', widthFraction: 0.25, insetFraction: 0.04, minHeightPx: 16 },
    }));
    const manifest = await runCatalogue(parseArgs([
      '--assets', fixtures, '--listings', listings, '--spec', spec, '--out', out, '--local-only', '--on-error', 'report-and-continue',
    ]), () => {});
    const row = manifest!.rows[0]!;
    expect(row).toMatchObject({ status: 'held', approvedForRelease: false, complete: true });
    expect(sizing).toHaveBeenCalledTimes(1);
    expect(row.outputs.map(output => output.size)).toEqual(['shop', 'small']);
    expect(row.exceptions.filter(entry => entry.blocking).map(entry => entry.reason))
      .toEqual(['placement-out-of-bounds', 'size-withheld:unavailable']);
    const [shop, small] = row.outputs;
    expect(hash(await readFile(join(fixtures, row.sourceImage)))).toBe(row.sourceSha256);
    for (const output of row.outputs) expect(hash(await readFile(join(out, output.path)))).toBe(output.sha256);
    expect([row.sourceSha256, shop!.sha256, small!.sha256]).toEqual([
      '35e5bb920edadda8684c1d5df51bca21b05dfcb3d7377364cf48da844a3f04c3',
      'eee6a796c4752b7fb2f8c891cb23b1da5405f7324af0f4b064f0e622491b1cfd',
      '6bfc8ecfcd08ac7e5bda536225eec004a26ff3dca320a4860f59cd33bc5cc962',
    ]);

    const html = await readFile(join(out, 'triage.html'), 'utf8');
    const triage = JSON.parse(await readFile(join(out, 'triage.json'), 'utf8'));
    expect(triage.rows[0].after).toBe('./' + small!.path);
    expect(html).toContain('href="./' + shop!.path + '"');
    expect(html).toContain('href="./' + small!.path + '"');
    expect(html).toContain('small · 48 × 48 px</a> <span class="variant-status">Held</span><ul><li>placement-out-of-bounds</li>');
    expect(html).toContain('unavailable · 64 × 64 px</strong> <span class="variant-status">Held · No candidate</span><ul><li>size-withheld:unavailable · resample-work-or-memory-limit</li>');
    expect(triage.rows[0].variants).toMatchObject([
      { size: 'shop', path: './' + shop!.path, sha256: shop!.sha256, issues: [] },
      { size: 'small', path: './' + small!.path, sha256: small!.sha256, issues: [{ blocking: true, reason: 'placement-out-of-bounds' }] },
      { size: 'unavailable', issues: [{ blocking: true, reason: 'size-withheld:unavailable', evidenceReason: 'resample-work-or-memory-limit' }] },
    ]);
    expect(triage.rows[0].variants[2]).not.toHaveProperty('path');
    expect(thumbnails(html)).toHaveLength(2);
  } finally {
    sizing.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 45_000);

it('links the first verified held artifact and renders only available review details', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-triage-review-'));
  try {
    const bytes = corners(24, 24);
    const paths = ['source.png', 'prepared.png', 'wrong.png', 'small # "&\'.png', 'before.png']
      .map(name => join(root, name));
    for (const path of paths) await writeFile(path, bytes);
    const [before, prepared, wrong, small, beforeMark] = paths;
    const dimensions = { width: 24, height: 24 };
    const detail = { box: { x: 0, y: 0, width: 12, height: 12 }, size: dimensions,
      before: { path: beforeMark!, sha256: hash(bytes) } };
    const issues = [{ stage: 'mark', reason: 'Clearance < 4 px', blocking: true }];
    const candidate = (path: string, sha256 = hash(bytes)) => ({ path, sha256, detail });
    await writeBatchTriage(root, 'Triage', [{ photo: 'Escaped output', before, status: 'review', stage: 'mark', action: 'Checked',
      reasons: issues.map(issue => issue.reason), severity: [1], variants: [
        { size: 'prepared', dimensions, issues: [], candidate: candidate(prepared!) },
        { size: 'missing', dimensions, issues, candidate: candidate(join(root, 'missing.png')) },
        { size: 'wrong', dimensions, issues, candidate: candidate(wrong!, '0'.repeat(64)) },
        { size: 'small', dimensions, issues, candidate: candidate(small!) },
      ] }]);
    const html = await readFile(join(root, 'triage.html'), 'utf8');
    const { rows: [row] } = JSON.parse(await readFile(join(root, 'triage.json'), 'utf8'));
    expect(row.after).toBe('./small%20%23%20%22%26\'.png');
    expect(row.variants.map((variant: { artifactStatus: string }) => variant.artifactStatus))
      .toEqual(['verified', 'unavailable', 'digest-mismatch', 'verified']);
    expect(html).toContain('href="./small%20%23%20%22%26&#39;.png"');
    expect(html).toContain('Clearance &lt; 4 px');
    expect(html).toContain('Candidate unavailable');
    expect(html).toContain('SHA-256 mismatch');
    expect(html).not.toMatch(/href="\.\/(?:wrong|missing)\.png"/u);
    expect(html).toContain('Branding detail for small');
    expect(html).not.toContain('Branding detail for prepared');
    expect(thumbnails(html)).toHaveLength(2);
    expect(thumbnails(html, 'png').map(({ width, height }) => [width, height])).toEqual([[12, 12], [12, 12]]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('publishes an offline, escaped contact sheet ordered by status and measured severity', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-triage-'));
  const before = resolve('scripts/catalogue/fixtures/inputs/SKU-002__01.jpg');
  const row = (photo: string, status: TriagePhoto['status'], severity: number, reason = 'Margins'): TriagePhoto =>
    ({ photo, before, after: status === 'failed' ? undefined : before, status, action: 'Checked', stage: 'layout', severity: [severity], reasons: [reason], durationMs: severity });
  try {
    const rows = [row('mild.jpg', 'review', 1), row('severe.jpg', 'review', 8, 'Margins <script>'),
      row('failed.jpg', 'failed', 2), row('done.jpg', 'completed', 3)];
    await writeBatchTriage(root, 'Batch <catalogue>', rows);
    const thumbnails = join(root, '.batch-thumbnails');
    const names = await readdir(thumbnails);
    expect(names).toHaveLength(1);
    const cached = join(thumbnails, names[0]!);
    const first = await stat(cached);
    await writeBatchTriage(root, 'Batch <catalogue>', rows);
    expect((await stat(cached)).ino).toBe(first.ino);
    const document = await readFile(join(root, 'triage.html'), 'utf8');
    const report = JSON.parse(await readFile(join(root, 'triage.json'), 'utf8'));
    expect(report.rows.map((entry: TriagePhoto) => entry.photo)).toEqual(['failed.jpg', 'severe.jpg', 'mild.jpg', 'done.jpg']);
    expect(report.hostPeakRssMiB).toBeGreaterThan(0);
    expect(report.counts).toEqual({ failed: 1, 'needs-clean-source': 0, review: 2, abstained: 0, completed: 1 });
    expect(report.stageTimes.layout).toEqual({ count: 4, p50Ms: 2, p95Ms: 8, maxMs: 8 });
    expect(document).toContain('Margins &lt;script&gt;');
    expect(document).toContain('width="144" height="108" src="data:image/jpeg;base64,');
    expect(document.match(/<img /gu)).toHaveLength(7);
    expect(document).not.toMatch(/(?:src|href)="(?:https?:)?\/\//u);
    expect(document.indexOf('severe.jpg')).toBeLessThan(document.indexOf('mild.jpg'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('separates Class H clean-source requests with 1:1 occlusion crops, SKU/URL metadata, and one-click CSV export from hardware-violation reviews', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-triage-clean-source-'));
  const assets = join(root, 'assets');
  const out = join(root, 'out');
  const listingsFile = join(root, 'listings.json');
  const specFile = join(root, 'spec.json');
  try {
    await mkdir(assets);
    // Construct a 280x280 studio product image with a planted 48x36 occlusion patch at (116, 122).
    const width = 280, height = 280;
    const baseData = new Uint8Array(width * height * 4).fill(255);
    for (let y = 40; y < 240; y++) {
      for (let x = 70; x < 210; x++) {
        baseData.set([55, 85, 120, 255], (y * width + x) * 4);
      }
    }
    const cleanPng = encodeRgba8Png({ width, height, data: baseData });
    const occludedData = baseData.slice();
    for (let y = 122; y < 158; y++) {
      for (let x = 116; x < 164; x++) {
        const stripe = ((x + y) % 6) < 3 ? 220 : 40;
        occludedData.set([stripe, 25, 35, 255], (y * width + x) * 4);
      }
    }
    const occludedPng = encodeRgba8Png({ width, height, data: occludedData });

    await writeFile(join(assets, 'clean-card.png'), cleanPng);
    await writeFile(join(assets, 'badge-22.png'), occludedPng);
    await writeFile(join(assets, 'sku-017.png'), cleanPng);
    await writeFile(join(assets, '0131-fake-handle.png'), cleanPng);
    await writeFile(join(assets, '0473-duplicate-2p.png'), cleanPng);

    await writeFile(listingsFile, JSON.stringify({
      listings: [
        {
          id: 'SKU-CLEAN',
          sku: 'MB-CLEAN-01',
          title: 'Clean Mailbox',
          pageUrl: 'https://example.invalid/products/clean',
          images: [{ path: 'clean-card.png', feasibility: { feasibilityClass: 'plausible-surface' } }],
        },
        {
          id: 'SKU-BADGE-22',
          sku: '=MB-22-KEYPAD',
          title: 'Mailbox with Opaque Sticker',
          pageUrl: 'https://example.invalid/products/badge-22',
          images: [{
            path: 'badge-22.png',
            feasibility: {
              feasibilityClass: 'needs-clean-source',
              reasonCode: 'opaque-occlusion-unique-keypad',
              occlusionBox: { x: 116, y: 122, width: 48, height: 36 },
            },
          }],
        },
        {
          id: 'SKU-017',
          sku: 'MB-017',
          title: 'Mismatched Listing Product',
          pageUrl: 'https://example.invalid/products/sku-017',
          images: [{
            path: 'sku-017.png',
            feasibility: { feasibilityClass: 'needs-clean-source', reasonCode: 'title-photo-mismatch' },
          }],
        },
        {
          id: 'SKU-0131',
          sku: 'MB-0131',
          title: 'Mailbox 0131',
          pageUrl: 'https://example.invalid/products/0131',
          images: [{
            path: '0131-fake-handle.png',
            feasibility: { feasibilityClass: 'evidence-recoverable' },
            hardwareAudit: { admitted: false, inventedHardwareCount: 1, reason: '0131-invented-horizontal-handle' },
          }],
        },
        {
          id: 'SKU-0473',
          sku: 'MB-0473',
          title: 'Mailbox 0473',
          pageUrl: 'https://example.invalid/products/0473',
          images: [{
            path: '0473-duplicate-2p.png',
            feasibility: { feasibilityClass: 'evidence-recoverable' },
            hardwareAudit: { admitted: false, duplicatedHardwareCount: 1, reason: '0473-duplicate-2P-plate' },
          }],
        },
      ],
    }));

    await writeFile(specFile, JSON.stringify({
      version: 1,
      background: '#ffffff',
      format: 'png',
      quality: 95,
      shadow: 'none',
      filename: '{sku}-{size}.{ext}',
      sizes: [{ name: 'card', width: 280, height: 280 }],
      framing: { rule: 'centre', margin: 0.14 },
      mark: null,
      blockingQc: ['segmentation', 'drift'],
      stages: { separation: 'editor', tone: 'none' },
    }));

    const manifest = (await runCatalogue(parseArgs([
      '--assets', assets, '--listings', listingsFile, '--spec', specFile, '--out', out,
      '--local-only', '--on-error', 'report-and-continue',
    ]), () => {}))!;

    const byListing = new Map(manifest.rows.map(row => [row.listingId, row]));
    const cleanRow = byListing.get('SKU-CLEAN')!;
    const badge22Row = byListing.get('SKU-BADGE-22')!;
    const sku017Row = byListing.get('SKU-017')!;
    const hw0131Row = byListing.get('SKU-0131')!;
    const hw0473Row = byListing.get('SKU-0473')!;

    expect(cleanRow).toMatchObject({
      status: 'prepared',
      approvedForRelease: true,
      tierVerdicts: { marketplaceCard: 'pass' },
      feasibilityStatus: 'auto-ready',
    });
    for (const classH of [badge22Row, sku017Row]) {
      expect(classH).toMatchObject({
        status: 'held',
        approvedForRelease: false,
        tierVerdicts: { marketplaceCard: 'held', strictNative: 'held' },
        feasibilityStatus: 'needs-clean-source',
      });
    }
    for (const hw of [hw0131Row, hw0473Row]) {
      expect(hw).toMatchObject({
        status: 'held',
        approvedForRelease: false,
        tierVerdicts: { marketplaceCard: 'held', strictNative: 'held' },
        feasibilityStatus: 'review-touchup',
      });
    }

    const triage = JSON.parse(await readFile(join(out, 'triage.json'), 'utf8'));
    const html = await readFile(join(out, 'triage.html'), 'utf8');
    const csv = await readFile(join(out, 'clean-source-requests.csv'), 'utf8');

    expect(triage.counts).toEqual({
      failed: 0,
      'needs-clean-source': 2,
      review: 2,
      abstained: 0,
      completed: 1,
    });
    expect(triage.cleanSourceCsv).toBe('./clean-source-requests.csv');
    expect(triage.cleanSourceRequests).toHaveLength(2);
    expect(html).toContain('id="needs-clean-source"');
    expect(html).toContain('Request clean original (needs-clean-source)');
    expect(html).toContain('href="./clean-source-requests.csv" download="clean-source-requests.csv"');
    expect(html).toContain('id="copy-clean-source-csv"');
    expect(html).toContain('1:1 occlusion crop');
    expect(html).toContain('MB-22-KEYPAD');
    expect(html).toContain('https://example.invalid/products/badge-22');
    // Listing URLs must stay escaped text, never clickable external links.
    expect(html).not.toMatch(/(?:src|href)="(?:https?:)?\/\//u);

    // Verify 1:1 occlusion crop PNG preserves exact native pixels for badge-22's (116, 122, 48, 36) box.
    const pngCrops = thumbnails(html, 'png');
    const badgeCrop = pngCrops.find(img => img.width === 48 && img.height === 36);
    expect(badgeCrop).toBeDefined();
    for (let y = 0; y < 36; y++) {
      const srcOffset = ((122 + y) * width + 116) * 4;
      const dstOffset = y * 48 * 4;
      expect(badgeCrop!.rgba.subarray(dstOffset, dstOffset + 48 * 4))
        .toEqual(occludedData.subarray(srcOffset, srcOffset + 48 * 4));
    }

    // Verify formula-injection protection on exported vendor re-shoot CSV.
    expect(csv).toContain('"\'=MB-22-KEYPAD"');
    expect(csv).toContain('"https://example.invalid/products/badge-22"');
    expect(csv).toContain('"116,122,48,36"');
    expect(csv).toContain('"MB-017"');
    expect(csv).not.toContain('MB-0131');
    expect(csv).not.toContain('MB-0473');
    expect(csv).not.toContain('MB-CLEAN-01');

    // Verify standalone CSV formatter escapes leading +, -, @, =.
    const formulaCsv = formatCleanSourceRequestsCsv([{
      photo: '@evil.jpg', listingId: '+id', sku: '-sku', url: '=https://example.invalid',
      status: 'needs-clean-source', stage: 'feasibility', action: 'Request clean original',
      reasons: ['needs-clean-source'], severity: [1],
    }]);
    expect(formulaCsv).toContain('"\'+id","\' -sku'.replace(' ', ''));
    expect(formulaCsv).toContain('"\'@evil.jpg"');
    expect(formulaCsv).toContain('"\'=https://example.invalid"');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 90_000);

it('renders before thumbnails for WebP, DNG, and profiled CMYK sources and closes any fallback browser decoder once', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/batch-triage-decode-parity-'));
  const webpBytes = await readFile(resolve('native/colour-wasm/testdata/webp-lossy.webp'));
  const dngBytes = writeSyntheticDng({
    patches: [[200, 60, 40], [60, 160, 80], [50, 80, 190], [128, 128, 128]],
    columns: 2,
    patchSize: 16,
  }).bytes;
  const cmykBytes = Buffer.from([
    '/9j/7gAOQWRvYmUAZAAAAAAA/+EAIkV4aWYAAE1NACoAAAAIAAEBEgADAAAAAQAGAAAAAAAA/+IBUElDQ19QUk9GSUxFAAEBAAAB',
    'QAAAAAACEAAAcHJ0ckNNWUtMYWIgB+oAAQABAAAAAAAAYWNzcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbWAAEAAAAA',
    '0y0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQTJCMAAAAJAAAACwbWZ0MgAAAAAE',
    'AwIAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAIAAgAA//8AAP//AAD//wAA////AIAAgADMOIAAgAD/AIAA',
    'cGDMOIAAcGD/AGx4gADMOGx4gAD/AGx4cGDMOGx4cGChQKE0nUxueKE0nUyhQKE0jaxueKE0jayhQI2snUxueI2snUyhQI2sjaxu',
    'eI2sjawAAP//AAD//wAA////2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB',
    'AQEBAQEBAQEBAQH/wAAUCAAIABAEQxEATREAWREASxEA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgED',
    'AwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdI',
    'SUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW',
    '19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADgRDAE0AWQBLAAA/AP7+K/v4r+/iv7+K/wAAeiiiv//Z',
  ].join(''), 'base64');
  try {
    const webpPath = join(root, 'shot.webp');
    const dngPath = join(root, 'raw.dng');
    const cmykPath = join(root, 'print.jpg');
    await writeFile(webpPath, webpBytes);
    await writeFile(dngPath, dngBytes);
    await writeFile(cmykPath, cmykBytes);

    await writeBatchTriage(root, 'Decode parity', [
      { photo: 'shot.webp', before: webpPath, status: 'review', stage: 'qc', action: 'Checked', reasons: ['Hold'], severity: [3] },
      { photo: 'raw.dng', before: dngPath, status: 'review', stage: 'qc', action: 'Checked', reasons: ['Hold'], severity: [2] },
      { photo: 'print.jpg', before: cmykPath, status: 'review', stage: 'qc', action: 'Checked', reasons: ['Hold'], severity: [1] },
    ]);

    const html = await readFile(join(root, 'triage.html'), 'utf8');
    expect(html).not.toContain('Preview unavailable');
    expect(thumbnails(html)).toHaveLength(3);

    // Verify lazy browser decoder reuse and cleanup in finally when colour.wasm is bypassed.
    const close = vi.fn(async () => {});
    const decodeToSrgb = vi.fn(async (): Promise<decodeModule.DecodeResult> => ({
      ok: true,
      source: { format: 'webp', width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4).fill(180), orientation: 1, alphaInput: false },
    }));
    const startSpy = vi.spyOn(decodeModule, 'startBrowserColorDecoder').mockResolvedValue({ decodeToSrgb, close });
    const previous = process.env.GIMPSHOP_COLOUR_DECODER;
    process.env.GIMPSHOP_COLOUR_DECODER = 'legacy';
    try {
      const legacyRoot = join(root, 'legacy');
      await mkdir(legacyRoot);
      const a = join(legacyRoot, 'a.webp');
      const b = join(legacyRoot, 'b.webp');
      await writeFile(a, Buffer.concat([webpBytes, Buffer.from([0])]));
      await writeFile(b, Buffer.concat([webpBytes, Buffer.from([1])]));
      await writeBatchTriage(legacyRoot, 'Legacy fallback', [
        { photo: 'a.webp', before: a, status: 'review', stage: 'qc', action: 'Checked', reasons: ['Hold'], severity: [2] },
        { photo: 'b.webp', before: b, status: 'review', stage: 'qc', action: 'Checked', reasons: ['Hold'], severity: [1] },
      ]);
      expect(startSpy).toHaveBeenCalledTimes(1);
      expect(decodeToSrgb).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      if (previous === undefined) delete process.env.GIMPSHOP_COLOUR_DECODER;
      else process.env.GIMPSHOP_COLOUR_DECODER = previous;
      startSpy.mockRestore();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
