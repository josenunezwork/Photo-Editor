import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { fringeGrowthOf } from './layerProgramGrounding';
import { buildTier0SceneModel } from './sceneModel';
import type { SceneModelTools, SceneRawSegmentMask } from './sceneModelTypes';

const W = 120, H = 90;

/** Wood backdrop, a white diagonal cable (half-width 3.5) and a red sticker (radius 10). */
function sceneSource() {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let colour = (x + y) % 7 < 3 ? [120, 78, 44] : [132, 86, 50];
      if (Math.abs(x - 10 - y * 0.6) <= 3.5) colour = [238, 238, 236];
      if (Math.hypot(x - 90, y - 45) <= 10) colour = [204, 28, 36];
      data.set([...colour, 255], i * 4);
    }
  }
  return data;
}

function maskOf(test: (x: number, y: number) => boolean): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test(x, y)) alpha[y * W + x] = 255;
  return alpha;
}

const cablePick = () => maskOf((x, y) => Math.abs(x - 10 - y * 0.6) <= 3.5);
const raw = (alpha: Uint8Array): SceneRawSegmentMask => ({ alpha, width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' });

function scene(tools: SceneModelTools) {
  return buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(W, H, sceneSource())!, nativeSize: { width: W, height: H },
    documentRevision: 'person-mask-grounding', tools,
  })!;
}

const query = { kind: 'find', noun: 'charging cable', count: 'one' } as const;
const removal = { goal: 'Remove the white charging cable.', primaryTarget: true, removalTarget: true } as const;

describe('find grounding with a person mask', () => {
  it('resolves a removal target from the person mask with no text search', async () => {
    const segmentText = vi.fn(async () => null);
    const pick = cablePick();
    const model = scene({ segmentText, resolvePersonSelection: async () => raw(pick) });
    const started = Date.now();
    const result = await model.groundPartQuery('cable', query, undefined, removal);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(result.status).toBe('resolved');
    expect(segmentText).not.toHaveBeenCalled();
    const part = model.getPart('cable')!;
    expect(part.provenance).toBe('tier1-person-selection');
    const alpha = part.mask.resolveWorkingMask();
    for (let i = 0; i < pick.length; i++) expect(alpha[i]! >= 128).toBe(pick[i]! >= 128);
  });

  it('falls back to the person mask when the detectors miss a non-removal target', async () => {
    const segmentText = vi.fn(async () => null);
    const model = scene({ segmentText, resolvePersonSelection: async () => raw(cablePick()) });
    const result = await model.groundPartQuery('cable', query, undefined,
      { goal: 'Make the charging cable brighter.', primaryTarget: true } as never);
    expect(segmentText).toHaveBeenCalled();
    expect(result.status).toBe('resolved');
    expect(model.getPart('cable')?.provenance).toBe('tier1-person-selection');
  });

  it('keeps the existing path when no person mask exists', async () => {
    const segmentText = vi.fn(async () => null);
    const model = scene({ segmentText });
    const result = await model.groundPartQuery('cable', query, undefined, removal);
    expect(segmentText).toHaveBeenCalledWith('charging cable', expect.anything());
    expect(result).toEqual({ status: 'missing', reason: 'No grounded part matched "charging cable".' });
  });

  it('does not let a person mask stand in for a protection query', async () => {
    const segmentText = vi.fn(async () => null);
    const model = scene({ segmentText, resolvePersonSelection: async () => raw(cablePick()) });
    const result = await model.groundPartQuery('watch', { kind: 'find', noun: 'watch', count: 'one' }, undefined,
      { goal: 'Remove the cable, keep the watch.' });
    expect(segmentText).toHaveBeenCalled();
    expect(result.status).toBe('missing');
  });

  it('grows a short SAM-text matte over the red ring for a removal, and only for a removal', async () => {
    const tight = maskOf((x, y) => Math.hypot(x - 90, y - 45) <= 8);
    const sticker = maskOf((x, y) => Math.hypot(x - 90, y - 45) <= 10);
    const stickerQuery = { kind: 'find', noun: 'red SALE sticker', count: 'one' } as const;
    const tools = () => ({ segmentText: vi.fn(async () => [raw(tight)]) });

    const removed = scene(tools());
    expect((await removed.groundPartQuery('sticker', stickerQuery, undefined,
      { goal: 'Remove the red SALE sticker.', primaryTarget: true, removalTarget: true } as never)).status).toBe('resolved');
    const grown = removed.getPart('sticker')!;
    const alpha = grown.mask.resolveWorkingMask();
    let added = 0;
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i]! >= 128 && !tight[i]) added++;
      if (alpha[i]! >= 128) expect(Math.hypot(i % W - 90, Math.floor(i / W) - 45)).toBeLessThan(12);
    }
    expect(added).toBeGreaterThan(0);
    expect(Number(grown.metadata?.fringeRingAfter)).toBeLessThanOrEqual(24);
    // The grown matte is the full-alpha core, and its measurements reach the grounding outcome.
    expect(grown.markCore && Array.from(grown.markCore).every((v, i) => v === (alpha[i]! >= 128 ? 255 : 0))).toBe(true);
    expect(fringeGrowthOf(grown).fringeGrowth).toEqual({
      grownPx: added, ringResidueBefore: expect.any(Number), ringResidueAfter: expect.any(Number),
    });
    expect(fringeGrowthOf(grown).fringeGrowth!.ringResidueBefore).toBeGreaterThan(24);

    const recoloured = scene(tools());
    await recoloured.groundPartQuery('sticker', stickerQuery, undefined,
      { goal: 'Make the red SALE sticker blue.', primaryTarget: true } as never);
    expect(Array.from(recoloured.getPart('sticker')!.mask.resolveWorkingMask())).toEqual(Array.from(tight));
  });
});
