import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile, access, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { buildLook, paintRect } from '@/lib/automation/generalImage/methodLocalMarginTextTestFixtures';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  learnRecurringCatalogueCaptions,
  measureCaptionPhoto,
  type CaptionPhoto,
  type CaptionWorker,
} from './methodRecurringCaptions';
import {
  decodeApprovedMarginMarkSpecs,
  validateLocalMethodMarkEvidence,
} from '@/lib/automation/generalImage/methodLocalSubject';
import {
  cleanApprovedDetachedMarginMarks,
  buildLocalMethodMarkEvidence,
  learnBrandMarks,
  BRAND_MARK_RULES,
  buildApprovedMarginTextSetting,
  encodeApprovedMarginMarkPng,
  matchApprovedMarginMark,
  proposeDetachedMarginMarks,
  type BrandMarkRaster,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { runMethodFiles } from './methodRun';
import { executeMethodWork, createMethodWorker } from './methodWorker';
import * as summary from '@/lib/automation/generalImage/catalogueSetSummary';
import * as subject from '@/lib/automation/generalImage/methodLocalSubject';
import * as pixels from '@/lib/automation/generalImage/methodLocalPixels';
import * as localMethod from './localMethod';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { unzipSync } from 'fflate';
import { runLocalMethod, finishLocalMethodReview } from '@/lib/automation/generalImage/methodLocalRunner';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { prepareCatalogueMethod } from './localMethod';
import { compileMethodV6ToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { describe } from 'vitest';
import * as marks from '@/lib/automation/generalImage/methodBrandMarks';
import { writeMethodMarginMarks } from './methodMarginMarks';
import { deserialize, serialize } from 'node:v8';
import { APPROVED_MARGIN_MARK_RULES } from '@/lib/marketplace/brandMarks';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { readRegularMethodFile } from './methodFileIO';

const roots: string[] = [];
afterEach(async () => { for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }); });
// One default margin run is shared by the tests that only read it (inputs and outputs are never mutated).
let sharedDefault = null as Promise<{ options: Awaited<ReturnType<typeof setup>>; result: Awaited<ReturnType<typeof runMethodFiles>> }> | null;
function defaultRun() {
  sharedDefault ??= (async () => {
    const options = await setup();
    roots.splice(roots.indexOf(options.root), 1);
    return { options, result: await runMethodFiles(options) };
  })();
  return sharedDefault;
}
afterAll(async () => { if (sharedDefault) await rm((await sharedDefault).options.root, { recursive: true, force: true }); });
function photo(variant: number, kind = 'margin') {
  const rgba = new Uint8Array(600 * 600 * 4).fill(255);
  paintRect(rgba, 600, 290, 60, 240, 480, kind === 'margin' ? [68 + variant, 76, 88] : [185 + variant, 190, 198]);
  const x0 = kind === 'overlay' ? 230 : kind === 'touch' ? 230 : 36;
  for (let i = 0; i < (kind === 'margin' ? 8 : 14); i++) {
    const x = x0 + i * 15;
    paintRect(rgba, 600, x, 200, 2, 18, kind === 'margin' ? [90, 90, 90] : [195, 25, 25]);
    paintRect(rgba, 600, x, 200 + (i % 3) * 8, 10, 2, kind === 'margin' ? [90, 90, 90] : [195, 25, 25]);
  }
  return rgba;
}
async function setup(kind = 'margin', explicitCheck = false) {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-captions-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  for (let i = 0; i < 3; i++) await writeFile(join(input, `${i}.png`), encodeRgba8Png({ width: 600, height: 600, data: photo(i, kind) }));
  return { root, input, out: join(root, 'out'), jobs: 1, brandMarks: 'off' as const, execute: executeMethodWork,
    method: await buildLook({ width: 600, height: 600, margin: 0.05, maxEnlargement: 1.25, ...(explicitCheck ? { marginText: 'check' as const } : {}) }) };
}
it('removes recurring detached captions by default and records actual erasures', async () => {
  const { options, result } = await defaultRun();
  expect(result.written).toBe(3);
  for (const row of result.rows) expect(row.execution).toMatchObject({ derived: { marginTextLeftOut: true } });
  expect(JSON.parse(await readFile(join(options.out, 'run.json'), 'utf8'))).toHaveProperty('recurringCaptions');
}, 60_000);
it('keeps touching text and overlays held', async () => {
  for (const kind of ['touch', 'overlay']) {
    const options = await setup(kind);
    const result = await runMethodFiles(options);
    expect(result.written, kind + JSON.stringify(result.rows.map(row => row.failures))).toBe(0);
    expect(result.rows.every(row => row.status === 'needs-check')).toBe(true);
  }
}, 60_000);
it('restores margin holds with the CLI off switch and explicit Look check policy', async () => {
  const options = await setup();
  const result = await runMethodFiles({ ...options, keepCaptions: true });
  expect(result.written).toBe(0);
  expect(result.rows.every(row => row.failures.includes('margin-text'))).toBe(true);
  const explicit = await runMethodFiles(await setup('margin', true));
  expect(explicit.written).toBe(0);
}, 60_000);

