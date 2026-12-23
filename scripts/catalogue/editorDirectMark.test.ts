import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { SRGB_PROFILE } from '@/lib/image/documentColorSettings';
import { checkMarketplaceImage, MARKETPLACE_PROFILES } from '@/lib/marketplace';
import * as qualification from '@/lib/marketplace/qualification';
import type { Rect } from '@/lib/marketplace/types';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { decodeSource } from '../graphicsPack/decode';
import { encodeOutput, redecode } from '../marketplaceBatch/exportImage';
import { crop } from '../studioAssets/images';
import { parseArgs } from './args';
import { batchInput } from './batchJournal';
import type { CatalogueEditorSession, RenderedSizePayload } from './editorSession';
import { encodedLogoSpill } from './fixtures/encodedLogoSpill';
import { hash } from './identity';
import { runPresentationFrame } from './presentationFrameProgram';
import { renderFramedPresentationMark } from './presentationMarkProgram';
import { runCatalogue } from './run';

const editor = vi.hoisted(() => ({ renderCandidate: vi.fn<CatalogueEditorSession['renderCandidate']>() }));
vi.mock('./editorSession', () => ({
  verifyHeadlessEditorAvailable: async () => undefined,
  startSupervisedCatalogueEditorSession: async () => ({ startupMs: 0, renderCandidate: editor.renderCandidate, close: async () => undefined }),
}));
vi.mock('@/lib/export/pngWriter', { spy: true });
vi.mock('../graphicsPack/decode', { spy: true });
vi.mock('../marketplaceBatch/exportImage', { spy: true });
vi.mock('./presentationMarkProgram', { spy: true });

const fixtures = resolve('scripts/catalogue/fixtures');
const sizes = [{ name: 'shop', width: 256, height: 256 }, { name: 'wide', width: 320, height: 224 }];
// Digests of the existing staged PNG handoff on these same framed inputs.
const stagedDigests = {
  png: [
    '51792203f134e1d0a7e5eb4036832543d5b4b2d09be3048cb9cc2d9ea421230e',
    '6ab9e2e685890794be46a1bad341d847806f29e06c53ab96addd03c6825c3147',
    '32aed95cb4f1f89df28056f747cfe69140883ddf20395509625952a2d0d396b2',
    'ffdf1c89977c4682143dbabab4bcf96e3b5dfbede953eb67642dd0d46dd315ba',
  ],
  jpeg: [
    'cca533f70cfad493f577bf947cf3c57c4008bf9bb6715c8e9e59eb2ef19edac4',
    '56bf4bf15e900640f66f6289d83499b2994d182afe0ba5e05b95c542ceab634b',
    '5a8ab9836a92c53bac5486ce1680a3734490d0157ce87bc25f145a6f435c34ec',
    'f83b8554873c69cbafa3158b976a5110539f178223605894e02554d408be6d48',
  ],
};
const temporary: string[] = [];

