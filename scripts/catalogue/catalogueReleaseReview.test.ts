import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { Options } from './args';
import { writeBatchTriage } from './batchTriage';
import { releaseReviewRows, writeReleaseReview } from './catalogueReleaseReview';
import { main } from './catalogueReleaseReviewCli';
import type { MethodRunRow } from './methodRun';
import { runCatalogueRelease } from './release';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

type Rgb = readonly [number, number, number];
/** A flat backdrop with one product rectangle (restated from auditSet.test.ts, not imported). */
function photo(size: number, bg: Rgb, fg: Rgb) {
  const data = new Uint8Array(size * size * 4);
  const lo = Math.round(size * 0.3), hi = size - lo;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = x >= lo && x < hi && y >= lo && y < hi ? fg : bg;
    const p = (y * size + x) * 4;
    data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255;
  }
  return encodeRgba8Png({ width: size, height: size, data });
}
const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const WHITE: Rgb = [255, 255, 255];

async function fixture(files: Record<string, Uint8Array>) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-review-test-')); roots.push(root);
  const input = join(root, 'input');
  for (const [name, bytes] of Object.entries(files)) {
    await mkdir(join(input, name, '..'), { recursive: true });
    await writeFile(join(input, name), bytes);
  }
  return { input, out: join(root, 'out'), jobs: 1, concurrency: 1 };
}

async function put(folder: string, name: string, bytes: Uint8Array | string) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, name), bytes);
  return { path: name, sha256: sha(bytes) };
}

/** Prepare stand-in: releases the sources named in `release`, holds the rest with `holds[source]`, writing real outputs. */
const prepareStub = (release: readonly string[], holds: Record<string, string[]> = {}) => async (options: Options) => {
  const { listings } = JSON.parse(await readFile(options.listings, 'utf8')) as { listings: { id: string; images: { path: string }[] }[] };
  const rows = [];
  for (const listing of listings) {
    const source = listing.images[0]!.path;
    const approved = release.includes(source);
    const outputs = approved ? [await put(options.out, `${listing.id}-1.png`, photo(48, WHITE, [20, 90, 160]))] : [];
    rows.push({ sourceImage: source, listingId: listing.id, imageId: source, status: approved ? 'prepared' as const : 'held' as const,
      complete: true, approvedForRelease: approved, sourceSha256: sha(await readFile(join(options.assets, source))), outputs,
      exceptions: (holds[source] ?? []).map(reason => ({ reason, blocking: true })) });
  }
  return rows;
};

/** Method stand-in: writes `<base>-result.png` and `<base>-result.gimpshop` for `written`, holds the rest with `failures`. */
const methodStub = (written: readonly string[], failures: Record<string, string[]> = {}) =>
  async ({ sources, out, input }: { sources?: readonly string[]; out: string; input: string }): Promise<MethodRunRow[]> => {
    const rows: MethodRunRow[] = [];
    for (const source of sources ?? []) {
      const base = source.replace(/\.[^.]+$/u, '');
      const outputs = written.includes(source) ? [
        { ...await put(out, base + '-result.png', photo(48, WHITE, [160, 40, 40])), verified: true as const },
        { ...await put(out, base + '-result.gimpshop', 'gimpshop document ' + base), verified: true as const },
      ] : [];
      rows.push({ source, status: outputs.length ? 'written' : 'needs-check', failures: failures[source] ?? [],
        sourceSha256: sha(await readFile(join(input, source))), originalUnchanged: true, outputs });
    }
    return rows;
  };

async function threePhotoRelease() {
  const options = await fixture({ 'a.png': photo(64, [230, 230, 230], [10, 60, 120]), 'b.png': photo(64, [240, 240, 240], [140, 30, 30]),
    'c.png': photo(64, [200, 210, 220], [30, 120, 40]) });
  const report = await runCatalogueRelease(options, { prepare: prepareStub(['a.png'], { 'b.png': ['components'], 'c.png': ['segmentation'] }),
    method: methodStub(['b.png'], { 'c.png': ['not-separated'] }) });
  return { ...options, report };
}

type ReviewJson = { rows: { photo: string; status: string; action: string; reasons: string[]; after?: string;
  variants?: { path?: string; artifactStatus?: string; size: string }[] }[]; counts: Record<string, number> };
