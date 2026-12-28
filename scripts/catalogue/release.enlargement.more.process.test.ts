import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { learnBrandMarks } from '@/lib/automation/generalImage/methodBrandMarks';
import * as pixels from '@/lib/automation/generalImage/methodLocalPixels';
import { loadLegacyLocalMethodCatalog } from '@/lib/automation/generalImage/methodLocalCatalog';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { createMethodFile } from './methodCreate';
import { executeMethodWork } from './methodWorker';
import { releaseReviewRows } from './catalogueReleaseReview';
import { releaseSummaryText, runCatalogueRelease } from './release';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

function bandedPhoto(edge: number, h: number, opts: { withMark?: boolean; markVariant?: number } = {}) {
  const w = Math.round(h * 0.8), data = new Uint8Array(edge * edge * 4).fill(255);
  const x0 = Math.round((edge - w) / 2) + (opts.markVariant ?? 0) * 10, y0 = Math.round((edge - h) / 2);
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    data.set((y - y0) % 90 < 6 ? [56, 72, 88, 255] : [70, 90, 110, 255], (y * edge + x) * 4);
  }
  if (opts.withMark) {
    for (let y = edge - 44; y < edge - 12; y++) for (let x = edge - 112; x < edge - 16; x++) {
      const text = y >= edge - 34 && y < edge - 22 && x >= edge - 96 && x < edge - 32 && (x - (edge - 112)) % 12 < 8;
      data.set(text ? [255, 255, 255, 255] : [20, 88, 156, 255], (y * edge + x) * 4);
    }
  }
  return { width: edge, height: edge, rgba: data, png: encodeRgba8Png({ width: edge, height: edge, data }) };
}

