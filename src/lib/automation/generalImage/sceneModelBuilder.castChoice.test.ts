import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import { readFallbackMarkCast } from './sceneModelBuilder';
import type { SceneRawSegmentMask } from './sceneModelTypes';

// Letters with a weak (0.55-0.79) box mask that leaves out their offset cast shadow (q6-castchoice, 2026-12-09).
const width = 160, height = 120;
const BACKGROUND = [200, 190, 170] as const;
const LETTER = [205, 30, 35] as const;
const blank = () => new Uint8Array(width * height);
const fill = (alpha: Uint8Array, x: number, y: number, w: number, h: number) => {
  for (let yy = y; yy < y + h; yy++) alpha.fill(255, yy * width + x, yy * width + x + w);
  return alpha;
};
// Three glyphs with counters (holes), so a shifted copy has a shape of its own; dense enough that the near box fits them.
const letters = (() => {
  const a = blank();
  for (const x of [40, 60, 80]) { fill(a, x, 40, 16, 20); a.set(fill(blank(), x + 5, 46, 6, 8).map((v, i) => (v ? 0 : a[i]!))); }
  return a;
})();
const shift = (alpha: Uint8Array, dx: number, dy: number) => {
  const out = blank();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = x - dx, sy = y - dy;
    if (sx >= 0 && sy >= 0 && sx < width && sy < height && alpha[sy * width + sx]) out[y * width + x] = 255;
  }
  return out;
};
const minus = (a: Uint8Array, b: Uint8Array) => Uint8Array.from(a, (v, i) => (v && !b[i] ? 255 : 0));
const union = (a: Uint8Array, b: Uint8Array) => Uint8Array.from(a, (v, i) => (v || b[i] ? 255 : 0));
const cast = minus(shift(letters, 8, 10), letters);
const stripe = minus(fill(blank(), 10, 62, 140, 7), letters);
const productEdge = minus(fill(blank(), 106, 30, 10, 40), letters);

const darker = (k: number) => BACKGROUND.map(v => Math.round(v * k));
function source(extras: readonly (readonly [Uint8Array, readonly number[]])[]) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const extra = extras.find(([alpha]) => alpha[i]);
    data.set([...(letters[i] ? LETTER : extra ? extra[1] : BACKGROUND), 255], i * 4);
  }
  return data;
}
const mask = (alpha: Uint8Array, score: number): SceneRawSegmentMask => ({ alpha, width, height, score, scoreKind: 'predicted-iou' });
const norm = (x: number, y: number, w: number, h: number) => ({
  left: Math.round(x / width * 10000), top: Math.round(y / height * 10000),
  right: Math.round((x + w) / width * 10000), bottom: Math.round((y + h) / height * 10000),
});
const near = norm(40, 40, 56, 20);
const covered = (alpha: Uint8Array | null | undefined, target: Uint8Array) => {
  let inside = 0, total = 0;
  for (let i = 0; i < target.length; i++) if (target[i]) { total++; if ((alpha?.[i] ?? 0) >= 128) inside++; }
  return inside / total;
};
const removal = { goal: 'Remove the red overlay text.', primaryTarget: true, removalTarget: true } as const;

async function ground(data: Uint8Array, box: readonly SceneRawSegmentMask[], context?: typeof removal) {
  const s = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: { width, height }, documentRevision: 'cast-choice',
    tools: { segmentText: async () => [], segmentBox: async () => box },
  })!;
  await s.groundPartQuery('t', { kind: 'find', noun: 'overlay text', count: 'one', near }, undefined, context);
  return s.getPart('t')?.mask.resolveWorkingMask();
}

describe('a weak box mask for a removal against the 0.8-floor path', () => {
  it('takes the fallback when its extra area is the letters’ offset cast', async () => {
    const data = source([[cast, darker(0.6)]]);
    const alpha = await ground(data, [mask(letters, 0.78), mask(union(letters, cast), 0.8)], removal);
    expect(covered(alpha, letters)).toBe(1);
    expect(covered(alpha, cast), 'the cast').toBe(1);
  });

  it.each([
    ['a dark stripe with the background’s colour', stripe, darker(0.6)],
    ['a dark product edge with its own colour', productEdge, [40, 48, 96]],
  ] as const)('keeps the weak mask beside %s', async (_label, neighbour, colour) => {
    const data = source([[neighbour, colour]]);
    const alpha = await ground(data, [mask(letters, 0.78), mask(union(letters, neighbour), 0.8)], removal);
    expect(covered(alpha, letters)).toBe(1);
    expect(covered(alpha, neighbour), 'the neighbour').toBe(0);
  });

  it('leaves a strong box mask unchanged', async () => {
    const data = source([[cast, darker(0.6)]]);
    const alpha = await ground(data, [mask(letters, 0.9), mask(union(letters, cast), 0.6)], removal);
    expect(covered(alpha, cast)).toBe(0);
  });

  it('leaves a weak mask that is not for a removal unchanged', async () => {
    const data = source([[cast, darker(0.6)]]);
    const alpha = await ground(data, [mask(letters, 0.78), mask(union(letters, cast), 0.8)]);
    expect(covered(alpha, cast)).toBe(0);
  });
});

describe('readFallbackMarkCast', () => {
  const image = (extras: Parameters<typeof source>[0]) => ({ width, height, data: source(extras) });

  it('reads an offset cast as the mark’s', () => {
    const reading = readFallbackMarkCast(image([[cast, darker(0.6)]]), letters, union(letters, cast));
    expect(reading.holdsCast).toBe(true);
    expect(reading.offset![0]).toBeGreaterThan(0);
    expect(reading.offset![1]).toBeGreaterThan(0);
  });

  it.each([
    ['too faint to be a shadow', darker(0.97)],
    ['too dark to be a shadow', darker(0.15)],
    ['its own colour', [60, 120, 60]],
  ] as const)('refuses an offset copy that is %s', (_label, colour) => {
    expect(readFallbackMarkCast(image([[cast, colour]]), letters, union(letters, cast)).holdsCast).toBe(false);
  });

  it('refuses a dark halo on every side', () => {
    const halo = minus(union(union(shift(letters, 3, 3), shift(letters, -3, -3)), union(shift(letters, 3, -3), shift(letters, -3, 3))), letters);
    expect(readFallbackMarkCast(image([[halo, darker(0.6)]]), letters, union(letters, halo))).toMatchObject({ holdsCast: false });
  });

  it('refuses a fallback that lost the mark', () => {
    expect(readFallbackMarkCast(image([[cast, darker(0.6)]]), letters, cast).reason).toBe('the fallback drops the mark');
  });
});
