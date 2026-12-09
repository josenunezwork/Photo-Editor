import { describe, expect, it } from 'vitest';
import {
  alignedStrokeChains, chanceAwareBurstMinimum, measureGenerativeHallucination, withAlignedBurstRule,
  type AlignedBurstObservation,
} from './generativeHallucination';
import type { PixelRect } from './layerProgramTypes';

// A textured surround (regenerated grain, like the wood under the watch replies of nb3remove round 2): fine noise and
// dark compact strokes on mid grey, outside the mask in the source and re-drawn at random inside it in the reply.
const width = 520, height = 360;
const zone: PixelRect = { x: 60, y: 60, width: 400, height: 240 };
const object: PixelRect = { x: 70, y: 70, width: 380, height: 220 };
const background = 135, ink = 40, objectTone = 215;

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function paint(data: Uint8Array, area: PixelRect, tone: number) {
  for (let y = area.y; y < area.y + area.height; y++) for (let x = area.x; x < area.x + area.width; x++) {
    data.set([tone, tone, tone, 255], (y * width + x) * 4);
  }
}
const inZone = (r: PixelRect, area: PixelRect, pad: number) => r.x >= area.x + pad && r.y >= area.y + pad
  && r.x + r.width <= area.x + area.width - pad && r.y + r.height <= area.y + area.height - pad;
const apart = (a: PixelRect, b: PixelRect, gap: number) => a.x + a.width + gap <= b.x || b.x + b.width + gap <= a.x
  || a.y + a.height + gap <= b.y || b.y + b.height + gap <= a.y;

/** Random grain strokes (3 px wide, 7-9 px tall) that keep 4 px apart; `inside` picks the mask zone or the surround. */
function grain(seed: number, count: number, inside: boolean, avoid: readonly PixelRect[] = []): PixelRect[] {
  const next = random(seed), strokes: PixelRect[] = [];
  for (let tries = 0; strokes.length < count && tries < count * 400; tries++) {
    const stroke = { x: Math.floor(next() * (width - 6)) + 2, y: Math.floor(next() * (height - 13)) + 2, width: 3, height: 7 + Math.floor(next() * 3) };
    const placed = inside ? inZone(stroke, zone, 5) : apart(stroke, zone, 1);
    if (placed && [...strokes, ...avoid].every(other => apart(stroke, other, 4))) strokes.push(stroke);
  }
  return strokes;
}

const mask = new Uint8Array(width * height);
for (let y = zone.y; y < zone.y + zone.height; y++) mask.fill(255, y * width + zone.x, y * width + zone.x + zone.width);
const surround = new Uint8Array(width * height * 4);
const noise = random(99);
for (let i = 0; i < width * height; i++) surround.fill(background + Math.round(noise() * 12 - 6), i * 4, i * 4 + 3).fill(255, i * 4 + 3, i * 4 + 4);
for (const stroke of grain(7, 160, false)) paint(surround, stroke, ink);
const source = surround.slice();
paint(source, object, objectTone);

function reply(strokes: readonly PixelRect[]) {
  const data = surround.slice();
  for (const stroke of strokes) paint(data, stroke, ink);
  return data;
}
function measure(data: Uint8Array) {
  const observations: AlignedBurstObservation[] = [];
  const run = (rule: 'chance' | 'fixed') => withAlignedBurstRule(rule, () =>
    measureGenerativeHallucination({ width, height, data: source }, { width, height, data }, mask), seen => observations.push(seen));
  const main = run('fixed'), branch = run('chance');
  return { main: main.hallucinationFlagged, branch: branch.hallucinationFlagged, observations, components: branch.isolatedEdgeComponents };
}

/** A grain seed whose ~120 regenerated strokes, as the measure sees them, hold an aligned chain of exactly three. */
const chanceSeed = (() => {
  for (let seed = 1; seed < 60; seed++) {
    const seen = measure(reply(grain(seed, 120, true))).observations[0];
    if (seen?.longest === 3) return seed;
  }
  throw new Error('no grain seed with a chance chain of three');
})();
const word = (x: number, y: number, letters: number): PixelRect[] =>
  Array.from({ length: letters }, (_, i) => ({ x: x + i * 10, y: y + (i % 2), width: 4, height: 10 - (i % 2) }));