it('the native eraser changes only caption pixels, including padded-neighbour refusals', async () => {
  const options = await setup();
  const learned = await learnRecurringCatalogueCaptions(options.input, ['0.png', '1.png', '2.png'], 10_000_000);
  expect(learned.receipt.reasons.proposed).toBe(3);
  expect(learned.receipt.recurringGroups).toBe(1);
  const decoded = await decodeApprovedMarginMarkSpecs(learned.setting ?? undefined);
  if (decoded.status !== 'approved') throw new Error('No recurring template');
  let erasures = 0;
  for (let variant = 0; variant < 3; variant++) {
    const rgba = photo(variant);
    const erased = cleanApprovedDetachedMarginMarks({ width: 600, height: 600, rgba }, decoded.marks);
    expect(erased.cleaned).toBe(true);
    const clean = erased.cleanedRgba!;
    let changed = 0, productChanged = 0, outsideCaptionChanged = 0;
    for (let i = 0; i < 600 * 600; i++) {
      const x = i % 600, y = Math.floor(i / 600);
      if (rgba.subarray(i * 4, i * 4 + 4).some((v, c) => v !== clean[i * 4 + c])) {
        changed++;
        if (x >= 290 && x < 530 && y >= 60 && y < 540) productChanged++;
        if (x < 34 || x > 153 || y < 198 || y > 220) outsideCaptionChanged++;
      }
    }
    expect(changed).toBeGreaterThan(0);
    expect(productChanged).toBe(0);
    expect(outsideCaptionChanged).toBe(0);
    erasures++;
  }
  expect(erasures).toBe(3);
  for (const rgb of [[90, 90, 90], [220, 220, 220]] as const) {
    const rgba = photo(0);
    paintRect(rgba, 600, 153, 195, 137, 32, rgb);
    const erased = cleanApprovedDetachedMarginMarks({ width: 600, height: 600, rgba }, decoded.marks);
    expect(erased.cleaned).toBe(false);
    expect(erased.cleanedRgba).toBeNull();
  }
}, 60_000);
it('binds opt-out changes on resume and preserves unaffected output bytes', async () => {
  const shared = await defaultRun();
  await expect(runMethodFiles({ ...shared.options, resume: true, keepCaptions: true })).rejects.toThrow('settings or prepared inputs changed');
  expect(shared.result.written).toBe(3);
  const options = await setup();
  const clean = new Uint8Array(600 * 600 * 4).fill(255);
  paintRect(clean, 600, 290, 60, 240, 480, [68, 76, 88]);
  await writeFile(join(options.input, 'clean.png'), encodeRgba8Png({ width: 600, height: 600, data: clean }));
  const a = await runMethodFiles({ ...options, out: join(options.root, 'a') });
  const b = await runMethodFiles({ ...options, out: join(options.root, 'b'), keepCaptions: true });
  expect(a.rows.find(row => row.source === 'clean.png')!.outputs).toEqual(b.rows.find(row => row.source === 'clean.png')!.outputs);
}, 60_000);

it('does not treat duplicate photographs as recurring independent witnesses', async () => {
  const options = await setup();
  for (const name of ['1.png', '2.png']) await writeFile(join(options.input, name), await readFile(join(options.input, '0.png')));
  const result = await runMethodFiles(options);
  expect(result.written).toBe(0);
  expect(result.rows.every(row => row.failures.includes('margin-text'))).toBe(true);
}, 60_000);