afterEach(async () => {
  vi.clearAllMocks();
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

async function fixture(format: 'png' | 'jpeg', overrides: Record<string, unknown> = {}) {
  await mkdir('.tmp', { recursive: true });
  const root = await mkdtemp(resolve('.tmp/catalogue-editor-direct-'));
  temporary.push(root);
  const assets = join(root, 'assets'), listings = join(root, 'listings.json'), spec = join(root, 'spec.json');
  const out = join(root, 'out'), logo = join(root, 'shop-mark.png');
  await mkdir(assets);
  // Reuse two checked-in development inputs across the replayed editor boundary.
  const sources = ['SKU-005__01.png', 'SKU-005__02.png'];
  for (const name of sources) await copyFile(await batchInput(join(fixtures, 'inputs', name)), join(assets, name));
  await copyFile(await batchInput(join(fixtures, 'shop-mark.png')), logo);
  await writeFile(listings, JSON.stringify({ listings: [{ id: 'brand', title: 'Brand', images: sources.map(path => ({ path })) }] }));
  await writeFile(spec, JSON.stringify({
    ...JSON.parse(await readFile(join(fixtures, 'shop-presentation.json'), 'utf8')),
    sizes, format, stages: { separation: 'editor', tone: 'none' }, ...overrides,
  }));
  const options = parseArgs(['--listings', listings, '--assets', assets, '--spec', spec, '--out', out, '--local-only', '--on-error', 'report-and-continue']);
  return { out, logo, run: (resume = false) => runCatalogue({ ...options, resume }, () => {}) };
}

const frame: CatalogueEditorSession['renderCandidate'] = async input => {
  const source = await decodeSource(Buffer.from(input.bytes));
  const subject = new Uint8Array(source.width * source.height);
  for (let y = 80; y < 240; y++) subject.fill(255, y * source.width + 80, y * source.width + 200);
  const renderedSizes: RenderedSizePayload[] = [];
  for (const size of input.sizes) {
    const { continuation, evidence } = await runPresentationFrame({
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

it.each(['png', 'jpeg'] as const)('writes each branded %s variant once and reuses the qualified attempt', async format => {
  const { out, run } = await fixture(format);
  editor.renderCandidate.mockImplementation(frame);
  const manifest = (await run())!;
  const outputs = manifest.rows.flatMap(row => row.outputs);
  expect(outputs.map(output => output.sha256)).toEqual(stagedDigests[format]);
  expect(manifest.rows.map(row => row.status)).toEqual(['held', 'held']);
  const pngCalls = vi.mocked(encodeRgba8Png).mock.calls.filter(([{ width, height }]) =>
    sizes.some(size => size.width === width && size.height === height)).length;
  const jpegCalls = vi.mocked(encodeOutput).mock.calls.filter(([, width, height, outputFormat, quality]) =>
    outputFormat === 'jpeg' && quality === 95 && sizes.some(size => size.width === width && size.height === height)).length;
  const diskReopens = vi.mocked(redecode).mock.calls.filter(([image]) => image.encoder.name === 'disk-reopen');
  const decodes = vi.mocked(decodeSource).mock.calls.length - editor.renderCandidate.mock.calls.length;
  for (const output of outputs) {
    expect(hash(await readFile(join(out, output.path)))).toEqual(output.sha256);
    expect(output.evidence).toMatchObject({
      mark: {
        sizing: { method: 'editor-direct-frame' },
        mark: {
          status: 'delivered', placement: expect.any(Object), inspectionBox: expect.any(Object),
          visibleChangedPixels: expect.any(Number), alpha: { partialAlphaPixels: 0 },
        },
      },
      qualification: { checks: expect.arrayContaining([expect.objectContaining({ check: 'size', passed: true })]) },
    });
  }
  const resumed = (await run(true))!;
  expect(resumed.rows).toEqual(manifest.rows);
  expect(editor.renderCandidate).toHaveBeenCalledTimes(2);
  expect(renderFramedPresentationMark).toHaveBeenCalledTimes(4);
  expect(pngCalls).toBe(format === 'png' ? 4 : 0);
  expect(jpegCalls).toBe(format === 'jpeg' ? 4 : 0);
  expect(diskReopens).toHaveLength(4);
  expect(decodes).toBe(1);
  for (const row of manifest.rows) {
    const attempts = await readdir(join(out, row.evidenceDirectory!));
    expect(attempts.filter(name => name.startsWith('mark-') || name.startsWith('editor-size-'))).toEqual([]);
  }
});

it('holds the JPEG with shared product blocks and retains its exact no-logo comparison crop', async () => {
  const shared = encodedLogoSpill();
  const isolated = encodedLogoSpill(true);
  const { width, height } = shared.output;
  const { out, logo, run } = await fixture('jpeg', {
    sizes: [{ name: 'isolated', width, height }, { name: 'shared', width, height }],
    framing: { rule: 'centre', margin: 0.2 }, blockingQc: [],
    mark: { file: 'shop-mark.png', ...shared.options },
  });
  await writeFile(logo, shared.art);
  editor.renderCandidate.mockImplementation(async input => {
    const result = await frame(input);
    return { ...result, sizes: result.sizes.map(size => {
      const control = size.name === 'isolated' ? isolated : shared;
      return { ...size, rgba: control.image.data, canvasAlpha: control.canvasAlpha, shadowFootprint: new Uint8Array(width * height) };
    }) };
  });
  const manifest = (await run())!;
  expect(await readFile(join(out, 'triage.html'), 'utf8')).toContain('branded JPEG differs from the no-logo encode');
  const clean = redecode(encodeOutput(shared.image.data, width, height, 'jpeg', 95));
  for (const row of manifest.rows) {
    expect(row).toMatchObject({ status: 'held', approvedForRelease: false });
    expect(row.exceptions.filter(entry => entry.blocking)).toEqual([expect.objectContaining({
      reason: expect.stringContaining('mark-product(branded JPEG differs from the no-logo encode'),
      evidence: expect.objectContaining({ size: 'shared' }),
    })]);
    const [safe, affected] = row.outputs;
    expect(safe).toMatchObject({ size: 'isolated', evidence: { qualification: { verdict: 'pass' } } });
    expect(affected).toMatchObject({ size: 'shared', evidence: {
      mark: { mark: { assetSha256: shared.digest } },
      qualification: { verdict: 'held', checks: expect.arrayContaining([
        expect.objectContaining({ check: 'mark', passed: true, value: 0 }),
        expect.objectContaining({ check: 'mark-product', passed: false, value: expect.any(Number) }),
      ]) },
    } });
    const { encodedMarkBefore: before } = affected!.evidence as { encodedMarkBefore: { region: Rect; path: string; sha256: string } };
    expect(before.region).toEqual({ x: 0, y: 0, width: 128, height: 88 });
    const beforeBytes = await readFile(await batchInput(join(out, before.path)));
    expect(hash(beforeBytes)).toBe(before.sha256);
    const captured = await decodeSource(beforeBytes);
    expect(hash(captured.data)).toBe(hash(crop({ width, height, data: clean.rgba }, before.region).data));
    expect(hash(await readFile(await batchInput(join(out, affected!.path))))).toBe(affected!.sha256);
  }
  const resumed = (await run(true))!;
  expect(resumed.rows).toEqual(manifest.rows);
  expect(editor.renderCandidate).toHaveBeenCalledTimes(2);
  const affected = manifest.rows[0]!.outputs[1]!;
  const { encodedMarkBefore } = affected.evidence as { encodedMarkBefore: { path: string } };
  await writeFile(join(out, encodedMarkBefore.path), 'damaged comparison crop');
  const repaired = (await run(true))!;
  expect(editor.renderCandidate).toHaveBeenCalledTimes(3);
  expect(repaired.rows[0]).toMatchObject({ status: 'held', approvedForRelease: false });
  expect(repaired.rows[0]!.evidenceDirectory).not.toBe(manifest.rows[0]!.evidenceDirectory);
  expect(repaired.rows[1]).toEqual(manifest.rows[1]);
});

it.each([
  ['other-size', 'planned binding'],
  ['other-source', 'planned binding'],
  ['truncated-frame', 'exact, unshared straight RGBA byte buffer'],
  ['nonopaque-frame', 'nonopaque-photo'],
] as const)('retains a per-size refusal for %s', async (fault, reason) => {
  const { out, run } = await fixture('png');
  editor.renderCandidate.mockImplementation(async input => {
    const rendered = await frame(input);
    const [shop, wide] = rendered.sizes;
    if (!shop || !wide) throw new Error('Expected both fixture sizes');
    if (fault === 'nonopaque-frame') wide.rgba[3] = 254;
    const continuation = fault === 'other-size' ? shop.continuation : fault === 'other-source' ? {
      ...wide.continuation, program: { ...wide.continuation.program, sourceSha256: '0'.repeat(64) },
    } : wide.continuation;
    const rgba = fault === 'truncated-frame' ? wide.rgba.subarray(0, -4) : wide.rgba;
    return { ...rendered, sizes: [shop, { ...wide, continuation, rgba }] };
  });
  const manifest = (await run())!;
  expect(renderFramedPresentationMark).toHaveBeenCalledTimes(4);
  for (const row of manifest.rows) {
    expect(row.outputs.map(output => output.size)).toEqual(['shop']);
    expect(row.status).toBe('held');
    const retained = JSON.parse(await readFile(join(out, row.evidenceDirectory!, 'row.json'), 'utf8'));
    expect(retained.exceptions).toContainEqual(expect.objectContaining({
      stage: 'mark',
      reason: expect.stringContaining(reason),
      evidence: expect.objectContaining({ size: 'wide' }),
    }));
  }
});

it('refuses a swapped staged mark before entering the compositor', async () => {
  const { out, run } = await fixture('png');
  editor.renderCandidate.mockImplementation(async input => {
    const rendered = await frame(input);
    for (const row of await readdir(join(out, 'stages'))) {
      const staged = join(out, 'stages', row, 'attempt-000001', 'supplied-mark.png');
      await writeFile(staged, encodeRgba8Png({ width: 2, height: 1, data: Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 0) }));
    }
    return rendered;
  });
  const manifest = (await run())!;
  expect(renderFramedPresentationMark).not.toHaveBeenCalled();
  for (const row of manifest.rows) {
    expect(row.outputs).toEqual([]);
    expect(row.exceptions.filter(entry => entry.stage === 'mark').map(entry => entry.reason)).toEqual([
      'Presentation mark does not match its planned binding.', 'Presentation mark does not match its planned binding.',
    ]);
  }
});

it('rejects a fully opaque logo at preflight', async () => {
  const { logo, out, run } = await fixture('png');
  await writeFile(logo, encodeRgba8Png({ width: 1, height: 1, data: Uint8Array.of(0, 0, 0, 255) }));
  await expect(run()).rejects.toThrow('Environment preflight failed');
  await expect(readdir(out)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(editor.renderCandidate).not.toHaveBeenCalled();
});

it.each(['format', 'qualification'] as const)('retains the first output and a failure receipt when %s fails on the next size', async stage => {
  const { out, run } = await fixture('png');
  editor.renderCandidate.mockImplementation(frame);
  const actual = await vi.importActual<typeof import('../marketplaceBatch/exportImage')>('../marketplaceBatch/exportImage');
  const error = new Error('injected variant failure');
  if (stage === 'format') {
    vi.mocked(encodeOutput).mockImplementationOnce(actual.encodeOutput).mockImplementationOnce(() => { throw error; });
  } else {
    vi.mocked(redecode).mockImplementationOnce(actual.redecode).mockImplementationOnce(() => { throw error; });
  }
  const manifest = (await run())!;
  const [partial, complete] = manifest.rows;
  expect(renderFramedPresentationMark).toHaveBeenCalledTimes(4);
  expect(complete?.outputs.map(output => output.size)).toEqual(['shop', 'wide']);
  expect(partial?.outputs.map(output => output.size)).toEqual(['shop']);
  expect(partial?.status).toBe('held');
  const retained = JSON.parse(await readFile(join(out, partial!.evidenceDirectory!, 'row.json'), 'utf8'));
  expect(retained).toEqual({ ...partial, renderFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u) });
  expect(retained.exceptions).toContainEqual(expect.objectContaining({
    stage, reason: error.message, evidence: expect.objectContaining({ size: 'wide' }),
  }));
});

it('retains the original framed branding detail and hides it when the crop bytes change', async () => {
  const { out, run } = await fixture('png');
  editor.renderCandidate.mockImplementation(frame);
  const manifest = (await run())!;
  const row = manifest.rows[0]!;
  const output = row.outputs[0]!;
  const proof = join(out, row.evidenceDirectory, `branding-detail-${output.size}.png`);
  const bytes = await readFile(proof);
  expect(output.evidence).toMatchObject({ mark: { beforeDetailSha256: hash(bytes) } });
  const inspection = (output.evidence as { mark: { mark: { inspectionBox: Rect } } })
    .mark.mark.inspectionBox;
  const { x, y, width, height } = inspection;
  const clipped = redecode({ bytes, format: 'png', encoder: { name: 'proof' } });
  expect(clipped).toMatchObject({ width, height });
  const [original] = vi.mocked(renderFramedPresentationMark).mock.calls[0]!;
  for (let cropY = 0; cropY < height; cropY++) {
    const start = ((y + cropY) * original.width + x) * 4;
    expect(clipped.rgba.subarray(cropY * width * 4, (cropY + 1) * width * 4))
      .toEqual(original.data.subarray(start, start + width * 4));
  }
  const cropLink = `href="./${relative(out, proof)}"`;
  expect((await readFile(join(out, 'triage.html'), 'utf8')).includes(cropLink)).toBe(true);

  // Change the pixels while keeping a valid PNG on the exact same grid.
  clipped.rgba[0] = (clipped.rgba[0]! + 1) % 256;
  await writeFile(proof, encodeRgba8Png({ data: clipped.rgba, width, height }));
  const resumed = (await run(true))!;
  expect(resumed.rows).toEqual(manifest.rows);
  expect(editor.renderCandidate).toHaveBeenCalledTimes(2);
  const refreshed = await readFile(join(out, 'triage.html'), 'utf8');
  expect(refreshed.includes(cropLink)).toBe(false);
  expect(refreshed.includes(`href="./${output.path}"`)).toBe(true);
});

it('retains the native branding crop for a marked variant held after the first export', async () => {
  const { out, run } = await fixture('png');
  editor.renderCandidate.mockImplementation(frame);
  const qualify = qualification.qualifyEncodedProductImage;
  const check = vi.spyOn(qualification, 'qualifyEncodedProductImage').mockImplementation(input => ({
    ...qualify(input), ...(input.expectedSize.width === sizes[1]!.width
      ? { verdict: 'held', reasons: ['fixture qualification hold'] }
      : { verdict: 'pass', reasons: [] }),
  }));
  try {
    const manifest = (await run())!;
    expect(check).toHaveBeenCalledTimes(4);
    for (const row of manifest.rows) {
      const output = row.outputs[1]!;
      const bytes = await readFile(join(out, row.evidenceDirectory, 'branding-detail-wide.png'));
      expect(output.evidence).toMatchObject({ mark: { beforeDetailSha256: hash(bytes) } });
      expect(row.exceptions).toContainEqual(expect.objectContaining({ stage: 'qc', blocking: true,
        reason: 'qualification:fixture qualification hold', evidence: expect.objectContaining({ size: 'wide' }) }));
    }
    const html = await readFile(join(out, 'triage.html'), 'utf8');
    expect(html.match(/aria-label="Branding detail for wide"/gu)).toHaveLength(2);
    expect(html).not.toContain('Branding detail for shop');
  } finally {
    check.mockRestore();
  }
});

it('holds a photo whose render reports an outline hold, naming the size', async () => {
  const { run } = await fixture('png');
  editor.renderCandidate.mockImplementation(async input => {
    const rendered = await frame(input);
    return { ...rendered, sizes: rendered.sizes.map(size => (size.name === 'wide' ? { ...size, renderHolds: ['outline-speck-sets-framing'] } : size)) };
  });
  const manifest = (await run())!;
  for (const row of manifest.rows) {
    expect(row.status).toBe('held');
    expect(row.exceptions.filter(entry => entry.reason.startsWith('render:'))).toEqual([
      expect.objectContaining({ stage: 'qc', reason: 'render:outline-speck-sets-framing', blocking: true, evidence: { size: 'wide' } }),
    ]);
  }
});

it('releases a photo that cuts its product off, unchanged, and asks for a look at it', async () => {
  const { out, run } = await fixture('png', { blockingQc: [] });
  const note = 'product-touches-photo-edge(bottom=0.402,limit=0.025)', qualify = qualification.qualifyEncodedProductImage;
  editor.renderCandidate.mockImplementation(async input => {
    const cut = editor.renderCandidate.mock.calls.length === 1, rendered = await frame(input);
    return cut ? { ...rendered, sizes: rendered.sizes.map(size => ({ ...size, renderNotes: [note] })) } : rendered;
  });
  const check = vi.spyOn(qualification, 'qualifyEncodedProductImage').mockImplementation(input => ({ ...qualify(input), verdict: 'pass', reasons: [],
    tierVerdicts: { marketplaceCard: 'pass', strictNative: 'pass' }, feasibilityStatus: 'auto-ready' }));
  try {
    const { rows } = (await run())!;
    expect(rows.map(row => [row.status, row.approvedForRelease])).toEqual([['prepared', true], ['prepared', true]]);
    expect(rows.flatMap(row => row.outputs.map(output => output.sha256))).toEqual(stagedDigests.png);
    const noted = rows.map(row => row.exceptions.filter(entry => entry.reason === 'render:' + note).map(entry => entry.blocking));
    expect([...noted].sort()).toEqual([[], [false, false]]);
    const triage = JSON.parse(await readFile(join(out, 'triage.json'), 'utf8')) as { rows: { photo: string; status: string }[] };
    expect(rows.map(row => triage.rows.find(item => item.photo === row.sourceImage)?.status)).toEqual(noted.map(notes => (notes.length ? 'review' : 'completed')));
  } finally { check.mockRestore(); }
});
