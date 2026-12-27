import { describe, expect, it, vi } from 'vitest';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
import { localMethodFixture } from '@/test/localMethodFixture';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { LOCAL_OBJECT_ROUTE } from './methodLocalSubject';
import { resolveMethodSubject, withCorroboratedPeople } from './methodLocalSam';
import { METHOD_SAM_VERSION, type MethodSamRequest, type MethodSamResponse } from './methodSamProtocol';

const W = 400, H = 320;
const inProduct = (x: number, y: number) => (x - 200) ** 2 / 90 ** 2 + (y - 160) ** 2 / 110 ** 2 <= 1;
/** A person-shaped block standing beside the product, touching it (a hand-held lifestyle shot). */
const inPerson = (x: number, y: number) => x >= 270 && x < 370 && y >= 40 && y < 290;

/** A near-black product on dark checked cloth: the classical routes refuse it as not separated. */
function darkOnDarkCloth() {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const cloth = ((x >> 3) + (y >> 3)) % 2 ? 50 : 30;
    rgba.set(inProduct(x, y) ? [12, 12, 14, 255] : [cloth, cloth - 4, cloth + 6, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, rgba };
}

const plane = (size: { width: number; height: number }, inside: (x: number, y: number) => boolean) =>
  Uint8Array.from({ length: size.width * size.height }, (_, i) =>
    inside(((i % size.width) + 0.5) * W / size.width, (Math.floor(i / size.width) + 0.5) * H / size.height) ? 255 : 0);

/**
 * The object model outlines `object`; the bundled person model answers `person` (null for none). The watch case: the
 * person model's "person" is the product itself.
 */
function objectModel(object: (x: number, y: number) => boolean, person: ((x: number, y: number) => boolean) | null): LocalObjectModelPorts {
  const size = SALIENT_OBJECT_MODEL.size;
  return {
    segmentObject: vi.fn(async () => ({ width: size, height: size, alpha: plane({ width: size, height: size }, object) })),
    segmentPeople: vi.fn(async working => person && plane(working, person)),
  };
}

type Answer = { inside: (x: number, y: number) => boolean; score: number }[];
/** A SAM 3.1 port answering person and animal prompts from `answers`; `hasMore` reports hidden extra detections. */
function sam(answers: Partial<Record<string, Answer>>, hasMore = false) {
  const asked: string[] = [];
  const segment = vi.fn(async (request: MethodSamRequest): Promise<MethodSamResponse> => {
    if (request.mode !== 'text') throw new Error('unexpected interactive request');
    asked.push(request.text);
    const masks = (answers[request.text] ?? []).map(answer => ({
      alpha8Base64: Buffer.from(plane(request.source, answer.inside)).toString('base64'),
      score: answer.score, scoreKind: 'detector-confidence' as const,
    }));
    const more = hasMore && masks.length > 0;
    return { version: METHOD_SAM_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256,
      width: request.source.width, height: request.source.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
      backend: 'mps', mode: request.mode, masks, detectedCount: masks.length + (more ? 1 : 0), hasMore: more, elapsedMs: { encode: 0, decode: 0 } };
  });
  return { port: { segment }, asked };
}

async function look(noun: string | null = null) {
  const stored = await localMethodFixture() as unknown as Record<string, unknown> & { artifact: Record<string, unknown> };
  const parsed = parseStoredGeneralImageMethodDefinition({ ...stored, artifact: { ...stored.artifact, subjectPrompt: noun } });
  if (parsed?.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
  return parsed.artifact;
}

describe('a person mask that is the product itself (gold-watch refusal)', () => {
  it('admits an animal figurine: an animal that is wholly a sculpture is the product', async () => {
    const model = objectModel(inProduct, inProduct);
    const animal: Answer = [{ inside: inProduct, score: 0.9 }];
    const run = async (answers: Parameters<typeof sam>[0]) =>
      (await resolveMethodSubject(await look(), darkOnDarkCloth(), { segmenter: sam(answers).port, getObjectModel: () => model })).evidence;
    expect((await run({ animal, sculpture: animal })).refusalReason).toBeUndefined();
    expect((await run({ animal })).refusalReason).toContain('person-or-animal');
    expect((await run({ animal, sculpture: animal, person: animal })).refusalReason).toContain('person-or-animal');
  });

  it('admits the product when the person mask lies on it and SAM 3.1 sees no person or animal', async () => {
    const model = objectModel(inProduct, inProduct);
    const { port, asked } = sam({});
    const { evidence, record } = await resolveMethodSubject(await look(), darkOnDarkCloth(), { segmenter: port, getObjectModel: () => model });
    expect(evidence.refusalReason).toBeUndefined();
    expect(evidence.alpha).toBeDefined();
    expect(record.route).toBe(LOCAL_OBJECT_ROUTE);
    expect(record.attempts.at(-1)).toMatchObject({ route: LOCAL_OBJECT_ROUTE, reason: null, measures: { excludedOverlap: 0 } });
    // Each excluded noun was asked once (the subject search and the veto share the answer); the person model ran.
    expect(asked.filter(noun => noun === 'person' || noun === 'animal')).toEqual(['person', 'animal']);
    expect(model.segmentPeople).toHaveBeenCalledOnce();
  });

  it('still refuses without SAM 3.1: the person model alone is not overruled (control)', async () => {
    const { evidence } = await resolveMethodSubject(await look(), darkOnDarkCloth(), { getObjectModel: () => objectModel(inProduct, inProduct) });
    expect(evidence.refusalReason).toBe('not-separated; person-or-animal');
  });

  it('still refuses when SAM 3.1 cannot answer (control)', async () => {
    const segment = vi.fn(async () => { throw new Error('offline'); });
    const { evidence } = await resolveMethodSubject(await look(), darkOnDarkCloth(), { segmenter: { segment }, getObjectModel: () => objectModel(inProduct, inProduct) });
    expect(evidence.alpha).toBeUndefined();
    expect(evidence.refusalReason).toContain('person-or-animal');
    expect(segment).toHaveBeenCalledOnce();
  });

  it('keeps refusing a lifestyle photo: SAM 3.1 confirms the person the matte swallowed', async () => {
    const both = (x: number, y: number) => inProduct(x, y) || inPerson(x, y);
    const { port, asked } = sam({ person: [{ inside: inPerson, score: 0.93 }] });
    const { evidence } = await resolveMethodSubject(await look(), darkOnDarkCloth(), { segmenter: port, getObjectModel: () => objectModel(both, inPerson) });
    expect(evidence.alpha).toBeUndefined();
    expect(evidence.refusalReason).toContain('person-or-animal');
    expect(asked.filter(noun => noun === 'person')).toEqual(['person']);
  });

  it('does not ask SAM about a person mask mostly off the product, and keeps it', async () => {
    const product = (x: number, y: number) => inProduct(x, y) && x < 230;
    const person = (x: number, y: number) => inProduct(x, y) && x >= 160;
    const seen = vi.fn(async () => false);
    const ports = withCorroboratedPeople(objectModel(product, person), seen);
    const working = { width: W, height: H, rgba: new Uint8Array(W * H * 4) };
    await ports.segmentObject(working);
    expect(await ports.segmentPeople(working)).not.toBeNull();
    expect(seen).not.toHaveBeenCalled();
    // The same mask lying on the product is set aside only on SAM's "no": true and null keep it.
    const onProduct = withCorroboratedPeople(objectModel(inProduct, inProduct), seen);
    await onProduct.segmentObject(working);
    expect(await onProduct.segmentPeople(working)).toBeNull();
    for (const answer of [true, null]) {
      const kept = withCorroboratedPeople(objectModel(inProduct, inProduct), async () => answer);
      await kept.segmentObject(working);
      expect(await kept.segmentPeople(working)).not.toBeNull();
    }
  });
});

describe('SAM 3.1 "more detections" for an excluded noun', () => {
  it('refuses only when the detections it returned are confident', async () => {
    const weak = sam({ person: [{ inside: (x, y) => x < 20 && y < 20, score: 0.3 }] }, true);
    const kept = await resolveMethodSubject(await look('jar'), darkOnDarkCloth(), { segmenter: weak.port });
    expect(kept.record.attempts.some(attempt => attempt.reason === 'person-or-animal')).toBe(false);
    expect(weak.asked.slice(0, 3)).toEqual(['person', 'animal', 'jar']);

    const strong = sam({ person: [{ inside: inPerson, score: 0.93 }] }, true);
    const refused = await resolveMethodSubject(await look('jar'), darkOnDarkCloth(), { segmenter: strong.port });
    expect(refused.evidence.refusalReason).toContain('person-or-animal');
    expect(refused.record.attempts).toContainEqual({ route: 'sam31-text', reason: 'person-or-animal', prompt: 'person' });
    expect(strong.asked).toEqual(['person']);
  });
});