describe('a product past the enlargement limit, in the less common releases', () => {
  it('keeps the logo when removing it fails only once the product fits the limit', async () => {
    const photos = [0, 1, 2].map(v => bandedPhoto(1000, 560, { withMark: true, markVariant: v }));
    const markSet = learnBrandMarks(photos.map(({ width, height, rgba }) => ({ width, height, rgba })));
    expect(markSet.templates).toHaveLength(1);
    const { definition: method } = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS,
      name: 'Catalogue fallback',
      request: '',
      size: { width: 1000, height: 1000 },
      margin: 0.075,
      maxEnlargement: 1.5,
      logos: { policy: 'remove' },
    });
    const render = pixels.renderLocalBackground;
    let calls = 0, limitCalls = 1;
    vi.spyOn(pixels, 'renderLocalBackground').mockImplementation(async options => {
      const output = await render(options);
      if (++calls <= limitCalls) {
        for (let y = output.height - 44; y < output.height - 12; y++) {
          for (let x = output.width - 112; x < output.width - 16; x++) {
            output.rgba.set([232, 232, 232, 255], (y * output.width + x) * 4);
          }
        }
      }
      return output;
    });
    const control = await executeMethodWork({
      method,
      parameters: { margin: 0.075 },
      bytes: bandedPhoto(1000, 700, { withMark: true }).png,
      markSet,
      allowSmaller: true,
      catalogueRelease: true,
    });
    expect(control.receipt.failures).toEqual([]);
    expect(control.status).toBe('checks-passed');
    expect(control.receipt).toMatchObject({ catalogueLogo: { status: 'kept-unsafe', refusal: 'logo-residual' } });
    calls = 0; limitCalls = 2;
    const result = await executeMethodWork({
      method,
      parameters: { margin: 0.075 },
      bytes: photos[0]!.png,
      markSet,
      allowSmaller: true,
      catalogueRelease: true,
    });
    expect(result.receipt.failures).not.toEqual(['source-enlargement-required']);
    expect(result.status).toBe('checks-passed');
    expect(result.receipt).toMatchObject({ catalogueLogo: { status: 'kept-unsafe', refusal: 'logo-residual' } });
  }, 120_000);

  it('releases the full-size picture for review with --no-smaller and a keep-size Look', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/enlargement-more-nosmaller-'));
    roots.push(root);
    const input = join(root, 'in'), look = join(root, 'keep.look.json');
    await mkdir(input);
    await writeFile(join(input, 'a.png'), bandedPhoto(1000, 560).png);
    await createMethodFile({ file: look, name: 'KeepSize', size: '1000x1000', margin: '0.075', removeLogo: true, whenTooSmall: 'keep-size', keepSizeMinFill: '0.5' } as never);
    const report = await runCatalogueRelease({ input, out: join(root, 'out'), look, noSmaller: true, concurrency: 1, jobs: 1 });
    const row = report.rows[0]!;
    expect(row.status).toBe('released');
    expect(row.overEnlarged ?? row.smaller).toBeDefined();
    expect(report.releasedForReview).toBe(1);
  }, 180_000);

  it('asks for a review when the frame is cut to the size of the product', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/enlargement-more-1x-cut-'));
    roots.push(root);
    const input = join(root, 'in'), look = join(root, 'one.look.json');
    await mkdir(input);
    await writeFile(join(input, 'a.png'), bandedPhoto(1600, 820).png);
    await createMethodFile({ file: look, name: 'OneX', size: '1600x1600', margin: '0.075', maxEnlargement: '1', removeLogo: true } as never);
    const report = await runCatalogueRelease({ input, out: join(root, 'out'), look, concurrency: 1, jobs: 1 });
    const row = report.rows[0]!;
    expect(row.status).toBe('released');
    expect(row.smaller).toMatchObject({ width: 1000, height: 1000, review: true });
    expect(report.releasedForReview).toBe(1);
  }, 180_000);

  it('does not blame the Look when an older version, with older check digests, started the --out', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/enlargement-more-older-out-'));
    roots.push(root);
    const input = join(root, 'in'), out = join(root, 'out');
    await mkdir(input);
    await writeFile(join(input, 'a.png'), bandedPhoto(1000, 850).png);
    const stop = async (): Promise<never> => { throw new Error('stopped'); };
    await runCatalogueRelease({ input, out, concurrency: 1, jobs: 1 }, { prepare: stop, method: stop });
    const file = join(out, 'release-run.json');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    delete saved.spec.maxEnlargement;
    const legacy = await loadLegacyLocalMethodCatalog();
    saved.method.artifact.helpers = saved.method.artifact.helpers.map((h: { op: string }) => {
      const prev = legacy.helpers.find(entry => entry.op === h.op);
      return prev ? { ...h, digest: prev.digest } : h;
    });
    saved.method.artifact.checks = saved.method.artifact.checks.map((c: { metric: string }) => {
      const prev = legacy.checks.find(entry => entry.metric === c.metric);
      return prev ? { ...c, digest: prev.digest } : c;
    });
    await writeFile(file, JSON.stringify(saved));
    const error = await runCatalogueRelease({ input, out, concurrency: 1, jobs: 1 }, { prepare: stop, method: stop })
      .then(() => '', (e: Error) => e.message);
    expect(error).toContain('started by an older version');
    expect(error).not.toContain('Look or settings changed');
  }, 60_000);

  /** Releases one drawn photo and also reads its review sheet, so the report, its count and the sheet are held to agree. */
  async function releaseAndReview(png: Uint8Array, options: { baseline?: number; noSmaller?: true }, look?: object) {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/enlargement-more-marks-'));
    roots.push(root);
    const input = join(root, 'in'), out = join(root, 'out'), file = join(root, 'x.look.json');
    await mkdir(input);
    await writeFile(join(input, 'a.png'), png);
    if (look) await createMethodFile({ file, name: 'x', size: '1000x1000', margin: '0.075', removeLogo: true, ...look } as never);
    const report = await runCatalogueRelease({ input, out, concurrency: 1, jobs: 1, ...(look ? { look: file } : {}), ...options });
    const sheet = (await releaseReviewRows(out)).rows[0]!;
    return { row: report.rows[0]!, forReview: report.releasedForReview, summary: releaseSummaryText(report, 'r'), sheet };
  }
  /** The same product with a detached patch, which makes Prepare hold the photo for more than its size. */
  function patched(h: number) {
    const { rgba } = bandedPhoto(1000, h);
    for (let y = 50; y < 120; y++) for (let x = 50; x < 120; x++) rgba.set([170, 40, 40, 255], (y * 1000 + x) * 4);
    return encodeRgba8Png({ width: 1000, height: 1000, data: rgba });
  }

  it('marks a --baseline product enlarged 4.25x', async () => {
    const { row, forReview, summary, sheet } = await releaseAndReview(bandedPhoto(1000, 200).png, { baseline: 0.9 });
    expect(row).toMatchObject({ status: 'released', route: 'prepare', overEnlarged: { review: true } });
    expect(forReview).toBe(1);
    expect(summary).toContain('1 of them to review for size');
    expect(sheet).toMatchObject({ status: 'review', reasons: [row.overEnlarged!.note] });
  }, 180_000);

  it.each([
    ['--baseline', { baseline: 0.9 }, undefined], ['--baseline and a keep-size Look', { baseline: 0.9 }, { whenTooSmall: 'keep-size', keepSizeMinFill: '0.5' }],
    ['--no-smaller and a keep-size Look', { noSmaller: true as const }, { whenTooSmall: 'keep-size', keepSizeMinFill: '0.5' }],
  ])('marks a product Method leaves at native size after another hold, with %s', async (_name, options, look) => {
    const { row, forReview, sheet } = await releaseAndReview(patched(560), options, look);
    expect(row).toMatchObject({ status: 'released', route: 'method', smaller: { review: true, fill: expect.closeTo(0.56, 1) } });
    expect(forReview).toBe(1);
    // The loose patch on the white ground is also named: it may be what is left of a logo.
    expect(sheet).toMatchObject({ status: 'review', reasons: ['something like a logo was in the photo: check that none of it is left', row.smaller!.note] });
  }, 180_000);

  it('gives the older version as the reason when a --baseline release with older check digests is resumed', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/enlargement-more-older-baseline-'));
    roots.push(root);
    const input = join(root, 'in'), out = join(root, 'out');
    await mkdir(input);
    await writeFile(join(input, 'a.png'), bandedPhoto(1000, 850).png);
    const stop = async (): Promise<never> => { throw new Error('stopped'); };
    const options = { input, out, baseline: 0.9, concurrency: 1, jobs: 1 }, ports = { prepare: stop, method: stop };
    await runCatalogueRelease(options, ports);
    const file = join(out, 'release-run.json'), saved = JSON.parse(await readFile(file, 'utf8'));
    for (const entry of [...saved.method.artifact.helpers, ...saved.method.artifact.checks]) entry.digest = 'a'.repeat(64);
    await writeFile(file, JSON.stringify(saved));
    await expect(runCatalogueRelease(options, ports)).rejects.toThrow(/^This --out was started by an older version .*settings have not changed/u);
    await expect(runCatalogueRelease({ ...options, baseline: 0.8 }, ports)).rejects.toThrow('(it was started by an older version of this tool; --baseline changed)');
    saved.method.artifact.targetProfile.background = '#eeeeee';
    await writeFile(file, JSON.stringify(saved));
    await expect(runCatalogueRelease(options, ports)).rejects.toThrow('Look or settings changed');
  }, 60_000);
});
