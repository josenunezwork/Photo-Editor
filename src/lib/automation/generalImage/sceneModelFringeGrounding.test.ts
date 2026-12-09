import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import type { SceneModelTools, SceneRawSegmentMask } from './sceneModelTypes';

const W = 120, H = 90;
const STICKERS = [[35, 45], [90, 45]] as const;
const RED = [204, 28, 36];

/** Wood backdrop with two red stickers (radius 10); optionally a thin red strap touching the right sticker. */
function sceneSource(options: { strap?: boolean } = {}) {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let colour = (x + y) % 7 < 3 ? [120, 78, 44] : [132, 86, 50];
      if (STICKERS.some(([cx, cy]) => Math.hypot(x - cx, y - cy) <= 10)) colour = RED;
      if (options.strap && isStrap(x, y)) colour = RED;
      data.set([...colour, 255], (y * W + x) * 4);
    }
  }
  return data;
}

/** A two-pixel red strap of a protected watch, touching the right sticker's rim. */
const isStrap = (x: number, y: number) => x >= 100 && x <= 101 && y >= 42 && y <= 48;

function maskOf(test: (x: number, y: number) => boolean): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test(x, y)) alpha[y * W + x] = 255;
  return alpha;
}

const tight = (cx: number, cy: number) => maskOf((x, y) => Math.hypot(x - cx, y - cy) <= 8);
const raw = (alpha: Uint8Array, score = 0.9): SceneRawSegmentMask => ({ alpha, width: W, height: H, score, scoreKind: 'predicted-iou' });
const removal = { goal: 'Remove the red stickers.', primaryTarget: true, removalTarget: true } as const;
const distanceTo = (i: number, [cx, cy]: readonly [number, number]) => Math.hypot(i % W - cx, Math.floor(i / W) - cy);

function scene(tools: SceneModelTools, source = sceneSource()) {
  return buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(W, H, source)!, nativeSize: { width: W, height: H },
    documentRevision: 'fringe-grounding', tools,
  })!;
}

describe('removal fringe growth in the scene model', () => {
  it('grows a multi-instance removal and each instance write target over its own rim', async () => {
    const segmentText = vi.fn(async () => [raw(tight(35, 45)), raw(tight(90, 45), 0.88)]);
    const model = scene({ segmentText });
    const result = await model.groundPartQuery('stickers', { kind: 'find', noun: 'red sticker', count: 'all' }, undefined, removal);
    expect(result.status).toBe('resolved');
    const part = model.getPart('stickers')!;
    expect(Number(part.metadata?.fringeGrownPx)).toBeGreaterThan(0);
    const alpha = part.mask.resolveWorkingMask();
    for (let i = 0; i < alpha.length; i++) {
      const near = Math.min(...STICKERS.map(centre => distanceTo(i, centre)));
      if (near <= 10) expect(alpha[i]).toBe(255);
      if (near >= 12.5) expect(alpha[i]).toBe(0);
    }
    // Each instance target covers its own whole sticker and nothing of the other.
    expect(part.markTargets).toHaveLength(2);
    part.markTargets!.forEach((target, index) => {
      const centre = STICKERS[index]!;
      let covered = 0, foreign = 0, sticker = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const inRoi = x >= target.roi.x && x < target.roi.x + target.roi.width && y >= target.roi.y && y < target.roi.y + target.roi.height;
          const value = inRoi ? target.alpha[(y - target.roi.y) * target.roi.width + x - target.roi.x]! : 0;
          const i = y * W + x;
          if (distanceTo(i, centre) <= 10) { sticker++; if (value >= 128) covered++; }
          if (value >= 128 && distanceTo(i, STICKERS[1 - index]!) <= 12) foreign++;
        }
      }
      expect(covered).toBe(sticker);
      expect(foreign).toBe(0);
    });
  });

  it('grows a hard person mask over the rim it stops short of, and widens its write scope to match', async () => {
    const pick = tight(90, 45);
    const model = scene({ segmentText: vi.fn(async () => null), resolvePersonSelection: async () => raw(pick) });
    const result = await model.groundPartQuery('sticker', { kind: 'find', noun: 'red sticker', count: 'one' }, undefined, removal);
    expect(result.status).toBe('resolved');
    const part = model.getPart('sticker')!;
    expect(part.provenance).toBe('tier1-person-selection');
    expect(Number(part.metadata?.fringeGrownPx)).toBeGreaterThan(0);
    const alpha = part.mask.resolveWorkingMask();
    for (let i = 0; i < alpha.length; i++) {
      if (distanceTo(i, [90, 45]) <= 10) expect(alpha[i]).toBe(255);
      // Never further than the person-mask reach (4 px past radius 8).
      if (distanceTo(i, [90, 45]) > 8 + 4 * Math.SQRT2 + 0.5) expect(alpha[i]).toBe(0);
    }
    const scope = part.writeScope!('working', { x: 0, y: 0, width: W, height: H }, { width: W, height: H });
    for (let i = 0; i < alpha.length; i++) if (alpha[i]! >= 128) expect(scope[i]).toBeGreaterThan(0);
  });

  it('never grows into a protected neighbour that looks like the rim', async () => {
    const strap = maskOf(isStrap);
    const segmentText = vi.fn(async (noun: string) => {
      if (noun === 'watch') return [raw(strap)];
      if (noun === 'person' || noun === 'human face') return [];
      return [raw(tight(90, 45))];
    });
    const model = scene({ segmentText }, sceneSource({ strap: true }));
    await model.ensurePart({ kind: 'people-and-products', productPrompts: ['watch'] });
    expect(model.getPartsByKind('product').length).toBeGreaterThan(0);
    const result = await model.groundPartQuery('sticker', { kind: 'find', noun: 'red sticker', count: 'one' }, undefined, removal);
    expect(result.status).toBe('resolved');
    const part = model.getPart('sticker')!;
    expect(Number(part.metadata?.fringeGrownPx)).toBeGreaterThan(0);
    const alpha = part.mask.resolveWorkingMask();
    for (let i = 0; i < alpha.length; i++) if (strap[i]) expect(alpha[i]).toBe(0);
    // The free side of the rim is still grown.
    for (let i = 0; i < alpha.length; i++) if (distanceTo(i, [90, 45]) <= 10 && i % W <= 88) expect(alpha[i]).toBe(255);
  });

  it('grows the same strap when it is not a protected part (the protection is what stops it)', async () => {
    const segmentText = vi.fn(async () => [raw(tight(90, 45))]);
    const model = scene({ segmentText }, sceneSource({ strap: true }));
    await model.groundPartQuery('sticker', { kind: 'find', noun: 'red sticker', count: 'one' }, undefined, removal);
    const alpha = model.getPart('sticker')!.mask.resolveWorkingMask();
    let taken = 0;
    for (let i = 0; i < alpha.length; i++) if (isStrap(i % W, Math.floor(i / W)) && alpha[i]! >= 128) taken++;
    expect(taken).toBeGreaterThan(0);
  });
});

