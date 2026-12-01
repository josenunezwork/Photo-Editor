import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../marketplaceBatch/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import type { Report as MarkReport } from '../studioAssets/produce';
import { parseArgs } from './args';
import { writeBatchTriage, type TriagePhoto } from './batchTriage';
import { hash } from './identity';
import { runCatalogue } from './run';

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
    expect(hash(await readFile(exported))).toBe(output.sha256);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 45_000);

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
