import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi, afterAll } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import {
  assessSubjectMatte,
  deriveClassicalSubject,
  LOCAL_OBJECT_ROUTE,
} from '@/lib/automation/generalImage/methodLocalSubject';
import { catalogueSubjectMask, catalogueSubjectPhoto, insetBottle, matchingShoes, shelfProducts } from '@/test/localMethodSamFixture';
import { refineSamSubjectByBox } from '@/lib/automation/generalImage/methodLocalSam';
import { localMethodFixture } from '@/test/localMethodFixture';
import type { MethodSamRequest, MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { prepareCatalogueMethod, CATALOGUE_RELEASE_MIN_EDGE } from './localMethod';
import { runMethodFiles, runRoleProgramMethodFiles } from './methodRun';
import { executeMethodWork } from './methodWorker';
import { compileMethodV6ToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { METHOD_SAM_VERSION } from '@/lib/automation/generalImage/methodSamProtocol';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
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
  it('the classical routes refuse the busy fixture', () => {
    expect(deriveClassicalSubject(busyScene()).evidence).toMatchObject({ route: 'busy-scene', reason: 'not-separated' });
  });
  it('identifies a person in an already-held room scene without replacing the subject refusal', async () => {
    const { port, calls } = segmenter({ text: [{ alpha: disc, score: 0.9 }], person: [disc] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod(), bytes: bytes(), subject: { segmenter: port } });
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures.join()).toContain('person-or-animal');
    expect(calls.some(call => call.mode === 'text' && call.text === 'person')).toBe(true);
    expect(result).toHaveProperty('holdReason', 'room-scene:lifestyle-source');
  });
  it('does not label a studio product as lifestyle, even when held for the requested size', async () => {
    const scene = busyScene();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!inDisc(x, y)) scene.rgba.set([255, 255, 255, 255], (y * W + x) * 4);
    }
    const method = await localMethodFixture();
    Object.assign(method.artifact.targetProfile, { width: 1000, height: 1000 });
    const { port } = segmenter({ person: [disc] });
    const result = await prepareCatalogueMethod({
      method, bytes: encodeRgba8Png({ ...scene, data: scene.rgba }), subject: { segmenter: port },
    });
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures).toContain('source-enlargement-required');
    expect(result).not.toHaveProperty('holdReason');
    expect(port.segment).not.toHaveBeenCalled();
  });
  it('does not let a confident generic detection choose a product on a busy background', async () => {
    const { port } = segmenter({ product: [{ alpha: disc, score: 0.99 }], box: [{ alpha: disc, score: 0.98 }] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod(null), bytes: bytes(), subject: { segmenter: port } });
    expect(result.status).toBe('needs-check');
    expect(result).not.toHaveProperty('candidate');
    expect(result).not.toHaveProperty('draft');
    expect(port.segment).not.toHaveBeenCalled();
  });
  it.each([{ saved: 'product' }, { saved: 'jar', override: 'object' }])('requires real contrast support for a generic noun (%j)', async ({ saved, override }) => {
    const { port } = segmenter({ product: [{ alpha: disc, score: 0.99 }], text: [{ alpha: disc, score: 0.99 }] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod(saved), bytes: bytes(), subjectOverride: override, subject: { segmenter: port } });
    expect(result.status).toBe('needs-check');
    expect(port.segment).not.toHaveBeenCalled();
  });
  it('uses the saved noun on a busy background without trying unrelated generic nouns', async () => {
    const saved = segmenter({ text: [{ alpha: disc, score: 0.9 }] });
    const method = await promptedMethod();
    expect((await prepareCatalogueMethod({ method, bytes: bytes(), subject: { segmenter: saved.port } })).status).toBe('checks-passed');
    const missing = segmenter({ product: [{ alpha: disc, score: 0.99 }] });
    const result = await prepareCatalogueMethod({ method, bytes: bytes(), subject: { segmenter: missing.port } });
    expect(result.status).toBe('needs-check');
    expect(missing.calls.map(c => c.mode === 'text' ? c.text : 'box')).toEqual(['person', 'animal', 'jar']);
  });
  it('admits a per-photo selection that passes the independent checks and records its route', async () => {
    const { port, calls } = segmenter({ text: [{ alpha: disc, score: 0.9 }], box: [{ alpha: disc, score: 0.98 }] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod(), bytes: bytes(), subject: { segmenter: port }, subjectOverride: 'jar' });
    expect(result.status).toBe('checks-passed');
    expect(result.receipt).toMatchObject({ subject: { route: 'sam31-box' }, subjectAdmission: { route: 'sam31-box' } });
    expect(calls.map(c => c.mode === 'text' ? c.text : 'box')).toEqual(['person', 'animal', 'jar', 'box']);
  });
  it('keeps a SAM matte touching the frame as needs-check', async () => {
    const touching = mask((x, y) => inDisc(x, y) || (y > 150 && y < 170 && x < CX));
    const { port } = segmenter({ text: [{ alpha: touching, score: 0.9 }], box: [{ alpha: touching, score: 0.98 }] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod(), bytes: bytes(), subject: { segmenter: port }, subjectOverride: 'jar' });
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures.join()).toContain('cropped-at-source-frame');
  });
  it('anchors a named clipped product and restores a closely matching source contour only when opted in', async () => {
    const outline = (x: number, y: number) => (x >= 127 && x <= 273 && y >= 90 && y <= 260)
      || (x >= 153 && x <= 247 && y >= 200);
    const clipped = catalogueSubjectMask(outline);
    const source = catalogueSubjectPhoto([clipped]);
    for (let i = 0; i < clipped.length; i++) {
      const value = clipped[i] ? 125 : 50;
      source.rgba.set([value, value, value, 255], i * 4);
    }
    expect(deriveClassicalSubject(source, true).evidence).toMatchObject({ route: 'contrast', reason: 'cropped-at-source-frame' });
    const sourceBytes = encodeRgba8Png({ ...source, data: source.rgba });
    const shaved = mask((x, y) => outline(x, y) && !(x === 247 && y > 260));
    const { port } = segmenter({ text: [{ alpha: shaved, score: 0.99 }] });
    const method = await localMethodFixture();
    const input = { method, bytes: sourceBytes, subject: { segmenter: port } };
    expect((await prepareCatalogueMethod({ ...input, subjectOverride: 'bottle' })).receipt.failures).toContain('cropped-at-source-frame');
    Object.assign(method.artifact.helpers.find(helper => helper.op === 'frame-subject')!, { edgeClipped: 'anchor-flush' });
    expect((await prepareCatalogueMethod(input)).receipt.failures).toContain('cropped-at-source-frame');
    expect(port.segment).not.toHaveBeenCalled();
    expect(await prepareCatalogueMethod({ ...input, subjectOverride: 'bottle' })).toMatchObject({
      status: 'checks-passed',
      receipt: { subjectAdmission: { route: 'sam31-text+source-contour', classicalReason: 'cropped-at-source-frame' } },
      candidate: { transform: { placedBox: { bottom: 120 } } },
    });
  });
  it('keeps a split SAM matte as needs-check', async () => {
    const split = mask((x, y) => inDisc(x, y, 120, 160, 50) || inDisc(x, y, 290, 160, 50));
    const { port } = segmenter({ text: [{ alpha: split, score: 0.9 }], box: [{ alpha: split, score: 0.98 }] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod(), bytes: bytes(), subject: { segmenter: port }, subjectOverride: 'jar' });
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures.join()).toContain('split-subject');
  });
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
  it('admits both parts of a matching pair without a saved noun and refuses a partial mask', async () => {
    const source = catalogueSubjectPhoto(matchingShoes);
    expect(deriveClassicalSubject(source).evidence).toMatchObject({ reason: 'not-separated', route: 'contrast' });
    const sourceBytes = encodeRgba8Png({ ...source, data: source.rgba });
    const method = await localMethodFixture();
    const text = matchingShoes.map((alpha, i) => ({ alpha: Buffer.from(alpha).toString('base64'), score: i ? 0.74 : 0.95 }));
    const pair = segmenter({ text });
    const admitted = await prepareCatalogueMethod({ method, bytes: sourceBytes, subject: { segmenter: pair.port } });
    expect(admitted.status).toBe('checks-passed');
    expect(admitted.receipt).toMatchObject({ subject: { route: 'sam31-text', borderContact: 0 } });
    const partial = await prepareCatalogueMethod({ method, bytes: sourceBytes, subject: { segmenter: segmenter({ text: text.slice(0, 1) }).port } });
    expect(partial.status).toBe('needs-check');
    expect(partial.receipt.failures.join()).toContain('contradicts-classical-mask');
  });

  it('refuses a pair missing a visible attachment even when the whole-mask IoU passes', () => {
    const attachment = catalogueSubjectMask((x, y) => x >= 152 && x < 200 && y >= 143 && y < 203);
    const source = catalogueSubjectPhoto([...matchingShoes, attachment]);
    const pair = matchingShoes[0]!.map((value, i) => Math.max(value, matchingShoes[1]![i]!));
    const classical = pair.map((value, i) => Math.max(value, attachment[i]!));
    const result = assessSubjectMatte({ ...source, data: source.rgba }, pair, {
      pieces: 2, pair: true, classical, modelScore: { kind: 'text', value: 0.9 },
    });
    expect(result.measures.classicalOverlap).toBeGreaterThan(0.75);
    expect(result.reason).toBe('incomplete-pair');
  });

  it('does not use generic model prompts to choose from a three-product shelf', async () => {
    const source = catalogueSubjectPhoto(shelfProducts);
    expect(deriveClassicalSubject(source).evidence.reason).toBe('more-than-one-product');
    const { port } = segmenter({ text: [{ alpha: Buffer.from(shelfProducts[1]!).toString('base64'), score: 0.99 }] });
    const result = await prepareCatalogueMethod({ method: await promptedMethod('jar'), bytes: encodeRgba8Png({ ...source, data: source.rgba }), subject: { segmenter: port } });
    expect(result.receipt.failures.join()).toContain('more-than-one-product');
    expect(port.segment).not.toHaveBeenCalled();
  });

  it('keeps the box refinement for a bottle 1.5% inside the frame off the outer ring', async () => {
    const bleed = catalogueSubjectMask((x, y) => !!insetBottle[y * W + x] || (y < 5 && x >= 153 && x < 247));
    const refine = vi.fn(async () => [{ mask: bleed, score: 0.99 }, { mask: insetBottle, score: 0.98 }]);
    const answer = await refineSamSubjectByBox({ mask: insetBottle, score: 0.96 }, { width: W, height: H }, refine);
    expect(refine).toHaveBeenCalledWith(expect.objectContaining({ box: [[expect.any(Number), 2 / H], expect.any(Array)],
      background: [expect.any(Array), expect.any(Array), expect.any(Array), expect.any(Array)] }));
    expect(answer?.score).toBe(0.98);
    expect(answer?.mask.subarray(0, W).some(Boolean)).toBe(false);
  });
});