describe('attached cast shadow in the scene model', () => {
  /** A white box with a soft shadow on every side on plain warm grey, its matte exact. */
  function shadowedBox() {
    const data = new Uint8Array(W * H * 4);
    const box = maskOf((x, y) => x >= 45 && x < 75 && y >= 30 && y < 60);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const d = Math.max(45 - x, x - 74, 30 - y, y - 59, 0);
        const k = d >= 1 && d <= 9 ? 0.55 + 0.45 * (d - 1) / 9 : 1;
        const colour = box[y * W + x] ? [240, 240, 238] : [176 * k, 150 * k, 128 * k].map(Math.round);
        data.set([...colour, 255], (y * W + x) * 4);
      }
    }
    return { data, box };
  }

  it('records the shadow attached to a removal target, outside its matte, and only for a removal', async () => {
    const { data, box } = shadowedBox();
    const tools = () => ({ segmentText: vi.fn(async () => [raw(box)]) });
    const removed = scene(tools(), data);
    await removed.groundPartQuery('box', { kind: 'find', noun: 'white box', count: 'one' }, undefined,
      { goal: 'Remove the white box.', primaryTarget: true, removalTarget: true } as never);
    const shadow = removed.getAttachedShadow?.('box');
    expect(shadow).not.toBeNull();
    const part = removed.getPart('box')!.mask.resolveWorkingMask();
    let pixels = 0;
    for (let i = 0; i < shadow!.length; i++) {
      if (!shadow![i]) continue;
      pixels++;
      expect(part[i]).toBeLessThan(128);
    }
    expect(pixels).toBeGreaterThan(200);

    const kept = scene(tools(), data);
    await kept.groundPartQuery('box', { kind: 'find', noun: 'white box', count: 'one' }, undefined,
      { goal: 'Make the white box brighter.', primaryTarget: true } as never);
    expect(kept.getAttachedShadow?.('box') ?? null).toBeNull();
  });

  it('records the mirrored reflection of a removal target on a glossy table with its attached region', async () => {
    // A red and white striped can standing on grey glass; its attenuated mirror image runs 20 rows under it.
    const can = maskOf((x, y) => x >= 45 && x < 75 && y >= 20 && y < 50);
    const stripe = (y: number) => ((y - 20) % 8 < 4 ? [210, 30, 40] : [244, 242, 236]);
    const data = new Uint8Array(W * H * 4);
    const underCan = (x: number, y: number) => x >= 45 && x < 75 && y >= 50 && y < 70;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const floor = [104 + 0.5 * y, 108 + 0.5 * y, 116 + 0.5 * y];
      let colour = floor;
      if (can[y * W + x]) colour = stripe(y);
      else if (underCan(x, y)) {
        const gain = 0.4 * (1 - (y - 50) / 20);
        colour = floor.map((s, c) => s + gain * (stripe(49 - (y - 50))[c]! - s));
      }
      data.set([...colour.map(Math.round), 255], (y * W + x) * 4);
    }
    const model = scene({ segmentText: vi.fn(async () => [raw(can)]) }, data);
    await model.groundPartQuery('can', { kind: 'find', noun: 'striped can', count: 'one' }, undefined,
      { goal: 'Remove the striped can.', primaryTarget: true, removalTarget: true } as never);
    const attached = model.getAttachedShadow?.('can');
    expect(attached).not.toBeNull();
    const part = model.getPart('can')!.mask.resolveWorkingMask();
    let reflected = 0, visible = 0;
    for (let y = 50; y < 66; y++) for (let x = 45; x < 75; x++) {
      const i = y * W + x;
      if (part[i]! >= 128) continue;
      visible++;
      if (attached![i]) reflected++;
    }
    expect(visible).toBeGreaterThan(200);
    expect(reflected / visible).toBeGreaterThanOrEqual(0.85);
    for (let i = 0; i < attached!.length; i++) if (attached![i]) expect(Math.floor(i / W)).toBeGreaterThanOrEqual(50);
  });
});
