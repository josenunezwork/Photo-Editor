import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { PNG } from 'pngjs';
import { unzipSync } from 'fflate';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { buildLocalMethodMarkEvidence, learnBrandMarks } from '@/lib/automation/generalImage/methodBrandMarks';
import { runLocalMethod, finishLocalMethodReview } from '@/lib/automation/generalImage/methodLocalRunner';
import * as summary from '@/lib/automation/generalImage/catalogueSetSummary';
import * as subject from '@/lib/automation/generalImage/methodLocalSubject';
import * as pixels from '@/lib/automation/generalImage/methodLocalPixels';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { prepareCatalogueMethod } from './localMethod';
import * as localMethod from './localMethod';
import { executeMethodWork } from './methodWorker';
import { compileMethodV6ToRoleProgram } from '@/lib/automation/generalImage/roleProgram';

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