const reviewJson = async (out: string) => JSON.parse(await readFile(join(out, 'review.json'), 'utf8')) as ReviewJson;
const row = (json: ReviewJson, name: string) => json.rows.find(entry => entry.photo === name)!;

describe('catalogue release review sheet', () => {
  it('writes one sheet over a finished release: routes, outputs and held reasons, release itself unchanged', async () => {
    const { out, report } = await threePhotoRelease();
    expect(report).toMatchObject({ count: 3, released: 2, held: 1 });
    expect(report.rows.find(entry => entry.source === 'c.png')?.reasons).toEqual(['segmentation', 'not-separated']);
    // The release alone writes no page at its root.
    expect((await readdir(out)).filter(name => name.endsWith('.html'))).toEqual([]);

    const written = await writeReleaseReview(out);
    expect(written.map(sheet => sheet.rows)).toEqual([3]);
    const html = await readFile(join(out, 'review.html'), 'utf8');
    expect(html).toContain('Completed <strong>2</strong>');
    expect(html).toContain('Needs review <strong>1</strong>');
    expect(html).toContain('href="./prepared/product-1-1.png"');
    expect(html).toContain('href="./method/b-result.png"');
    expect(html).toContain('<a href="./review.json">Download JSON</a>');
    expect(html).toContain('<li>segmentation</li>');
    expect(html).toContain('<li>not-separated</li>');
    const json = await reviewJson(out);
    expect(json.rows).toHaveLength(report.rows.length);
    expect(json.counts).toMatchObject({ completed: 2, review: 1, failed: 0 });
    expect(row(json, 'a.png')).toMatchObject({ status: 'completed', action: 'Released by Prepare' });
    expect(row(json, 'c.png')).toMatchObject({ status: 'review', action: 'Held', reasons: ['segmentation', 'not-separated'] });
    const b = row(json, 'b.png');
    expect(b).toMatchObject({ status: 'completed', action: 'Released by Method', after: './method/b-result.png', reasons: [] });
    expect(b.variants).toEqual([expect.objectContaining({ path: './method/b-result.png', artifactStatus: 'verified', size: 'square' })]);
    expect((await readdir(out)).filter(name => name.startsWith('triage'))).toEqual([]);
    expect((await readdir(join(out, '.batch-thumbnails'))).length).toBeGreaterThan(0);
  });

  it('says a released product shows smaller, and asks for a look only when it is clearly smaller than the Look', async () => {
    const options = await fixture({ 'near.png': photo(64, WHITE, [10, 60, 120]), 'small.png': photo(64, WHITE, [140, 30, 30]) });
    const fills: Record<string, number> = { 'near.png': 0.836, 'small.png': 0.642 };
    const method = methodStub(['near.png', 'small.png']);
    await runCatalogueRelease(options, { prepare: prepareStub([], { 'near.png': ['enlargement(needs=1.52x,limit=1.50x)'], 'small.png': ['enlargement(needs=1.98x,limit=1.50x)'] }),
      method: async run => (await method(run)).map(entry => ({ ...entry, fallback: 'limited-enlargement' as const,
        outputWidth: 2000, outputHeight: 2000, outputFill: fills[entry.source] })) });
    await writeReleaseReview(options.out);
    const json = await reviewJson(options.out);
    expect(row(json, 'near.png')).toMatchObject({ status: 'completed', reasons: [expect.stringContaining('product spans 84%')] });
    expect(row(json, 'small.png')).toMatchObject({ status: 'review', action: 'Released by Method', reasons: [expect.stringContaining('product spans 64%')] });
  });

  it('shows a changed image output as a mismatch and a changed .gimpshop as output-changed', async () => {
    const { out } = await threePhotoRelease();
    await writeFile(join(out, 'method', 'b-result.png'), photo(48, WHITE, [0, 0, 0]));
    await writeReleaseReview(out);
    let b = row(await reviewJson(out), 'b.png');
    expect(b.variants?.[0]).toMatchObject({ artifactStatus: 'digest-mismatch' });
    expect(b.after).toBeUndefined();
    expect(await readFile(join(out, 'review.html'), 'utf8')).toContain('SHA-256 mismatch');
    expect(b.reasons).toEqual([]);

    const fresh = await threePhotoRelease();
    await writeFile(join(fresh.out, 'method', 'b-result.gimpshop'), 'edited');
    await writeReleaseReview(fresh.out);
    b = row(await reviewJson(fresh.out), 'b.png');
    expect(b.variants?.[0]).toMatchObject({ artifactStatus: 'verified' });
    expect(b.reasons).toEqual(['output-changed: method/b-result.gimpshop']);
    expect(await readFile(join(fresh.out, 'review.html'), 'utf8')).toContain('<li>output-changed: method/b-result.gimpshop</li>');
  });

  it('writes one sheet per folder of a recursive release and none at a root with no originals', async () => {
    const options = await fixture({ 'x/a.png': photo(64, WHITE, [10, 60, 120]), 'y/b.png': photo(64, WHITE, [140, 30, 30]) });
    await runCatalogueRelease({ ...options, recursive: true }, { prepare: prepareStub(['a.png', 'b.png']), method: methodStub([]) });
    const written = await writeReleaseReview(options.out);
    expect(written.map(sheet => sheet.html)).toEqual([join(options.out, 'x', 'review.html'), join(options.out, 'y', 'review.html')].map(path => resolve(path)));
    expect((await readdir(options.out)).filter(name => name.startsWith('review') || name === '.batch-thumbnails')).toEqual([]);
    expect((await reviewJson(join(options.out, 'x'))).rows.map(entry => entry.photo)).toEqual(['a.png']);
  });

  it('writes the same page under the default triage name when no fileStem is given', async () => {
    const { out } = await threePhotoRelease();
    const { rows } = await releaseReviewRows(out);
    const accounting = { providerRequests: 0, providerSpend: 0, omitHostPeakRss: true };
    await writeBatchTriage(out, 'Catalogue Release', rows, accounting);
    expect((await readdir(out)).filter(name => /^(triage|review)\./u.test(name)).sort()).toEqual(['triage.html', 'triage.json']);
    await writeBatchTriage(out, 'Catalogue Release', rows, { ...accounting, fileStem: 'review' });
    const triage = await readFile(join(out, 'triage.html'), 'utf8');
    const review = await readFile(join(out, 'review.html'), 'utf8');
    expect(review).not.toEqual(triage);
    expect(review).toEqual(triage.replace('<a href="./triage.json">', '<a href="./review.json">'));
    const triageJson = await readFile(join(out, 'triage.json'), 'utf8');
    expect(await readFile(join(out, 'review.json'), 'utf8')).toEqual(triageJson);
    expect(triageJson).not.toContain('fileStem');
    await expect(writeBatchTriage(out, 'x', rows, { ...accounting, fileStem: '../escape' })).rejects.toThrow('Invalid triage file name');
  });

  it('refuses a folder that is not a release and prints usage on --help and -h', async () => {
    const { out } = await threePhotoRelease();
    await writeFile(join(out, 'report.json'), JSON.stringify({ schema: 'catalogue-release-tree-v1', rows: [] }));
    await expect(writeReleaseReview(out)).rejects.toThrow('Not a catalogue release report');
    const outLines: string[] = [];
    const errLines: string[] = [];
    const log = console.log, error = console.error;
    console.log = (line: string) => { outLines.push(line); };
    console.error = (line: string) => { errLines.push(line); };
    try {
      expect(await main(['--help'])).toBe(0);
      expect(await main(['-h'])).toBe(0);
      expect(errLines).toEqual([]);
      expect(outLines).toHaveLength(2);
      expect(outLines[0]).toContain('npm run catalogue:review -- --release DIR');
      expect(outLines[1]).toContain('npm run catalogue:review -- --release DIR');

      outLines.length = 0;
      // Usage errors keep their long-standing exit 64; scripts may branch on it.
      expect(await main([])).toBe(64);
      expect(await main(['--release', join(out, 'heldout')])).toBe(64);
      expect(await main(['--release', out])).toBe(1);
      expect(outLines).toEqual([]);
      expect(errLines).toHaveLength(3);
    } finally { console.log = log; console.error = error; }
  });
});