it('exposes default removal and --keep-captions through the shipped CLI', async () => {
  const options = await setup();
  const method = join(options.root, 'catalogue.look.json');
  const settings = join(options.root, 'engine.json');
  await writeFile(method, JSON.stringify(options.method));
  await writeFile(settings, '{}');
  const args = ['node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', 'run', '--method', method,
    '--in', options.input, '--jobs', '1', '--brand-marks', 'off', '--json'];
  const env = { ...process.env, GIMPSHOP_ENGINE_SETTINGS: settings, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' };
  const run = promisify(execFile);
  const [passed, held] = await Promise.all([
    run(process.execPath, [...args, '--out', options.out], { env }),
    run(process.execPath, [...args, '--out', join(options.root, 'kept'), '--keep-captions'], { env })
      .catch((error: { code: number; stdout: string }) => error),
  ]);
  expect(JSON.parse(passed.stdout)).toMatchObject({ count: 3, written: 3, needsCheck: 0, providerRequests: 0 });
  expect(JSON.parse(held.stdout)).toMatchObject({ count: 3, written: 0, needsCheck: 3, providerRequests: 0 });
}, 60_000);

describe('methodLogoRelease', () => {
  const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
  afterEach(() => vi.restoreAllMocks());

  function photo(variant: number, withMark = true) {
    const width = 240, height = 240;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    for (let y = 25; y < 200; y++) for (let x = 45 + variant * 10; x < 180; x++) {
      rgba.set([62 + variant * 20, 78, 98, 255], (y * width + x) * 4);
    }
    if (withMark) for (let y = 218; y < 234; y++) for (let x = 184; x < 232; x++) {
      const text = y >= 223 && y < 229 && x >= 192 && x < 224 && (x - 184) % 6 < 4;
      rgba.set(text ? [255, 255, 255, 255] : [20, 88, 156, 255], (y * width + x) * 4);
    }
    return { width, height, rgba };
  }

  async function fixture(policy: 'keep' | 'remove', withMark = true) {
    const photos = [0, 1, 2].map(v => photo(v, withMark));
    const markSet = learnBrandMarks(photos);
    expect(markSet.templates).toHaveLength(withMark ? 1 : 0);
    const { definition: method } = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS,
      name: 'Catalogue fallback', request: '', size: { width: 240, height: 240 },
      logos: { policy }, maxEnlargement: 1.25,
    });
    if (method.schema !== 'general-image-method-v6') throw new Error('Expected local recipe');
    const original = photos[0]!;
    return { method, markSet, bytes: encodeRgba8Png({ ...original, data: original.rgba }), parameters: {} };
  }

  it('removes a detached logo without changing original pixels or the product matte', async () => {
    const input = { ...await fixture('remove'), parameters: { margin: 0.125 } };
    const original = hash(input.bytes);
    const keep = await prepareCatalogueMethod({ ...input, method: { ...input.method,
      artifact: { ...input.method.artifact, logos: { policy: 'keep' } } } });
    const result = await prepareCatalogueMethod(input);
    expect(result.status).toBe('checks-passed');
    expect(keep.status).toBe('checks-passed');
    expect(hash(input.bytes)).toBe(original);
    if (result.status !== 'checks-passed' || keep.status !== 'checks-passed') throw new Error('Expected candidates');
    expect(result.receipt.derived?.markAction).toBe('removed');
    expect(hash(result.candidate.source.rgba)).toBe(hash(keep.candidate.source.rgba));
    expect(result.candidate.mask).toEqual(keep.candidate.mask);
    const logo = keep.candidate.logo!;
    let outsideChanges = 0;
    for (let y = 0; y < 240; y++) for (let x = 0; x < 240; x++) {
      if (x >= logo.box.x && x < logo.box.x + logo.box.width && y >= logo.box.y && y < logo.box.y + logo.box.height) continue;
      const i = (y * 240 + x) * 4;
      for (let c = 0; c < 4; c++) if (result.candidate.preview.rgba[i + c] !== keep.candidate.preview.rgba[i + c]) outsideChanges++;
    }
    expect(outsideChanges).toBe(0);
    expect(result.receipt).toMatchObject({ logoRemoval: { cornerResidual: 0 } });
  });

  it('retries a logo-free input with no learned logo from the original bytes and serializes the effective keep Look', async () => {
    const input = await fixture('remove', false);
    const refused = await executeMethodWork(input);
    expect(refused.receipt.failures).toEqual(['logo-uncertain']);
    const control = await executeMethodWork({ ...input, method: { ...input.method,
      artifact: { ...input.method.artifact, logos: { policy: 'keep' } } } });
    const result = await executeMethodWork({ ...input, ...{ catalogueRelease: true } });
    expect(result.status).toBe('checks-passed');
    expect(result.outputs.find(o => o.name === 'result.png')?.bytes).toEqual(control.outputs.find(o => o.name === 'result.png')?.bytes);
    const project = unzipSync(result.outputs.find(o => o.name === 'result.gimpshop')!.bytes);
    expect(JSON.parse(new TextDecoder().decode(project['method.json']!)).artifact.logos.policy).toBe('keep');
    expect(result.receipt).toMatchObject({ catalogueLogo: { status: 'kept-no-mark', refusal: 'logo-uncertain' } });
  });

  it('explicit keep is byte-identical with and without the release option', async () => {
    const input = await fixture('keep');
    const control = await executeMethodWork(input);
    const candidate = await executeMethodWork({ ...input, ...{ catalogueRelease: true } });
    expect(control.status).toBe('checks-passed');
    expect(candidate).toEqual(control);
    const local = await prepareCatalogueMethod(input);
    if (local.status !== 'checks-passed') throw new Error('Expected candidate');
    const png = PNG.sync.read(Buffer.from(control.outputs.find(o => o.name === 'result.png')!.bytes));
    expect({ rgba: hash(local.candidate.preview.rgba), mask: hash(local.candidate.mask),
      transform: hash(JSON.stringify(local.candidate.transform)), png: hash(png.data) }).toEqual({
      rgba: '0ae15a5d911506c52fe7b443de4b9b7eb10c4ab69bdb5092b6af16cdfc8baadf',
      mask: '77ea8c26792b25a1ca28aa7012b939c71f0ce94a683600ff8be7cb39afb59f31',
      transform: '536a4853b2dbe06c518023f70b33b003c373ff35b430c4065a2edb87e1d05d2c',
      png: '0ae15a5d911506c52fe7b443de4b9b7eb10c4ab69bdb5092b6af16cdfc8baadf',
    });
  });

  it('checks faint unmasked residue in the removed corner after rendering', async () => {
    const input = await fixture('remove');
    const render = pixels.renderLocalBackground;
    const spy = vi.spyOn(pixels, 'renderLocalBackground').mockImplementation(async options => {
      const output = await render(options);
      for (let y = output.height - 4; y < output.height; y++) for (let x = output.width - 4; x < output.width; x++) {
        output.rgba.set([232, 232, 232, 255], (y * output.width + x) * 4);
      }
      return output;
    });
    const result = await prepareCatalogueMethod(input);
    expect(spy).toHaveBeenCalledOnce();
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures).toContain('logo-residual');
  });

  it('falls back once to a native logo after an actual touching-edge refusal', async () => {
    const input = await fixture('remove');
    const derive = subject.deriveLocalSubjectEvidence;
    const evidence = vi.spyOn(subject, 'deriveLocalSubjectEvidence').mockImplementation((...args) => {
      const result = derive(...args);
      if (!result.alpha) throw new Error('Expected product matte');
      const alpha = result.alpha.slice();
      // Model evidence may join a thin product edge to verified ink even on a plain source.
      for (let y = 199; y <= 220; y++) alpha[y * 240 + 175] = 12;
      for (let x = 175; x <= 190; x++) alpha[220 * 240 + x] = 12;
      return { ...result, alpha };
    });
    const guard = vi.spyOn(subject, 'clearMarkFromAlpha');
    const bytes = input.bytes;
    const refused = await executeMethodWork({ ...input, bytes });
    expect(refused.receipt.failures).toContain('mark-overlap');
    const result = await executeMethodWork({ ...input, bytes, ...{ catalogueRelease: true } });
    expect(evidence).toHaveBeenCalledTimes(3);
    expect(guard.mock.results.filter(call => call.type === 'return' && call.value.ok === false)).toHaveLength(2);
    expect(result.status).toBe('checks-passed');
    expect(result.receipt).toMatchObject({ catalogueLogo: { status: 'kept-unsafe', refusal: 'mark-overlap', scale: 1,
      sameCornerAndInset: true, inkMismatches: 0 } });
  });

  it('holds a fallback that can only retain a scaled logo', async () => {
    const input = await fixture('remove');
    const method = { ...input.method, artifact: { ...input.method.artifact,
      targetProfile: { ...input.method.artifact.targetProfile, width: 96, height: 96 } } };
    const render = pixels.renderLocalBackground;
    let calls = 0;
    vi.spyOn(pixels, 'renderLocalBackground').mockImplementation(async options => {
      const output = await render(options);
      if (++calls === 1) for (let y = output.height - 4; y < output.height; y++) for (let x = output.width - 4; x < output.width; x++) {
        output.rgba.set([232, 232, 232, 255], (y * output.width + x) * 4);
      }
      return output;
    });
    const result = await executeMethodWork({ ...input, method, ...{ catalogueRelease: true } });
    expect(calls).toBe(2);
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures).toEqual(['logo-kept-not-native']);
    expect(result.receipt).toMatchObject({ catalogueLogo: { status: 'kept-not-native', refusal: 'logo-residual' } });
    expect(result.receipt.catalogueLogo?.scale).toBeLessThan(1);
  });

  it('executes the removed-corner check again at native Keep after a bounded review', async () => {
    const enlarge = (small: ReturnType<typeof photo>) => {
      const width = small.width * 4, height = small.height * 4, rgba = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const from = (Math.floor(y / 4) * small.width + Math.floor(x / 4)) * 4;
        rgba.set(small.rgba.subarray(from, from + 4), (y * width + x) * 4);
      }
      return { width, height, rgba };
    };
    const photos = [0, 1, 2].map(v => enlarge(photo(v)));
    const markSet = learnBrandMarks(photos);
    const source = { ...photos[0]!, identity: 'native-check', revision: '1', decoder: 'test', orientation: 1, profile: 'srgb' as const };
    const markEvidence = await buildLocalMethodMarkEvidence(source, markSet);
    const { definition: method } = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Native removal', request: '',
      size: { width: 960, height: 960 }, logos: { policy: 'remove' }, maxEnlargement: 1.25 });
    if (method.schema !== 'general-image-method-v6') throw new Error('Expected local recipe');
    const measure = vi.spyOn(summary, 'measureCornerMarkResidual');
    const review = await runLocalMethod(method, { ...source, markEvidence }, {}, undefined, undefined, 'review');
    expect(review.status).toBe('review-draft');
    if (review.status !== 'review-draft') throw new Error(review.receipt.failures.join(', '));
    expect(measure).toHaveBeenCalledOnce();
    measure.mockReturnValue(0.02);
    const kept = await finishLocalMethodReview(review.candidate, review.receipt, method.artifact.checks, { margin: 0.075 });
    expect(measure).toHaveBeenCalledTimes(2);
    expect(kept.status).toBe('needs-check');
    expect(kept.receipt.failures).toEqual(['logo-residual']);
    expect(kept.receipt.outputPixelDigest).toBeUndefined();
  });

  it('retains the logo trigger when the one keep retry is also held', async () => {
    const input = await fixture('remove');
    const prepare = vi.spyOn(localMethod, 'prepareCatalogueMethod')
      .mockResolvedValueOnce({ status: 'needs-check', receipt: { originalByteDigest: hash(input.bytes), failures: ['mark-not-on-plain-background'] } })
      .mockResolvedValueOnce({ status: 'needs-check', receipt: { originalByteDigest: hash(input.bytes), failures: ['edge-text-or-marks'] } });
    const result = await executeMethodWork({ ...input, catalogueRelease: true });
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(result.receipt).toMatchObject({ failures: ['edge-text-or-marks'], catalogueLogo: {
      status: 'retry-held', refusal: 'mark-not-on-plain-background',
    } });
  });

  it('composes a caption retry with exactly one logo retry and serializes the caption keep Look', async () => {
    const input = await fixture('remove', false);
    const captionMethod = { ...input.method, name: 'Caption fallback' };
    const prepare = vi.spyOn(localMethod, 'prepareCatalogueMethod')
      .mockResolvedValueOnce({ status: 'needs-check', receipt: { originalByteDigest: hash(input.bytes), failures: ['margin-text'] } });
    const result = await executeMethodWork({ ...input, captionMethod, catalogueRelease: true });
    expect(prepare).toHaveBeenCalledTimes(3);
    for (const [call] of prepare.mock.calls) expect(call.bytes).toBe(input.bytes);
    expect(result.status).toBe('checks-passed');
    expect(result.receipt).toMatchObject({ catalogueLogo: { status: 'kept-no-mark', refusal: 'logo-uncertain' } });
    const project = unzipSync(result.outputs.find(o => o.name === 'result.gimpshop')!.bytes);
    const effective = JSON.parse(new TextDecoder().decode(project['method.json']!));
    expect(effective.name).toBe(captionMethod.name);
    expect(effective.artifact.logos.policy).toBe('keep');
  });

  it.each(['invalid-mark-evidence', 'mark-overlap: detail', 'margin-text', 'subject-fill', 'source-enlargement-required'])(
    'does not widen the structured logo retry to %s', async reason => {
      const input = await fixture('remove');
      const prepare = vi.spyOn(localMethod, 'prepareCatalogueMethod').mockResolvedValue({ status: 'needs-check',
        receipt: { originalByteDigest: hash(input.bytes), failures: [reason] } });
      const result = await executeMethodWork({ ...input, catalogueRelease: true });
      expect(prepare).toHaveBeenCalledOnce();
      expect(result.receipt.failures).toEqual([reason]);
    },
  );

  it('matches the normal compiled-role keep route when an unmarked remove Look falls back', async () => {
    const input = await fixture('remove', false);
    const keep = { ...input.method, artifact: { ...input.method.artifact, logos: { policy: 'keep' as const } } };
    const options = { parameters: { margin: 0.075 } };
    const roleProgram = compileMethodV6ToRoleProgram(input.method, options);
    const keepRole = compileMethodV6ToRoleProgram(keep, options);
    const result = await executeMethodWork({ ...input, catalogueRelease: true, roleProgram });
    const control = await executeMethodWork({ ...input, method: keep, roleProgram: keepRole });
    expect(result.status).toBe('checks-passed');
    expect(result.outputs[0]?.bytes).toEqual(control.outputs[0]?.bytes);
    expect(result.receipt).toMatchObject({ ...('maskDigest' in control.receipt ? { maskDigest: control.receipt.maskDigest } : {}), ...('derived' in control.receipt ? { derived: control.receipt.derived } : {}) });
  });

  it.each(['ink', 'inset'] as const)('holds a native-size fallback with changed %s', async attack => {
    const input = await fixture('remove');
    const prepareOriginal = localMethod.prepareCatalogueMethod;
    const prepare = vi.spyOn(localMethod, 'prepareCatalogueMethod')
      .mockResolvedValueOnce({ status: 'needs-check', receipt: { originalByteDigest: hash(input.bytes), failures: ['logo-residual'] } })
      .mockImplementation(async args => {
        const result = await prepareOriginal(args);
        if (result.status !== 'checks-passed' || !result.candidate.logo) throw new Error('Expected kept logo');
        const candidate = result.candidate;
        if (attack === 'inset') return { ...result, candidate: { ...candidate, logo: { ...candidate.logo!,
          box: { ...candidate.logo!.box, x: candidate.logo!.box.x + 1 } } } };
        const evidence = await buildLocalMethodMarkEvidence(candidate.source, input.markSet);
        if (!evidence?.mark) throw new Error('Expected verified ink');
        const ink = evidence.mark.ink.findIndex(v => v > 0);
        const x = candidate.logo!.box.x + ink % evidence.mark.box.width;
        const y = candidate.logo!.box.y + Math.floor(ink / evidence.mark.box.width);
        const rgba = candidate.preview.rgba.slice();
        const index = (y * candidate.preview.width + x) * 4;
        rgba[index] = rgba[index]! ^ 1;
        return { ...result, candidate: { ...candidate, preview: { ...candidate.preview, rgba } } };
      });
    const result = await executeMethodWork({ ...input, catalogueRelease: true });
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures).toEqual(['logo-kept-not-native']);
    expect(result.receipt.catalogueLogo?.scale).toBe(1);
    if (attack === 'ink') expect(result.receipt.catalogueLogo?.inkMismatches).toBe(1);
    else expect(result.receipt.catalogueLogo?.sameCornerAndInset).toBe(false);
  });

  it('does not bypass upstream validation when source ink touches a real product edge', async () => {
    const input = await fixture('remove');
    const source = photo(0);
    for (let x = 179; x <= 190; x++) source.rgba.set([62, 78, 98, 255], (199 * 240 + x) * 4);
    for (let y = 199; y < 218; y++) source.rgba.set([62, 78, 98, 255], (y * 240 + 190) * 4);
    const bytes = encodeRgba8Png({ ...source, data: source.rgba });
    const before = hash(bytes);
    const result = await executeMethodWork({ ...input, bytes, catalogueRelease: true });
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures).toEqual(['invalid-mark-evidence']);
    expect(result.receipt.catalogueLogo).toBeUndefined();
    expect(result.outputs).toEqual([]);
    expect(hash(bytes)).toBe(before);
  });
});

