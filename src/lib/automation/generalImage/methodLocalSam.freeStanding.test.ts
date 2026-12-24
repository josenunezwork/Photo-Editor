import { describe, expect, it, vi } from 'vitest';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { localMethodFixture } from '@/test/localMethodFixture';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { LOCAL_OBJECT_ROUTE } from './methodLocalSubject';
import { resolveMethodSubject } from './methodLocalSam';

const N = 600;
/** Squares `inset` px clear of each edge: 21 covers 0.865 of the frame, 40 covers 0.751. */
const square = (inset: number) => (x: number, y: number) => x >= inset && x < N - inset && y >= inset && y < N - inset;
const plane = (size: number, inside: (x: number, y: number) => boolean, on = 255) => Uint8Array.from({ length: size * size }, (_, i) =>
  inside((i % size + 0.5) * N / size, (Math.floor(i / size) + 0.5) * N / size) ? on : 0);

/** A dark product on white; `shadow` puts a grey one around it, out to 21 px from the frame. */
function photo(shadow: boolean) {
  const rgba = new Uint8Array(N * N * 4), outer = square(21), inner = square(shadow ? 40 : 21);
  for (let i = 0; i < N * N; i += 1) {
    const x = i % N, y = Math.floor(i / N);
    rgba.set(inner(x, y) ? [30 + (x >> 4) % 3 * 20, 34, 40, 255] : outer(x, y) ? [150, 150, 150, 255] : [255, 255, 255, 255], i * 4);
  }
  return { width: N, height: N, rgba };
}

/** The object model outlines `inset`, sure of it or not; the person model sees a person there or nobody. */
function objectModel(inset: number, sure: boolean, person = false) {
  const size = SALIENT_OBJECT_MODEL.size;
  return {
    segmentObject: vi.fn(async () => ({ width: size, height: size, alpha: plane(size, square(inset), sure ? 255 : 180) })),
    segmentPeople: vi.fn(async () => person ? plane(N, square(inset)) : null),
  } satisfies LocalObjectModelPorts;
}

async function run(source: ReturnType<typeof photo>, model?: LocalObjectModelPorts) {
  const parsed = parseStoredGeneralImageMethodDefinition(await localMethodFixture());
  if (parsed?.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
  const { evidence, record } = await resolveMethodSubject(parsed.artifact, source, model ? { getObjectModel: () => model } : {});
  return { route: evidence.route, reason: evidence.refusalReason, record,
    coverage: evidence.alpha ? evidence.alpha.reduce((area, value) => area + Number(value >= 128), 0) / evidence.alpha.length : null };
}

describe('a plain outline of 0.85 to 0.88 of the frame', () => {
  it('leaves the answer to the object model, so a shadow is not delivered as product', async () => {
    const model = objectModel(40, true), answer = await run(photo(true), model);
    expect(model.segmentObject).toHaveBeenCalledOnce();
    expect(answer.route).toBe(LOCAL_OBJECT_ROUTE);
    expect(answer.coverage).toBeCloseTo(0.751, 1);
    expect(answer.coverage).toBeLessThan(0.77);
  });

  it('is delivered when the object model saw the same product but was unsure', async () => {
    const answer = await run(photo(false), objectModel(24, false));
    expect(answer).toMatchObject({ route: 'plain-background', reason: undefined, record: { classicalReason: expect.stringContaining('mask covers') } });
    expect(answer.record.attempts[0]).toMatchObject({ route: LOCAL_OBJECT_ROUTE, reason: 'model-unsure' });
    expect(answer.coverage).toBeGreaterThan(0.85);
  });

  it.each([
    ['the unsure object model saw a smaller product', () => objectModel(40, false)],
    ['a person lies on it', () => objectModel(24, false, true)],
    ['the object model could not answer', () => ({ ...objectModel(24, true), segmentObject: async () => { throw new Error('no model'); } })],
    ['there is no object model', () => undefined],
  ])('stays held when %s', async (_, model) => {
    const answer = await run(photo(true), model());
    expect(answer.coverage).toBeNull();
    expect(answer.reason).toContain('mask covers');
  });
});
