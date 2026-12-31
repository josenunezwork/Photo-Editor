import { describe, expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { flaws, STOPS, type FlawKind } from './flaws';
import { flawSheet } from './flawSheet';
import { maySave } from './maySave';
import { mendFlaw } from './mendFlaw';

const WIDE = 420, HIGH = 320, OLD = [176, 52, 44], NEW = [40, 86, 160], GROUND = [206, 200, 190];
/** The same grain at the same place in every picture. */
const grain = (p: number): number => ((Math.imul(p + 11, 2654435761) >>> 0) % 9) - 4;
/** A round thing with soft folds on an even ground, with an outline as soft as in a photo. `out`: how far its color reaches there, in pixels from its own edge. */
function thing(color: readonly number[], out: (angle: number) => number = () => 0, under: readonly number[] | null = null): Pixels {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  for (let p = 0; p < WIDE * HIGH; p += 1) {
    const x = p % WIDE - 210, y = Math.floor(p / WIDE) - 160, far = 100 - Math.hypot(x, y), fold = 1 + 0.12 * Math.sin(x / 17), own = Math.min(1, Math.max(0, far / 1.6 + 0.5)), painted = Math.min(own, Math.max(0, (far + out(Math.atan2(y, x))) / 1.6 + 0.5)), over = Math.min(1, Math.max(0, (far + out(Math.atan2(y, x))) / 1.6 + 0.5)) - painted;
    for (let c = 0; c < 3; c += 1) { const at = (under ?? color)[c]! * fold, is = color[c]! * fold; data[p * 4 + c] = GROUND[c]! * (1 - own - over) + is * (painted + over) + at * (own - painted) + grain(p); }
    data[p * 4 + 3] = 255;
  }
  return { width: WIDE, height: HIGH, data };
}
const photo = thing(OLD), clean = thing(NEW);
function changed(from: Pixels, [left, top, right, bottom]: readonly [number, number, number, number], by: (value: number, c: number, p: number) => number): Pixels {
  const data = from.data.slice();
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) for (let c = 0; c < 3; c += 1) { const p = y * WIDE + x; data[p * 4 + c] = by(data[p * 4 + c]!, c, p); }
  return { ...from, data };
}
const kinds = (after: Pixels): FlawKind[] => flaws(photo, after).map(({ kind }) => kind);

describe('flaws', () => {
  it('says nothing of a clean result, of the photo itself, and of pictures that do not lie on each other', () => {
    expect(flaws(photo, clean)).toEqual([]);
    expect(flaws(photo, photo)).toEqual([]);
    expect(flaws(photo, { width: 10, height: 10, data: new Uint8ClampedArray(400) })).toEqual([]);
    expect(flawSheet(photo, clean, [])).toBeNull();
  });

  it.each<[FlawKind, Pixels]>([
    ['halo', thing(NEW, () => -3, OLD)],
    ['spill', thing(NEW, () => 4)],
    ['bumpy', thing(NEW, (angle) => 3 * Math.sign(Math.sin(angle * 40)), OLD)],
    ['patch', changed(clean, [170, 120, 240, 190], (value) => value + 14)],
    ['stray', changed(clean, [10, 10, 40, 40], (value) => value - 20)],
    ['grain', changed(clean, [170, 120, 240, 190], (value, c, p) => value + ((Math.imul(p + 5, 1597334677) >>> 0) % 41) - 20)],
    ['scrap', changed(clean, [180, 140, 204, 164], (_, c, p) => photo.data[p * 4 + c]!)],
  ])('finds a %s', (kind, after) => { expect(kinds(after)).toContain(kind); });

  it('mends old color along the edge, and changes nothing outside of the place nor the picture it was given', () => {
    const after = thing(NEW, (angle) => (Math.abs(angle) < 0.4 ? -3 : 0), OLD), kept = after.data.slice(), [flaw] = flaws(photo, after), made = flaw && mendFlaw(photo, after, flaw);
    expect(flaw?.kind).toBe('halo');
    expect(flaw!.sure).toBeGreaterThanOrEqual(STOPS);
    expect(made).toBeTruthy();
    expect(after.data).toEqual(kept);
    expect(flaws(photo, made!).filter(({ sure }) => sure >= STOPS)).toEqual([]);
    let far = 0;
    for (let p = 0; p < WIDE * HIGH; p += 1) if (p % WIDE < 220 && made!.data[p * 4] !== kept[p * 4]) far += 1;
    expect(far).toBe(0);
  });

  it('gives a place far from the work back as it was, and leaves a patch to the eye', () => {
    const after = changed(clean, [10, 10, 40, 40], (value) => value - 20), stray = flaws(photo, after).find(({ kind }) => kind === 'stray')!, patch = flaws(photo, changed(clean, [170, 120, 240, 190], (value) => value + 14)).find(({ kind }) => kind === 'patch')!;
    expect(mendFlaw(photo, after, stray)?.data).toEqual(clean.data);
    expect(mendFlaw(photo, clean, patch)).toBeNull();
  });

  it('draws an edge that the color ran over once more from the photo', () => {
    const after = thing(NEW, (angle) => (Math.abs(angle) < 0.4 ? 4 : 0)), flaw = flaws(photo, after).find(({ kind }) => kind === 'spill')!, made = mendFlaw(photo, after, flaw)!;
    const off = (one: Pixels): number => one.data.reduce((sum, value, at) => sum + Math.abs(value - clean.data[at]!), 0);
    expect(made).toBeTruthy();
    expect(off(made)).toBeLessThan(off(after) * 0.35);
  });
});

describe('maySave', () => {
  it('lets a clean result through as the very same picture', () => { expect(maySave(photo, clean)).toEqual({ saves: true, wrong: [], pixels: clean, much: 0 }); expect(maySave(photo, clean).pixels).toBe(clean); });

  it('puts the photo back where a place that was not meant changed, and lets the rest through', () => {
    const mask = Uint8Array.from({ length: WIDE * HIGH }, (_, p) => (Math.hypot(p % WIDE - 210, Math.floor(p / WIDE) - 160) < 102 ? 255 : 0)), { pixels, saves } = maySave(photo, changed(clean, [10, 10, 40, 40], (value) => value - 20), { mask });
    expect(saves).toBe(true);
    expect(pixels.data).toEqual(clean.data);
  });

  it('stops at a wrong edge although a part of it could be mended', () => {
    const after = thing(NEW, (angle) => (Math.abs(angle) < 0.4 ? -3 : 0), OLD), { pixels, saves } = maySave(photo, after);
    expect(saves).toBe(false);
    expect(pixels).toBe(after);
  });

  it('stops at what no cure is known for, says it without a place, and touches nothing', () => {
    const after = changed(clean, [180, 130, 236, 190], (value) => value + 34), { pixels, saves, wrong } = maySave(photo, after);
    expect(saves).toBe(false);
    expect(wrong[0]).toMatchObject({ kind: 'patch', stops: true });
    expect(wrong[0]!.say).toMatch(/^A patch lighter .*\.$/);
    expect(pixels).toBe(after);
  });

  it('never touches what is only a hint', () => {
    const after = changed(clean, [10, 10, 40, 40], (value) => value - 20), { pixels, wrong } = maySave(photo, after);
    expect(wrong.map(({ stops }) => stops)).toEqual([false]);
    expect(pixels).toBe(after);
  });
});
