import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { assessSubjectMatte, deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import { catalogueSubjectMask, catalogueSubjectPhoto, insetBottle, matchingShoes, shelfProducts } from '@/test/localMethodSamFixture';
import { refineSamSubjectByBox } from '@/lib/automation/generalImage/methodLocalSam';
import { localMethodFixture } from '@/test/localMethodFixture';
import type { MethodSamRequest, MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { prepareCatalogueMethod } from './localMethod';
import { runMethodFiles, runRoleProgramMethodFiles } from './methodRun';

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
