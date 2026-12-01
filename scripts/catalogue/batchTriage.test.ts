import { mkdir, mkdtemp, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../marketplaceBatch/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import type { Report as MarkReport } from '../studioAssets/produce';
import { parseArgs } from './args';
import { writeBatchTriage, type TriagePhoto } from './batchTriage';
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
    expect(triage.counts).toEqual({ failed: 0, review: 1, abstained: 0, completed: 0 });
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
      '98196c060900ecdb837bba3c0f9dc179540c38c614c44a35c6c0c86ea264fa4a',
      '5936092296b2bbbc1fe0415bedf878d38c6f07f83ecfac393d77b12003de7e12',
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
    expect(report.counts).toEqual({ failed: 1, review: 2, abstained: 0, completed: 1 });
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