describe('methodMarginMarks', () => {
  const roots: string[] = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
  });

  async function setup() {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'method-margin-'));
    roots.push(root);
    const input = join(root, 'in');
    await mkdir(input);
    const rgba = new Uint8Array(600 * 600 * 4).fill(255);
    paintRect(rgba, 600, 290, 60, 240, 480, [68, 76, 88]);
    for (let index = 0; index < 8; index++) {
      const x = 36 + index * 15;
      paintRect(rgba, 600, x, 200, 2, 18, [90, 90, 90]);
      paintRect(rgba, 600, x, 200 + (index % 3) * 8, 10, 2, [90, 90, 90]);
    }
    const photo = join(input, 'caption.png');
    await writeFile(photo, encodeRgba8Png({ width: 600, height: 600, data: rgba }));
    return { root, input, photo, out: join(root, 'proposal.json'), contactSheet: join(root, 'marks.html') };
  }

  it('publishes a contact sheet and an empty approval list with exit 2 even when only one mark is proposed', async () => {
    const options = await setup();
    const result = await writeMethodMarginMarks(options);
    expect(result.exitCode).toBe(2);
    const json = JSON.parse(await readFile(options.out, 'utf8'));
    expect(json).toMatchObject({ schema: 'method-margin-marks-v1', approved: [], leaveOut: null,
      groups: [{ ambiguous: false, photoIds: ['caption.png'] }] });
    expect(json.groups).toHaveLength(1);
    expect(await readFile(options.contactSheet, 'utf8')).toContain(json.groups[0].id);
    await expect(writeMethodMarginMarks(options)).rejects.toThrow(/new path/i);
  });

  it('writes only the named approval and records the PNG and set digests', async () => {
    const options = await setup();
    const original = marks.groupProposedMarginMarks;
    vi.spyOn(marks, 'groupProposedMarginMarks').mockImplementation(entries => {
      const grouped = original(entries);
      const first = grouped.groups[0]!;
      const other = { ...first, id: 'other', crop: { ...first.crop, rgba: first.crop.rgba.map((v, i) => i % 4 === 3 ? v : 255 - v) } };
      return { ...grouped, groups: [...grouped.groups, other] };
    });
    const proposal = await writeMethodMarginMarks(options);
    expect(proposal.groups).toHaveLength(2);
    const approvedOut = join(options.root, 'approved.json');
    const result = await writeMethodMarginMarks({
      ...options, out: approvedOut, contactSheet: join(options.root, 'approved.html'), approveIds: [proposal.groups[0]!.id],
    });
    expect(result.exitCode).toBe(0);
    const { approved, leaveOut } = JSON.parse(await readFile(approvedOut, 'utf8'));
    expect(approved).toHaveLength(1);
    expect(approved[0].sha256).toBe(createHash('sha256').update(Buffer.from(approved[0].pngBase64, 'base64')).digest('hex'));
    expect(leaveOut).toBe((await marks.buildApprovedMarginTextSetting(approved)).leaveOut);
  });

  it('refuses unknown and ambiguous IDs without publishing either artifact', async () => {
    const options = await setup();
    const original = marks.groupProposedMarginMarks;
    vi.spyOn(marks, 'groupProposedMarginMarks').mockImplementation(entries => {
      const grouped = original(entries);
      return { ...grouped, groups: grouped.groups.map(group => ({ ...group, ambiguous: true })) };
    });
    const sheet = await writeMethodMarginMarks(options);
    expect(sheet.groups[0]).toMatchObject({ ambiguous: true });
    const fresh = { ...options, out: join(options.root, 'refused.json'), contactSheet: join(options.root, 'refused.html') };
    await expect(writeMethodMarginMarks({ ...fresh, approveIds: ['missing'] })).rejects.toThrow(/unknown/i);
    await expect(writeMethodMarginMarks({ ...fresh, approveIds: [sheet.groups[0]!.id] })).rejects.toThrow(/ambiguous/i);
    await expect(access(fresh.out)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(access(fresh.contactSheet)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses symlinked photos, output parents, and held-out paths before writing', async () => {
    const options = await setup();
    const link = join(options.root, 'alias');
    await symlink(options.input, link);
    await expect(writeMethodMarginMarks({ ...options, input: link })).rejects.toThrow(/symlink/i);
    await expect(writeMethodMarginMarks({ ...options, contactSheet: join(link, 'marks.html') })).rejects.toThrow(/symlink/i);
    await symlink(options.photo, join(options.input, 'alias.png'));
    await expect(writeMethodMarginMarks(options)).rejects.toThrow(/symlink/i);
    for (const path of ['holdout.jpg', 'HeLdOuT', 'hold-out']) {
      await expect(writeMethodMarginMarks({ ...options, input: join(options.root, path) })).rejects.toThrow(/held.out/i);
    }
    await expect(access(options.out)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('tells the person to choose fewer groups when the combined byte cap is exceeded', async () => {
    const options = await setup();
    vi.spyOn(marks, 'groupProposedMarginMarks').mockImplementation(() => {
      const groups = Array.from({ length: 4 }, (_, index) => {
        const rgba = new Uint8Array(90 * 90 * 4);
        let seed = index + 1;
        for (let i = 0; i < rgba.length; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          rgba[i] = i % 4 === 3 ? 255 : seed >>> 24;
        }
        return { id: String(index), crop: { width: 90, height: 90, rgba }, photoIds: ['caption.png'] };
      });
      return { overflow: false, groups, photoMarkIds: new Map() };
    });
    const proposal = await writeMethodMarginMarks(options);
    const fresh = { ...options, out: join(options.root, 'refused.json'), contactSheet: join(options.root, 'refused.html') };
    await expect(writeMethodMarginMarks({ ...fresh, approveIds: proposal.groups.map(group => group.id) }))
      .rejects.toThrow(/storage limit.*fewer/i);
    await expect(access(fresh.out)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses a proposal that exceeds the reviewable mark count', async () => {
    const options = await setup();
    const original = marks.groupProposedMarginMarks;
    vi.spyOn(marks, 'groupProposedMarginMarks').mockImplementation(entries => original(entries, 0));
    await expect(writeMethodMarginMarks(options)).rejects.toThrow(/too many.*smaller/i);
    await expect(access(options.out)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('skips dotfiles, admits jpe/heic/heif/dng extensions, and logs [i/N] progress to stderr', async () => {
    const options = await setup();
    await mkdir(join(options.input, '.hidden-dir'));
    await writeFile(join(options.input, '.DS_Store'), 'junk');
    await writeFile(join(options.input, '._caption.png'), 'appledouble');
    await writeFile(join(options.input, '.hidden-dir', 'ignored.png'), 'nested-hidden');
    for (const name of ['extra.jpe', 'extra.heic', 'extra.heif', 'extra.dng']) {
      await writeFile(join(options.input, name), 'not-a-valid-image');
    }
    const errLines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => { errLines.push(parts.join(' ')); });

    const result = await writeMethodMarginMarks(options);
    expect(result.photos).toBe(5);
    const json = JSON.parse(await readFile(options.out, 'utf8'));
    expect(json.photos.map((row: { source: string }) => row.source)).toEqual([
      'caption.png', 'extra.dng', 'extra.heic', 'extra.heif', 'extra.jpe',
    ]);
    expect(errLines).toHaveLength(5);
    expect(errLines[0]).toMatch(/^\[1\/5\] margin-marks "caption\.png" \(1 mark\(s\)\)$/u);
    expect(errLines[4]).toMatch(/^\[5\/5\] margin-marks "extra\.jpe" \(/u);
  });
});

describe('methodRecurringCaptions', () => {
const roots: string[] = [];
afterEach(async () => { for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }); });

/**
 * The single-process loop this module ran before photos were measured on workers, kept word for word as the
 * reference: the worker path must return exactly what this returns.
 */
async function serialReference(
  input: string, entries: readonly string[], maximumBytes: number, markSet?: BrandMarkSet, signal?: AbortSignal,
) {
  const groups: { crop: BrandMarkRaster; witnesses: Set<string> }[] = [];
  let overflow = false;
  const sources: { source: string; sha256: string }[] = [];
  const reasons: Record<string, number> = {};
  let decoder = null as Promise<BrowserColorDecoder> | null;
  try {
    for (const source of entries) {
      signal?.throwIfAborted();
      if (!/\.(png|jpe?g|webp)$/iu.test(source)) continue;
      const path = join(input, source);
      if (/hold[-_]?out|held[-_]?out/iu.test(path)) throw new Error('Caption discovery requires development or user input paths.');
      const bytes = await readRegularMethodFile(path, maximumBytes).catch(() => null);
      if (!bytes) { reasons['read-refused'] = (reasons['read-refused'] ?? 0) + 1; continue; }
      const digest = createHash('sha256').update(bytes).digest('hex');
      sources.push({ source, sha256: digest });
      const decoded = await decodeSourceSrgb(bytes, () => decoder ??= startBrowserColorDecoder()).catch(() => null);
      if (!decoded?.ok) { reasons['decode-refused'] = (reasons['decode-refused'] ?? 0) + 1; continue; }
      let image = decoded.source;
      const pixelDigest = createHash('sha256').update(image.rgba).digest('hex');
      if (markSet) {
        const evidence = await buildLocalMethodMarkEvidence(image, markSet, pixelDigest);
        const validated = validateLocalMethodMarkEvidence(image, pixelDigest, evidence);
        if (validated.ok && validated.mark?.cleanedRgba) image = { ...image, rgba: validated.mark.cleanedRgba };
      }
      const proposal = proposeDetachedMarginMarks(image);
      const reason = proposal.found ? 'proposed' : proposal.reasonIfRejected ?? 'not-proposed';
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      for (const mark of proposal.marks) {
        if (mark.ambiguous) { reasons.ambiguous = (reasons.ambiguous ?? 0) + 1; continue; }
        const group = groups.find(candidate => matchApprovedMarginMark(image, mark, candidate.crop));
        if (group) group.witnesses.add(`${image.width}x${image.height}:${pixelDigest}`);
        else if (groups.length < APPROVED_MARGIN_MARK_RULES.maxReviewableMarks) {
          groups.push({ crop: mark.crop, witnesses: new Set([`${image.width}x${image.height}:${pixelDigest}`]) });
        } else overflow = true;
      }
    }
  } finally { if (decoder) await (await decoder.catch(() => null))?.close(); }
  const recurring = groups.filter(group => group.witnesses.size >= BRAND_MARK_RULES.minimumWitnesses);
  let setting = null as Awaited<ReturnType<typeof buildApprovedMarginTextSetting>> | null;
  if (!overflow && recurring.length) {
    try { setting = await buildApprovedMarginTextSetting(await Promise.all(recurring.map(group => encodeApprovedMarginMarkPng(group.crop)))); }
    catch { reasons['template-storage-refused'] = 1; }
  }
  return { setting, receipt: { policy: 'recurring-margin-captions-v1', sources, reasons,
    groups: groups.length, recurringGroups: recurring.length, overflow, digest: setting?.leaveOut ?? null } };
}

type Caption = 'strip' | 'tall' | 'touching' | 'none';
/** A product on white with one of two detached caption strips, a strip that touches the product, or none. */
function photo(variant: number, caption: Caption) {
  const rgba = new Uint8Array(600 * 600 * 4).fill(255);
  paintRect(rgba, 600, 290, 60, 240, 480, [68 + variant, 76, 88]);
  if (caption === 'none') return rgba;
  const x0 = caption === 'touching' ? 230 : 36;
  const y0 = caption === 'tall' ? 380 : 200;
  const strokes = caption === 'strip' ? 8 : caption === 'tall' ? 6 : 14;
  for (let i = 0; i < strokes; i++) {
    const x = x0 + i * 15;
    paintRect(rgba, 600, x, y0, 2, caption === 'tall' ? 26 : 18, [90, 90, 90]);
    paintRect(rgba, 600, x, y0 + (i % 3) * 8, 10, 2, [90, 90, 90]);
  }
  return rgba;
}

const CAPTIONS: readonly Caption[] = [
  'strip', 'none', 'tall', 'strip', 'touching', 'strip', 'tall', 'none', 'strip', 'tall', 'touching', 'strip',
];
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'recurring-captions-')); roots.push(root);
  const input = join(root, 'in'); await mkdir(input);
  const entries: string[] = [];
  for (const [index, caption] of CAPTIONS.entries()) {
    const name = `${String(index).padStart(2, '0')}.png`;
    await writeFile(join(input, name), encodeRgba8Png({ width: 600, height: 600, data: photo(index, caption) }));
    entries.push(name);
  }
  // Entries the scan must count or skip in place: a photo that will not decode, one that is missing, and a non-photo.
  await writeFile(join(input, '05-broken.png'), 'not a png');
  await writeFile(join(input, 'notes.txt'), 'not a photo');
  entries.push('05-broken.png', '07-missing.png', 'notes.txt');
  return { input, entries: entries.sort() };
}
const noBrowser = () => Promise.reject(new Error('These photos decode without a browser.'));

/** Workers that answer out of order and pass every reply through the structured clone the child process uses. */
function shuffledWorkers(count: number) {
  let calls = 0;
  const caption = vi.fn(async (request: CaptionPhoto) => {
    const delay = 30 - (calls++ % 4) * 10;
    const measure = await measureCaptionPhoto(deserialize(serialize(request)) as CaptionPhoto, noBrowser);
    await new Promise(resolve => setTimeout(resolve, delay));
    return deserialize(serialize(measure)) as typeof measure;
  });
  return { caption, workers: Array.from({ length: count }, (): CaptionWorker => ({ caption })) };
}

it('learns the same captions from workers answering out of order as the serial loop does', async () => {
  const { input, entries } = await setup();
  const reference = await serialReference(input, entries, 10_000_000);
  // The fixture has to exercise grouping, or equality would prove nothing.
  expect(reference.receipt).toMatchObject({ recurringGroups: 2, overflow: false,
    reasons: { 'decode-refused': 1, 'read-refused': 1 } });
  expect(reference.setting).not.toBeNull();
  expect(reference.receipt.sources).toHaveLength(13);

  expect(await learnRecurringCatalogueCaptions(input, entries, 10_000_000)).toEqual(reference);
  const { caption, workers } = shuffledWorkers(4);
  const parallel = await learnRecurringCatalogueCaptions(input, entries, 10_000_000, undefined, undefined, workers);
  expect(parallel).toEqual(reference);
  // The receipt is hashed into run.json, so key order counts as well as values.
  expect(JSON.stringify(parallel.receipt)).toBe(JSON.stringify(reference.receipt));
  expect(caption).toHaveBeenCalledTimes(13);
}, 60_000);

it('sends full pixels back only for photos whose marks must be matched', async () => {
  const strip = await measureCaptionPhoto({ bytes: encodeRgba8Png({ width: 600, height: 600, data: photo(0, 'strip') }) }, noBrowser);
  const plain = await measureCaptionPhoto({ bytes: encodeRgba8Png({ width: 600, height: 600, data: photo(0, 'none') }) }, noBrowser);
  expect(strip).toMatchObject({ decoded: true, reason: 'proposed' });
  expect(strip.decoded && strip.rgba?.byteLength).toBe(600 * 600 * 4);
  expect(plain.decoded && plain.marks).toEqual([]);
  expect(plain).not.toHaveProperty('rgba');
  expect(await measureCaptionPhoto({ bytes: new TextEncoder().encode('not a png') }, noBrowser)).toEqual({ decoded: false });
});

it('stops on a held-out path and on an aborted signal as the serial loop does', async () => {
  const { input, entries } = await setup();
  const { workers } = shuffledWorkers(3);
  await expect(learnRecurringCatalogueCaptions(input, [...entries, 'holdout/a.png'], 10_000_000, undefined, undefined, workers))
    .rejects.toThrow('Caption discovery requires development or user input paths.');
  const aborted = AbortSignal.abort();
  await expect(learnRecurringCatalogueCaptions(input, entries, 10_000_000, undefined, aborted, workers)).rejects.toThrow();
});

it('learns the same captions on real worker processes', async () => {
  const { input, entries } = await setup();
  const reference = await serialReference(input, entries, 10_000_000);
  const workers = [createMethodWorker(), createMethodWorker()];
  try {
    const parallel = await learnRecurringCatalogueCaptions(input, entries, 10_000_000, undefined, undefined, workers);
    expect(parallel).toEqual(reference);
    expect(JSON.stringify(parallel.receipt)).toBe(JSON.stringify(reference.receipt));
  } finally {
    await Promise.all(workers.map(worker => worker.close()));
  }
}, 120_000);
});
