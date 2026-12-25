import { compileMethodV6ToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { executeMethodWork } from './methodWorker';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi, afterAll } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture } from '@/test/localMethodFixture';
import type { MethodSamRequest, MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { prepareCatalogueMethod } from './localMethod';
import { runMethodFiles } from './methodRun';
import * as runner from '@/lib/automation/generalImage/methodLocalRunner';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import jpeg from 'jpeg-js';
import { readFileSync } from 'node:fs';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  createLocalSegmentationSelectionCandidate,
  preprocessRgba8ForLocalSegmentation,
  readLocalSegmentationSelectionCandidateAlpha8,
} from '@/lib/automation/spatial/localSegmentation';
import { plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { loadLiteRtInNode, type LiteRtNodeCompiledModel, type LiteRtNodeModule } from '../marketplaceBatch/liteRtNode';
import {
  deriveFaceConfidenceGridFromLogitsV1,
  PERSON_MATTE_HOLD_SHARE_V1,
  personMatteShareV1,
  projectPhotoPeopleV1,
} from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';

const W = 400, H = 320, CX = 200, CY = 160, R = 75;
const inDisc = (x: number, y: number, cx = CX, cy = CY, r = R) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
/** A product disc on a shelf of differently coloured boxes: the classical routes refuse this scene. */
function busyScene(): { width: number; height: number; rgba: Uint8Array } {
  const rgba = new Uint8Array(W * H * 4);
  const palette = [[200, 60, 40], [40, 140, 200], [230, 200, 60], [60, 170, 90], [150, 80, 170], [240, 240, 235]];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const colour = inDisc(x, y) ? [20, 20, 25] : palette[(Math.floor(x / 32) + 3 * Math.floor(y / 26)) % palette.length]!;
    rgba.set([...colour, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, rgba };
}
function mask(on: (x: number, y: number) => boolean): string {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (on(x, y)) out[y * W + x] = 255;
  return Buffer.from(out).toString('base64');
}
const disc = mask((x, y) => inDisc(x, y));
/** A local SAM stand-in answering the subject noun with `subject` and the people/animal nouns with `excluded`. */
type ScoredMask = { alpha: string; score: number };
function segmenter(answers: { text?: ScoredMask[]; box?: ScoredMask[]; product?: ScoredMask[]; person?: string[] }) {
  const calls: MethodSamRequest[] = [];
  const port = { segment: vi.fn(async (request: MethodSamRequest): Promise<MethodSamResponse> => {
    calls.push(request);
    const masks = request.mode === 'interactive' ? answers.box ?? []
      : request.text === 'person' ? (answers.person ?? []).map(alpha => ({ alpha, score: 0.9 }))
      : request.text === 'product' ? answers.product ?? []
      : request.text === 'animal' ? [] : answers.text ?? [];
    return { masks: masks.map(entry => ({ alpha8Base64: entry.alpha, score: entry.score, scoreKind: request.mode === 'text' ? 'detector-confidence' : 'predicted-iou' })) } as unknown as MethodSamResponse;
  }) };
  return { port, calls };
}
async function promptedMethod(noun: string | null = 'jar') {
  const method = await localMethodFixture() as unknown as Record<string, unknown> & { artifact: Record<string, unknown> };
  method.artifact = { ...method.artifact, subjectPrompt: noun };
  return method;
}
const bytes = () => encodeRgba8Png({ width: W, height: H, data: busyScene().rgba });
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

describe('method subject from the local segmenter', () => {
  it('refuses a matte whose contour misses the photograph’s edges, a person, rival products and an unsure model', async () => {
    const shifted = mask((x, y) => inDisc(x - 12, y));
    const cases: [Parameters<typeof segmenter>[0], string, string][] = [
      [{ text: [{ alpha: shifted, score: 0.9 }], box: [{ alpha: shifted, score: 0.98 }] }, 'edge-disagreement', 'not-separated'],
      [{ text: [{ alpha: disc, score: 0.9 }], box: [{ alpha: disc, score: 0.98 }], person: [disc] }, 'person-or-animal', 'person-or-animal'],
      [{ text: [{ alpha: disc, score: 0.9 }, { alpha: mask((x, y) => inDisc(x, y, 340, 60, 50)), score: 0.85 }] }, 'more-than-one-product', 'not-separated'],
      [{ text: [{ alpha: disc, score: 0.5 }], box: [{ alpha: disc, score: 0.9 }] }, 'model-unsure', 'not-separated'],
      [{ text: [] }, 'subject-prompt-not-found', 'not-separated'],
    ];
    for (const [answers, reason, failure] of cases) {
      const result = await prepareCatalogueMethod({ method: await promptedMethod(), bytes: bytes(), subject: { segmenter: segmenter(answers).port }, subjectOverride: 'jar' });
      expect(result.status, reason).toBe('needs-check');
      expect(result.receipt.failures.join(), reason).toContain(failure);
      const admission = 'subjectAdmission' in result.receipt ? result.receipt.subjectAdmission : undefined;
      expect(admission?.attempts.map(attempt => attempt.reason), reason).toContain(reason);
    }
  });
});

describe('agent-supplied mattes on the method CLI', () => {
  async function run(matte: Uint8Array) {
    const root = await mkdtemp(join(tmpdir(), 'method-mattes-')); roots.push(root);
    const input = join(root, 'in'), mattes = join(root, 'mattes'); await mkdir(input); await mkdir(mattes);
    const source = bytes(); await writeFile(join(input, 'shelf.png'), source);
    const rgba = new Uint8Array(W * H * 4); for (let i = 0; i < W * H; i++) rgba.set([matte[i]!, matte[i]!, matte[i]!, 255], i * 4);
    await writeFile(join(mattes, createHash('sha256').update(source).digest('hex') + '.png'), encodeRgba8Png({ width: W, height: H, data: rgba }));
    const receipt = await runMethodFiles({ method: await promptedMethod(null), input, out: join(root, 'out'), mattes });
    expect(await readFile(join(input, 'shelf.png'))).toEqual(Buffer.from(source));
    return receipt;
  }
  it('admits a digest-bound matte that passes the checks and refuses one that touches the frame', async () => {
    const good = await run(Buffer.from(disc, 'base64'));
    expect(good).toMatchObject({ written: 1, rows: [{ execution: { subject: { route: 'supplied-matte' } } }] });
    const cropped = await run(Buffer.from(mask((x, y) => inDisc(x, y) || x < 30), 'base64'));
    expect(cropped).toMatchObject({ written: 0, rows: [{ status: 'needs-check', failures: [expect.stringContaining('supplied-matte')] }] });
  });
});

describe('localMethod.releaseMinimum', () => {
  const squarePhoto = (edge: number, product: number) => {
    const data = new Uint8Array(edge * edge * 4).fill(255);
    const start = (edge - product) / 2;
    for (let y = start; y < start + product; y++) {
      for (let x = start; x < start + product; x++) data.set([70, 90, 110, 255], 4 * (y * edge + x));
    }
    return encodeRgba8Png({ width: edge, height: edge, data });
  };
  const look1200 = async () => (await handBuiltMethodVersion({
    ...HAND_BUILT_DEFAULTS, name: 'Square studio 1200', request: '', size: { width: 1200, height: 1200 }, margin: 0.075,
  })).definition;

  describe('catalogue release minimum for a smaller frame', () => {
    afterEach(() => vi.restoreAllMocks());

    it('releases a photo whose smaller frame would be under 1000 px on the Look frame at native scale when the product fills it', async () => {
      const method = await look1200();
      const bytes = squarePhoto(900, 720);
      const strict = await prepareCatalogueMethod({ method, bytes });
      expect(strict).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'], keepSizeEligible: true } });
      const run = vi.spyOn(runner, 'runLocalMethod');
      const release = await prepareCatalogueMethod({ method, bytes, allowSmaller: true, catalogueRelease: true });
      expect(run).toHaveBeenCalledTimes(2);
      expect(release).toMatchObject({
        status: 'checks-passed',
        framingFallback: { kind: 'limited-enlargement' },
        // 1.42x needed at 1200 px, 1.25x allowed: a 1060 px frame shows the product at its full share.
        candidate: { width: 1060, height: 1060 },
      });
      if (release.status !== 'checks-passed') throw new Error('Missing candidate.');
      // HAND_BUILT_DEFAULTS sets no limit, so the Look's default of 1.25x applies.
      expect(release.candidate.transform.scale).toBeGreaterThan(1.23);
      expect(release.candidate.transform.scale).toBeLessThanOrEqual(1.25);
    });

    it('still gives method run --allow-smaller (not a release) the smaller frame below 1000 px', async () => {
      const method = await look1200();
      const result = await prepareCatalogueMethod({ method, bytes: squarePhoto(900, 720), allowSmaller: true });
      expect(result).toMatchObject({ status: 'checks-passed', framingFallback: { kind: 'smaller-frame' }, candidate: { width: 900, height: 900 } });
    });

    it('releases on a smaller frame whose shorter edge is exactly 1000 px', async () => {
      const method = await look1200();
      const result = await prepareCatalogueMethod({ method, bytes: squarePhoto(1000, 800), allowSmaller: true, catalogueRelease: true });
      expect(result).toMatchObject({ status: 'checks-passed', framingFallback: { kind: 'smaller-frame' }, candidate: { width: 1000, height: 1000 } });
    });
  });

  describe('catalogue release of a product just past the enlargement limit', () => {
    afterEach(() => vi.restoreAllMocks());
    // The release's fallback Look and its compiled program, as `runMethodFiles` hands them to a worker. Logos are kept: a
    // folder with no learned logo ends on the keep Look anyway, but that retry drops the program this must exercise.
    const releaseWork = async (product: number, extra: { maxEnlargement?: number; catalogueRelease?: boolean; baseline?: number } = {}) => {
      const { definition: method } = await handBuiltMethodVersion({ name: 'Catalogue fallback', request: '', size: { width: 1000, height: 1000 },
        background: '#ffffff', margin: 0.075, shadow: 'keep', maxEnlargement: extra.maxEnlargement ?? 1.5, logos: { policy: 'keep' } });
      if (method.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
      const parameters = { margin: 0.075 };
      return { method, parameters, bytes: squarePhoto(1000, product), allowSmaller: true, captureProgram: true,
        ...(extra.catalogueRelease === false ? {} : { catalogueRelease: true }),
        ...(extra.baseline !== undefined ? { baseline: extra.baseline } : {}),
        roleProgram: compileMethodV6ToRoleProgram(method, { parameters }) };
    };

    it.each([
      { product: 566, fallback: undefined, scale: 1.496 },
      { product: 560, fallback: 'limited-enlargement', scale: 1.48 },
      { product: 540, fallback: 'limited-enlargement', scale: 1.48 },
      { product: 430, fallback: 'limited-enlargement', scale: 1.47 },
    ])('releases a $product px product near the size of its neighbours', async ({ product, fallback, scale }) => {
      const result = await executeMethodWork(await releaseWork(product));
      expect(result.receipt.failures).toEqual([]);
      expect(result.status).toBe('checks-passed');
      expect(result.fallback).toBe(fallback);
      const placed = result.captured!.scale;
      expect(placed).toBeGreaterThan(scale);
      expect(placed).toBeLessThanOrEqual(1.5);
      // The outline's soft edge adds a few pixels to the span.
      if (fallback) expect(Math.abs(result.outputFill! - product * placed / 1000)).toBeLessThan(0.01);
      expect(result.outputs).toHaveLength(2);
    }, 180_000);

    it.each([420, 300, 200])('finishes a %i px product, which needs over twice its size, at the limit', async product => {
      const result = await executeMethodWork(await releaseWork(product));
      expect(result).toMatchObject({ status: 'checks-passed', fallback: 'limited-enlargement' });
      expect(result.captured!.scale).toBeGreaterThan(1.46);
      expect(result.captured!.scale).toBeLessThanOrEqual(1.5);
    }, 180_000);

    it('enlarges to the limit under a keep-size Look, whose refusal records no needed size', async () => {
      const work = await releaseWork(560);
      for (const keepSizeMinFill of [0.9, 0.5]) {
        const method = { ...work.method, artifact: { ...work.method.artifact, whenTooSmall: 'keep-size' as const, keepSizeMinFill } };
        const result = await executeMethodWork({ ...work, method });
        expect(result).toMatchObject({ status: 'checks-passed', fallback: 'limited-enlargement' });
        expect(result.captured!.scale).toBeGreaterThan(1.46);
      }
    }, 180_000);

    it.each([
      { name: 'the Look allows no enlargement', extra: { maxEnlargement: 1 } },
      { name: 'the run aligns ground lines', extra: { baseline: 0.9 } },
      { name: 'the run is not a release', extra: { catalogueRelease: false } },
    ])('keeps the native-scale answer when $name', async ({ extra }) => {
      const result = await executeMethodWork(await releaseWork(560, extra));
      expect(result).toMatchObject({ status: 'checks-passed', fallback: 'keep-size', captured: { scale: 1 } });
    }, 180_000);
  });
});

describe('projectPhotoPeople.generated', () => {
// Generated (not shop) photos at half size: five people-free products and two photos of a person.
const FIXTURES = new URL('../../src/ui/canvas/segmentation-lazy/__fixtures__/generated-products/', import.meta.url);
let loaded = null as Promise<{ module: LiteRtNodeModule; model: LiteRtNodeCompiledModel }> | null;
const model = () => loaded ??= (async () => {
  const module = await loadLiteRtInNode();
  const bytes = new Uint8Array(readFileSync(new URL('../../src/assets/models/selfie_multiclass_256x256.tflite', import.meta.url)));
  return { module, model: await module.loadAndCompile(bytes, { accelerator: 'wasm' }) };
})();
afterAll(async () => { (await loaded)?.model.delete(); });

async function evidence(name: string) {
  const image = jpeg.decode(readFileSync(new URL(`${name}.jpg`, FIXTURES)), { useTArray: true });
  const { width, height } = image;
  const rgba = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  const { module, model: compiled } = await model();
  const { input, preprocess } = preprocessRgba8ForLocalSegmentation(rgba, width, height);
  const tensor = new module.Tensor(input, [1, 256, 256, 3]);
  const outputs = await compiled.run(tensor).finally(() => tensor.delete());
  try {
    const logits = await outputs[0]!.data() as Float32Array;
    const binding = { source: {}, document: {}, documentId: 'generated', revision: 0, generation: 0, sourceDigest: await sha256Bytes(rgba), width, height };
    const person = readLocalSegmentationSelectionCandidateAlpha8(await createLocalSegmentationSelectionCandidate({
      binding, rgba, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess, logits }));
    const face = deriveFaceConfidenceGridFromLogitsV1(logits, preprocess);
    return { width, height, face, person, product: plainBackgroundCutout({ width, height, data: rgba }) };
  } finally { outputs.forEach(output => output.delete()); }
}

describe('project photo people check on generated photos', () => {
  it.each(['w03-sneaker', 'w05-bottle', 'w06-backpack', 'w10-two-bottles'])('releases the people-free product %s', async name => {
    const e = await evidence(name);
    expect(e.face).toBeNull();
    // The bug: the body-outline matte marks part of the product, so "any matte pixel" held it.
    expect(e.person?.some(v => v >= 128)).toBe(true);
    expect(personMatteShareV1(e.person)).toBeLessThan(PERSON_MATTE_HOLD_SHARE_V1);
    expect(projectPhotoPeopleV1(e)).toBe('clear');
  }, 180_000);
});

// Review round 1 (fable): a plain border around a real person must not turn their face into a "product mark".
function padFrame(src: Uint8Array, w: number, h: number, px: number, py: number, bg: number) {
  const W = w + 2 * px, H = h + 2 * py, out = new Uint8Array(W * H * 4).fill(bg);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  for (let y = 0; y < h; y += 1) out.set(src.subarray(y * w * 4, (y + 1) * w * 4), ((y + py) * W + px) * 4);
  return { rgba: out, width: W, height: H };
}
async function evidenceOf(rgba: Uint8Array, width: number, height: number) {
  const { module, model: compiled } = await model();
  const { input, preprocess } = preprocessRgba8ForLocalSegmentation(rgba, width, height);
  const tensor = new module.Tensor(input, [1, 256, 256, 3]);
  const outputs = await compiled.run(tensor).finally(() => tensor.delete());
  try {
    const logits = await outputs[0]!.data() as Float32Array;
    const binding = { source: {}, document: {}, documentId: 'generated', revision: 0, generation: 0, sourceDigest: await sha256Bytes(rgba), width, height };
    let person: Uint8Array | null = null;
    try {
      person = readLocalSegmentationSelectionCandidateAlpha8(await createLocalSegmentationSelectionCandidate({
        binding, rgba, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess, logits }));
    } catch { person = null; }
    const face = deriveFaceConfidenceGridFromLogitsV1(logits, preprocess);
    return { width, height, face, person, product: plainBackgroundCutout({ width, height, data: rgba }) };
  } finally { outputs.forEach(output => output.delete()); }
}

describe('project photo people check on bordered photos of a person', () => {
  it('holds w08 and w09 with plain borders, bars and extended backdrops', async () => {
    const released: string[] = [];
    for (const name of ['w08-person-tote', 'w09-person-headphones']) {
      const image = jpeg.decode(readFileSync(new URL(`${name}.jpg`, FIXTURES)), { useTArray: true });
      const rgba = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
      for (const [px, py, bg] of [[0, 72, 255], [0, 72, 250], [0, 72, 245], [0, 20, 255], [29, 22, 255], [58, 43, 255], [0, 72, 0], [15, 11, 255], [88, 66, 255]] as const) {
        const framed = padFrame(rgba, image.width, image.height, px, py, bg);
        const e = await evidenceOf(framed.rgba, framed.width, framed.height);
        const verdict = projectPhotoPeopleV1(e);
        if (verdict !== 'detected') released.push(`${name} pad=${px},${py},${bg} face=${e.face ? 'yes' : 'no'} share=${personMatteShareV1(e.person).toFixed(3)}`);
      }
    }
    expect(released).toEqual([]);
  }, 300_000);
});
});