const clearOf = (strokes: readonly PixelRect[], area: PixelRect) => strokes.filter(stroke => apart(stroke, area, 4));

describe('chance-aware aligned stroke burst', () => {
  it('accepts regenerated grain whose longest aligned chain is chance (refused on main)', () => {
    const strokes = grain(chanceSeed, 120, true);
    expect(strokes.length).toBeGreaterThanOrEqual(110);
    const result = measure(reply(strokes));
    // The burst rule is the clause under test: both arms reached it on the same strokes.
    expect(result.observations).toHaveLength(2);
    const [fixed, chance] = result.observations;
    expect(fixed).toMatchObject({ longest: 3, base: 3, minimum: 3, flagged: true });
    expect(chance!.strokes).toBeGreaterThanOrEqual(100);
    expect(chance!.minimum).toBeGreaterThan(3);
    expect(result).toMatchObject({ main: true, branch: false });
    // The product default (no eval wrapper) is the chance-aware rule.
    expect(measureGenerativeHallucination({ width, height, data: source }, { width, height, data: reply(strokes) }, mask).hallucinationFlagged).toBe(false);
  });

  it('still refuses a short word written into the same grain', () => {
    const text = word(180, 140, 6);
    const strokes = [...clearOf(grain(chanceSeed, 120, true), { x: 176, y: 136, width: 50, height: 18 }), ...text];
    const result = measure(reply(strokes));
    expect(result.observations.at(-1)).toMatchObject({ flagged: true });
    expect(result.observations.at(-1)!.longest).toBeGreaterThanOrEqual(6);
    expect(result).toMatchObject({ main: true, branch: true });
  });

  it('still refuses an aligned glyph row on a plain surround and a 3-stroke burst among sparse strokes', () => {
    const plain = new Uint8Array(width * height * 4);
    paint(plain, { x: 0, y: 0, width, height }, background);
    const plainSource = plain.slice();
    paint(plainSource, object, objectTone);
    const plainRun = (strokes: readonly PixelRect[], rule: 'chance' | 'fixed') => {
      const data = plain.slice();
      for (const stroke of strokes) paint(data, stroke, ink);
      return withAlignedBurstRule(rule, () => measureGenerativeHallucination({ width, height, data: plainSource }, { width, height, data }, mask)).hallucinationFlagged;
    };
    const row = word(150, 120, 4);
    expect([plainRun(row, 'fixed'), plainRun(row, 'chance')]).toEqual([true, true]);

    // Textured surround, sparse reply: a three-stroke burst plus a few scattered strokes with no aligned pair.
    const burst = word(200, 100, 3);
    const scattered: PixelRect[] = [{ x: 90, y: 80, width: 3, height: 8 }, { x: 300, y: 200, width: 3, height: 9 },
      { x: 120, y: 190, width: 3, height: 7 }, { x: 260, y: 160, width: 3, height: 8 }];
    const sparse = measure(reply([...burst, ...scattered]));
    expect(sparse.observations.at(-1)).toMatchObject({ longest: 3, minimum: 3, flagged: true });
    expect(sparse).toMatchObject({ main: true, branch: true });
  });

  it('never raises the minimum without aligned pairs outside the chain, and never lowers it', () => {
    expect(chanceAwareBurstMinimum({ strokes: 5, longest: 5, pairs: 4 }, 3)).toBe(3);
    expect(chanceAwareBurstMinimum({ strokes: 120, longest: 3, pairs: 2 }, 3)).toBe(3);
    expect(chanceAwareBurstMinimum({ strokes: 0, longest: 0, pairs: 0 }, 2)).toBe(2);
    expect(chanceAwareBurstMinimum({ strokes: 120, longest: 3, pairs: 14 }, 3)).toBe(5);
    for (let strokes = 1; strokes < 200; strokes += 7) for (let pairs = 0; pairs < strokes; pairs += 3) {
      for (let longest = 1; longest <= Math.min(strokes, 6); longest++) {
        expect(chanceAwareBurstMinimum({ strokes, longest, pairs }, 2)).toBeGreaterThanOrEqual(2);
      }
    }
  });
});