describe('subject noun in the stored method', () => {
  it('accepts a product noun, drops null without changing the digest, and refuses people and animals', async () => {
    const plain = parseStoredGeneralImageMethodDefinition(await localMethodFixture());
    const nulled = parseStoredGeneralImageMethodDefinition(await promptedMethod(null));
    expect(plain && nulled && await digestGeneralImageMethodDefinition(nulled)).toBe(plain && await digestGeneralImageMethodDefinition(plain));
    expect(parseStoredGeneralImageMethodDefinition(await promptedMethod('glass bottle'))).toMatchObject({ artifact: { subjectPrompt: 'glass bottle' } });
    for (const noun of ['dog', 'woman', 'Cat', 'bottle; rm', ' jar']) expect(parseStoredGeneralImageMethodDefinition(await promptedMethod(noun)), noun).toBeNull();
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
  it('uses admitted digest-bound mattes in the role program and reports invalid mattes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'role-method-mattes-')); roots.push(root);
    const input = join(root, 'in'), mattes = join(root, 'mattes'); await mkdir(input); await mkdir(mattes);
    const source = bytes(); await writeFile(join(input, 'shelf.png'), source);
    const mattePath = join(mattes, createHash('sha256').update(source).digest('hex') + '.png');
    const writeMatte = async (matte: Uint8Array) => {
      const rgba = new Uint8Array(W * H * 4);
      for (let i = 0; i < W * H; i++) rgba.set([matte[i]!, matte[i]!, matte[i]!, 255], i * 4);
      await writeFile(mattePath, encodeRgba8Png({ width: W, height: H, data: rgba }));
    };
    const method = await promptedMethod(null);
    await writeMatte(Buffer.from(disc, 'base64'));
    const good = await runRoleProgramMethodFiles({ method, input, out: join(root, 'good'), mattes });
    expect(good?.failedInputs).toEqual([]);
    expect(good?.photos[0]?.program.reframe?.kind).toBe('frame');
    expect(good?.photos[0]?.measurement.subjectFound).toBe(true);
    await writeMatte(Buffer.from(mask((x, y) => inDisc(x, y) || x < 30), 'base64'));
    const bad = await runRoleProgramMethodFiles({ method, input, out: join(root, 'bad'), mattes });
    expect(bad?.photos).toHaveLength(0);
    expect(bad?.failedInputs).toEqual([{ photo: 'shelf.png', reason: expect.stringContaining('supplied-matte') }]);
  });
});

describe('localMethodObject', () => {
  const W = 400, H = 320;
  const inProduct = (x: number, y: number) => (x - 200) ** 2 / 90 ** 2 + (y - 160) ** 2 / 110 ** 2 <= 1;
  /** A near-black product on dark checked cloth, which the classical routes refuse as not separated. */
  function darkOnDarkCloth() {
    const data = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const cloth = ((x >> 3) + (y >> 3)) % 2 ? 50 : 30;
      data.set(inProduct(x, y) ? [12, 12, 14, 255] : [cloth, cloth - 4, cloth + 6, 255], (y * W + x) * 4);
    }
    return encodeRgba8Png({ width: W, height: H, data });
  }
  function objectModel(): LocalObjectModelPorts {
    const size = SALIENT_OBJECT_MODEL.size;
    return {
      segmentObject: vi.fn(async () => ({ width: size, height: size, alpha: Uint8Array.from({ length: size * size }, (_, i) => inProduct(((i % size) + 0.5) * W / size, (Math.floor(i / size) + 0.5) * H / size) ? 255 : 0) })),
      segmentPeople: vi.fn(async () => null),
    };
  }
  async function nounMethod(noun: string | null) {
    const method = await localMethodFixture() as unknown as Record<string, unknown> & { artifact: Record<string, unknown> };
    method.artifact = { ...method.artifact, subjectPrompt: noun };
    return method;
  }

  describe('command-line methods with the on-device object model and no SAM worker', () => {
    it('a dark-on-dark product passes through the object model and the receipt names the route', async () => {
      const bytes = darkOnDarkCloth();
      expect((await prepareCatalogueMethod({ method: await localMethodFixture(), bytes, subject: {} })).status).toBe('needs-check');
      const model = objectModel();
      const result = await prepareCatalogueMethod({ method: await localMethodFixture(), bytes, subject: { objectModel: model } });
      expect(result.status).toBe('checks-passed');
      expect(result.receipt).toMatchObject({ subject: { route: LOCAL_OBJECT_ROUTE }, subjectAdmission: { route: LOCAL_OBJECT_ROUTE, classicalReason: 'not-separated' } });
      expect(model.segmentObject).toHaveBeenCalledOnce();
    });

    it('runs IS-Net after an unavailable SAM attempt', async () => {
      const model = objectModel();
      const segmenter = { segment: vi.fn(async () => { throw new Error('offline'); }) };
      const result = await prepareCatalogueMethod({ method: await nounMethod('jar'), bytes: darkOnDarkCloth(), subject: { objectModel: model, segmenter } });
      expect(result.status).toBe('checks-passed');
      expect(segmenter.segment).toHaveBeenCalledOnce();
      expect(model.segmentObject).toHaveBeenCalledOnce();
      expect(result.receipt).toMatchObject({ subjectAdmission: { route: LOCAL_OBJECT_ROUTE, attempts: [
        { route: 'sam31-text', reason: 'local-segmenter-unavailable' },
        { route: LOCAL_OBJECT_ROUTE, reason: null },
      ] } });
    });

    it.each(['admitted', 'excluded', 'low-score-excluded'])('keeps the SAM decision when its subject is %s', async verdict => {
      const model = objectModel();
      const alpha8Base64 = Buffer.from(Uint8Array.from({ length: W * H }, (_, i) => inProduct(i % W, Math.floor(i / W)) ? 255 : 0)).toString('base64');
      const segmenter = { segment: vi.fn(async (request: MethodSamRequest): Promise<MethodSamResponse> => {
        const masks = request.mode === 'interactive' || request.text === 'jar' || (verdict !== 'admitted' && request.text === 'animal')
          ? [{ alpha8Base64, score: verdict === 'low-score-excluded' ? 0.7 : 0.98,
            scoreKind: request.mode === 'interactive' ? 'predicted-iou' as const : 'detector-confidence' as const }]
          : [];
        return { version: METHOD_SAM_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256,
          width: request.source.width, height: request.source.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
          backend: 'mps', mode: request.mode, masks, detectedCount: masks.length, hasMore: false, elapsedMs: { encode: 0, decode: 0 } };
      }) };
      const result = await prepareCatalogueMethod({ method: await nounMethod('jar'), bytes: darkOnDarkCloth(), subject: { objectModel: model, segmenter } });
      expect(model.segmentObject).not.toHaveBeenCalled();
      if (verdict !== 'admitted') {
        expect(result.status).toBe('needs-check');
        expect(result.receipt.failures.join()).toContain('person-or-animal');
      } else {
        expect(result.status).toBe('checks-passed');
        expect(result.receipt).toMatchObject({ subject: { route: 'sam31-box' } });
      }
    });

    it('does not ask either model once a classical matte is admitted', async () => {
      const data = new Uint8Array(W * H * 4);
      for (let i = 0; i < W * H; i++) data.set([12, 12, 14, inProduct(i % W, Math.floor(i / W)) ? 255 : 0], i * 4);
      const bytes = encodeRgba8Png({ width: W, height: H, data });
      const model = objectModel();
      const segmenter = { segment: vi.fn(async () => { throw new Error('unexpected SAM call'); }) };
      const result = await prepareCatalogueMethod({ method: await nounMethod('jar'), bytes, subject: { objectModel: model, segmenter } });
      expect(result.status).toBe('checks-passed');
      expect(result.receipt).toMatchObject({ subject: { route: 'source-alpha' } });
      expect(segmenter.segment).not.toHaveBeenCalled();
      expect(model.segmentObject).not.toHaveBeenCalled();
    });

    it('keeps an admitted opaque classical matte even when the map names a subject', async () => {
      const data = new Uint8Array(W * H * 4);
      for (let i = 0; i < W * H; i++) data.set(inProduct(i % W, Math.floor(i / W)) ? [12, 12, 14, 255] : [255, 255, 255, 255], i * 4);
      const bytes = encodeRgba8Png({ width: W, height: H, data });
      const model = objectModel();
      const segmenter = { segment: vi.fn(async () => { throw new Error('unexpected SAM call'); }) };
      const result = await prepareCatalogueMethod({ method: await nounMethod('jar'), bytes, subjectOverride: 'bottle', subject: { objectModel: model, segmenter } });
      expect(result.status).toBe('checks-passed');
      expect(result.receipt).toMatchObject({ subjectAdmission: { route: 'plain-background', attempts: [] } });
      expect(segmenter.segment).not.toHaveBeenCalled();
      expect(model.segmentObject).not.toHaveBeenCalled();
    });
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
    it('is the 1000 px marketplace zoom minimum', () => expect(CATALOGUE_RELEASE_MIN_EDGE).toBe(1000));

    it('finishes a small product on the smallest frame a release allows, enlarged to the limit', async () => {
      const method = await look1200();
      const bytes = squarePhoto(900, 400);
      const strict = await prepareCatalogueMethod({ method, bytes });
      expect(strict).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'], keepSizeEligible: false } });
      const release = await prepareCatalogueMethod({ method, bytes, allowSmaller: true, catalogueRelease: true });
      expect(release).toMatchObject({ status: 'checks-passed', framingFallback: { kind: 'limited-enlargement' }, candidate: { width: 1000, height: 1000 } });
      if (release.status !== 'checks-passed') throw new Error('Missing candidate.');
      expect(release.candidate.transform.scale).toBeGreaterThan(1.23);
      expect(release.candidate.transform.scale).toBeLessThanOrEqual(1.25);
    });

    it('keeps a product well past the limit at the share the Look asks for by cutting the frame, never under 1000 px', async () => {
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
    }, 120_000);

    it.each([420, 300, 200])('finishes a %i px product, which needs over twice its size, at the limit', async product => {
      const result = await executeMethodWork(await releaseWork(product));
      expect(result).toMatchObject({ status: 'checks-passed', fallback: 'limited-enlargement' });
      expect(result.captured!.scale).toBeGreaterThan(1.46);
      expect(result.captured!.scale).toBeLessThanOrEqual(1.5);
    }, 120_000);

    it('enlarges to the limit under a keep-size Look, whose refusal records no needed size', async () => {
      const work = await releaseWork(560);
      for (const keepSizeMinFill of [0.9, 0.5]) {
        const method = { ...work.method, artifact: { ...work.method.artifact, whenTooSmall: 'keep-size' as const, keepSizeMinFill } };
        const result = await executeMethodWork({ ...work, method });
        expect(result).toMatchObject({ status: 'checks-passed', fallback: 'limited-enlargement' });
        expect(result.captured!.scale).toBeGreaterThan(1.46);
      }
    }, 120_000);

    it.each([
      { name: 'the Look allows no enlargement', extra: { maxEnlargement: 1 } },
      { name: 'the run aligns ground lines', extra: { baseline: 0.9 } },
      { name: 'the run is not a release', extra: { catalogueRelease: false } },
    ])('keeps the native-scale answer when $name', async ({ extra }) => {
      const result = await executeMethodWork(await releaseWork(560, extra));
      expect(result).toMatchObject({ status: 'checks-passed', fallback: 'keep-size', captured: { scale: 1 } });
    }, 120_000);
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
  }, 60_000);
  it('releases the lamp', async () => { expect(projectPhotoPeopleV1(await evidence('w07-lamp'))).toBe('clear'); }, 60_000);
  it.each(['w08-person-tote', 'w09-person-headphones'])('holds the real person in %s', async name => {
    const e = await evidence(name);
    expect(e.face).not.toBeNull();
    expect(projectPhotoPeopleV1(e)).toBe('detected');
  }, 60_000);
  it('holds a faceless photo whose body-outline matte covers a large share', () => {
    const width = 10, height = 10, person = new Uint8Array(100).fill(255, 0, 40);
    expect(projectPhotoPeopleV1({ width, height, face: null, person, product: null })).toBe('detected');
    expect(projectPhotoPeopleV1({ width, height, face: null, person: person.fill(0, 30), product: null })).toBe('clear');
  });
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
