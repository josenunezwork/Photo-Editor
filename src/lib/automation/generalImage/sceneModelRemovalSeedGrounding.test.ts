import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import type { SceneModelTools, SceneRawSegmentMask } from './sceneModelTypes';

const W = 120, H = 90;

/** Wood backdrop, a red sticker (radius 10) at (90, 45) and a white diagonal cable (half-width 3.5). */
function sceneSource() {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let colour = (x + y) % 7 < 3 ? [120, 78, 44] : [132, 86, 50];
      if (Math.abs(x - 10 - y * 0.6) <= 3.5) colour = [238, 238, 236];
      if (Math.hypot(x - 90, y - 45) <= 10) colour = [204, 28, 36];
      data.set([...colour, 255], (y * W + x) * 4);
    }
  }
  return data;
}

function maskOf(test: (x: number, y: number) => boolean): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test(x, y)) alpha[y * W + x] = 255;
  return alpha;
}

const tightSticker = () => maskOf((x, y) => Math.hypot(x - 90, y - 45) <= 8);
const raw = (alpha: Uint8Array): SceneRawSegmentMask => ({ alpha, width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' });

function scene(tools: SceneModelTools) {
  return buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(W, H, sceneSource())!, nativeSize: { width: W, height: H },
    documentRevision: 'removal-seed-grounding', tools,
  })!;
}

const query = { kind: 'find', noun: 'gadget and its shadow', count: 'one' } as const;
const removal = { goal: 'Remove this.', primaryTarget: true, removalTarget: true } as const;

describe('find grounding with the device outline of a pointed-at object', () => {
  it('takes the outline as the removal target when the words find nothing, and does not fence the edit to it', async () => {
    const segmentText = vi.fn(async () => null);
    const resolveRemovalSeed = vi.fn(async () => raw(tightSticker()));
    const model = scene({ segmentText, resolveRemovalSeed });
    const result = await model.groundPartQuery('sticker', query, undefined, removal);
    expect(result.status).toBe('resolved');
    expect(segmentText).toHaveBeenCalled();
    expect(resolveRemovalSeed).toHaveBeenCalledTimes(1);
    const part = model.getPart('sticker')!;
    expect(part.provenance).toBe('tier1-sam');
    // Not a write fence: the person-mask route would carry one.
    expect(part.writeScope).toBeUndefined();
    // Grown over the sticker's red rim like a detector matte, past the outline it was given.
    const alpha = part.mask.resolveWorkingMask();
    const seed = tightSticker();
    let added = 0;
    for (let i = 0; i < alpha.length; i++) {
      if (seed[i]) expect(alpha[i]).toBeGreaterThanOrEqual(128);
      else if (alpha[i]! >= 128) added++;
    }
    expect(added).toBeGreaterThan(0);
  });

  it('is not read when the words find the object', async () => {
    const resolveRemovalSeed = vi.fn(async () => raw(tightSticker()));
    const model = scene({ segmentText: vi.fn(async () => [raw(tightSticker())]), resolveRemovalSeed });
    const result = await model.groundPartQuery('sticker', query, undefined, removal);
    expect(result.status).toBe('resolved');
    expect(resolveRemovalSeed).not.toHaveBeenCalled();
  });

  it('is used once: a second removal query in the same plan searches by its words', async () => {
    const segmentText = vi.fn(async () => null);
    const resolveRemovalSeed = vi.fn(async () => raw(tightSticker()));
    const model = scene({ segmentText, resolveRemovalSeed });
    await model.groundPartQuery('sticker', query, undefined, removal);
    const second = await model.groundPartQuery('cable', { kind: 'find', noun: 'cable', count: 'one' }, undefined, removal);
    expect(second.status).toBe('missing');
    expect(segmentText).toHaveBeenCalledWith('cable', expect.anything());
    expect(resolveRemovalSeed).toHaveBeenCalledTimes(1);
  });

  it('is not used for a non-removal target, a find of every instance, or when the person drew a mask', async () => {
    const make = () => {
      const segmentText = vi.fn(async () => null);
      const resolveRemovalSeed = vi.fn(async () => raw(tightSticker()));
      return { segmentText, resolveRemovalSeed };
    };
    const tone = make();
    await scene(tone).groundPartQuery('sticker', query, undefined, { goal: 'Make the sticker blue.', primaryTarget: true } as never);
    expect(tone.resolveRemovalSeed).not.toHaveBeenCalled();

    const all = make();
    await scene(all).groundPartQuery('sticker', { ...query, count: 'all' }, undefined, removal);
    expect(all.resolveRemovalSeed).not.toHaveBeenCalled();

    const person = make();
    const personModel = scene({ ...person, resolvePersonSelection: async () => raw(tightSticker()) });
    await personModel.groundPartQuery('sticker', query, undefined, removal);
    expect(person.resolveRemovalSeed).not.toHaveBeenCalled();
    expect(personModel.getPart('sticker')!.provenance).toBe('tier1-person-selection');
  });

  it('leaves the miss as it was when the outline is missing or empty', async () => {
    for (const seed of [null, raw(new Uint8Array(W * H))]) {
      const segmentText = vi.fn(async () => null);
      const model = scene({ segmentText, resolveRemovalSeed: async () => seed });
      const result = await model.groundPartQuery('sticker', query, undefined, removal);
      expect(segmentText).toHaveBeenCalled();
      expect(result.status).toBe('missing');
    }
  });

  it('keeps the existing path when there is no outline', async () => {
    const segmentText = vi.fn(async () => null);
    const result = await scene({ segmentText }).groundPartQuery('sticker', query, undefined, removal);
    expect(segmentText).toHaveBeenCalled();
    expect(result.status).toBe('missing');
  });
});
