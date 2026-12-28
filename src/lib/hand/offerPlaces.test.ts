import { describe, expect, it } from 'vitest';
import { faultIn, offerWords, withPicked } from '@/lib/automation/agent/creativePartner/hand/handOffer';
import { readHandPlan } from './contract';
import { offerPlaces } from './offerPlaces';
import { middleOf, strokePicked } from './pickPlace';
import { findStains } from './placesStain';

/** Gray cloth with a soft fold across it, and a brown stain at (260, 140). */
const photo = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4) };
for (let i = 0; i < 400 * 300; i += 1) {
  const x = i % 400, y = Math.floor(i / 400), light = 150 + 30 * Math.sin((x + y / 2) / 40) + (i * 7919 % 7), stain = Math.min(1, Math.max(0, (24 - Math.hypot(x - 260, y - 140)) / 3));
  photo.data.set([light * (1 - 0.22 * stain), light * (1 - 0.32 * stain), light * (1 - 0.45 * stain), 255], i * 4);
}

describe('places that the app finds and a model picks by number', () => {
  it('finds the stain and turns its number into a stroke that the brush takes', async () => {
    const places = await offerPlaces(photo, 'stain', () => Promise.resolve([])), at = places.findIndex((one) => { const { x, y } = middleOf(one.outline, photo); return Math.hypot(x - 260, y - 140) < 6; });
    expect(at).toBeGreaterThanOrEqual(0);
    const answer = withPicked({ action: 'strokes', strokes: [{ what: 'stain', pick: at + 1 }] }, { what: 'stain', places }, photo);
    const read = 'raw' in answer ? readHandPlan({ strokes: (answer.raw as { strokes: unknown }).strokes }, photo) : answer;
    expect(read).toMatchObject({ plan: { strokes: [{ tool: 'lighten', area: true, even: true }] } });
    for (const wrong of [{ what: 'stain', pick: 99 }, { what: 'dark face', pick: 1 }, { what: 'stain', pick: 1, tool: 'heal' }]) expect(withPicked({ action: 'strokes', strokes: [wrong] }, { what: 'stain', places }, photo)).toHaveProperty('wrong');
  });

  it('finds the stain that a person points at, wherever in it, and nothing on clean cloth', () => {
    for (const at of [{ x: 260, y: 140 }, { x: 250, y: 151 }]) expect(findStains(photo, at).map((one) => { const { x, y } = middleOf(one.outline, photo); return Math.hypot(x - 260, y - 140) < 6; })).toEqual([true]);
    expect(findStains(photo, { x: 90, y: 200 }).every((one) => one.score < 0.2)).toBe(true);
  });

  it('finds the gray place in a colored thing, and nothing where all has its color', async () => {
    const red = { ...photo, data: photo.data.map((v, i) => (i % 4 === 3 ? 255 : Math.hypot((i >> 2) % 400 - 120, Math.floor(i / 1600) - 200) < 26 ? photo.data[i - i % 4]! : v * [1, 0.45, 0.4][i % 4]!)) }, places = await offerPlaces(red, 'lost color', () => Promise.resolve([]));
    expect(places.length).toBe(1);
    expect(Math.hypot(middleOf(places[0]!.outline, red).x - 120, middleOf(places[0]!.outline, red).y - 200)).toBeLessThan(4);
  });

  it('finds a scratch from one end to the other and takes it out', async () => {
    const near = (x: number, y: number) => Math.abs(y - 60 - x * 0.3) / 1.044, scratched = { ...photo, data: photo.data.map((v, i) => { const x = (i >> 2) % 400, y = Math.floor(i / 1600); return i % 4 < 3 && x > 40 && x < 360 && near(x, y) < 1.2 ? 40 : v; }) };
    const places = await offerPlaces(scratched, 'thin line', () => Promise.resolve([])), at = places.findIndex(({ outline }) => outline.every((p) => near(p.x, p.y) < 7)), xs = places[at]?.outline.map((p) => p.x) ?? [0];
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(280);
    expect(strokePicked(places, { what: 'thin line', pick: at + 1 }, photo)).toMatchObject({ stroke: { tool: 'heal' } });
    expect(strokePicked(places, { what: 'thin line', pick: at + 1, resize: 'larger' }, photo)).toHaveProperty('wrong');
  });

  it('gives a cable and the dark line under the thing it comes out of a number each', async () => {
    const foot = (x: number) => 240 - 0.00556 * Math.max(0, x - 110) ** 2, cable = (x: number) => 195 + 0.15 * (x - 200) * Math.exp(-(x - 200) / 60) + 6 * (1 - Math.cos((x - 200) / 28));
    const lined = { ...photo, data: photo.data.map((v, i) => { const x = (i >> 2) % 400, y = Math.floor(i / 1600), off = x <= 200 ? Math.abs(y - foot(x)) / Math.hypot(1, 0.0111 * Math.max(0, x - 110)) : Math.abs(y - cable(x)); return i % 4 < 3 && x > 60 && x < 380 && off < 3.5 ? 40 : v; }) };
    const xs = (await offerPlaces(lined, 'thin line', () => Promise.resolve([]))).map(({ outline }) => outline.map((p) => p.x)), cables = xs.filter((one) => Math.max(...one) > 340);
    expect(cables.map((one) => Math.min(...one) > 160)).toEqual([true]);
  });

  it('finds a plain stain on yellow folded cloth as #1 and returns nothing on clean folded cloth', async () => {
    const yellowCloth = (withStain: boolean) => {
      const p = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4) };
      for (let i = 0; i < 400 * 300; i += 1) {
        const x = i % 400, y = Math.floor(i / 400), fold = 0.86 + 0.14 * Math.sin((x + y * 0.6) / 36), weave = 1 + ((x * 13 + y * 7) % 5 - 2) * 0.015;
        const stain = withStain ? Math.min(1, Math.max(0, (28 - Math.hypot(x - 210, y - 165)) / 4)) : 0;
        const r = 188 * fold * weave * (1 - 0.36 * stain), g = 140 * fold * weave * (1 - 0.50 * stain), b = 45 * fold * weave * (1 - 0.56 * stain);
        p.data.set([r, g, b, 255], i * 4);
      }
      return p;
    };
    expect(await offerPlaces(yellowCloth(false), 'stain', () => Promise.resolve([]))).toEqual([]);
    const places = await offerPlaces(yellowCloth(true), 'stain', () => Promise.resolve([]));
    expect(places.length).toBeGreaterThanOrEqual(1);
    const { x, y } = middleOf(places[0]!.outline, { width: 400, height: 300 });
    expect(Math.hypot(x - 210, y - 165)).toBeLessThan(8);
  });

  it('ranks a plain stain ahead of a fainter stain above it', async () => {
    const p = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4) };
    for (let i = 0; i < 400 * 300; i += 1) {
      const x = i % 400, y = Math.floor(i / 400), weave = 168 + ((x * 17 + y * 11) % 7 - 3);
      const faint = Math.min(1, Math.max(0, (19 - Math.hypot(x - 130, y - 75)) / 3));
      const plain = Math.min(1, Math.max(0, (28 - Math.hypot(x - 260, y - 215)) / 3));
      const r = weave * (1 - 0.14 * faint) * (1 - 0.35 * plain), g = weave * (1 - 0.22 * faint) * (1 - 0.48 * plain), b = weave * (1 - 0.34 * faint) * (1 - 0.62 * plain);
      p.data.set([r, g, b, 255], i * 4);
    }
    const places = await offerPlaces(p, 'stain', () => Promise.resolve([]));
    expect(places.length).toBeGreaterThanOrEqual(2);
    const first = middleOf(places[0]!.outline, p), second = middleOf(places[1]!.outline, p);
    expect(Math.hypot(first.x - 260, first.y - 215)).toBeLessThan(8);
    expect(Math.hypot(second.x - 130, second.y - 75)).toBeLessThan(8);
  });

  it('rejects repeating polka dots and flat dark logos, while keeping low-chroma grease and dark-red stains', async () => {
    const dots = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4) };
    const centers = [[100, 90], [200, 90], [300, 90], [150, 200], [250, 200]] as const;
    for (let i = 0; i < 400 * 300; i += 1) {
      const x = i % 400, y = Math.floor(i / 400), weave = 1 + ((x * 13 + y * 7) % 5 - 2) * 0.015;
      const dot = centers.reduce((m, [cx, cy]) => Math.max(m, Math.min(1, Math.max(0, (16 - Math.hypot(x - cx, y - cy)) / 2))), 0);
      dots.data.set([185 * weave * (1 - 0.36 * dot), 140 * weave * (1 - 0.50 * dot), 48 * weave * (1 - 0.56 * dot), 255], i * 4);
    }
    expect(await offerPlaces(dots, 'stain', () => Promise.resolve([]))).toEqual([]);

    const logo = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4) };
    for (let i = 0; i < 400 * 300; i += 1) {
      const x = i % 400, y = Math.floor(i / 400), weave = 1 + ((x * 13 + y * 7) % 5 - 2) * 0.05;
      const mark = Math.hypot(x - 200, y - 150) < 26;
      logo.data.set(mark ? [68, 42, 22, 255] : [185 * weave, 140 * weave, 48 * weave, 255], i * 4);
    }
    expect(await offerPlaces(logo, 'stain', () => Promise.resolve([]))).toEqual([]);

    const grease = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4) };
    for (let i = 0; i < 400 * 300; i += 1) {
      const x = i % 400, y = Math.floor(i / 400), n = 215 + ((x * 17 + y * 11) % 7 - 3);
      const s = Math.min(1, Math.max(0, (24 - Math.hypot(x - 220, y - 150)) / 3));
      grease.data.set([n * (1 - 0.25 * s), n * (1 - 0.27 * s), n * (1 - 0.30 * s), 255], i * 4);
    }
    const gPlaces = await offerPlaces(grease, 'stain', () => Promise.resolve([]));
    expect(gPlaces.length).toBeGreaterThanOrEqual(1);
    expect(Math.hypot(middleOf(gPlaces[0]!.outline, grease).x - 220, middleOf(gPlaces[0]!.outline, grease).y - 150)).toBeLessThan(8);

    const burgundy = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4) };
    const toSrgb = (v: number) => Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * (v ** (1 / 2.4)) - 0.055) * 255);
    for (let i = 0; i < 400 * 300; i += 1) {
      const x = i % 400, y = Math.floor(i / 400), grain = (((x * 19 + y * 23) % 5) - 2) * 0.0004;
      const s = Math.min(1, Math.max(0, (26 - Math.hypot(x - 200, y - 150)) / 3));
      const r = Math.max(0, 0.188 + grain) * (1 - 0.62 * s), g = Math.max(0, 0.0048 + grain) * (1 - 0.76 * s), b = Math.max(0, 0.0048 + grain) * (1 - 0.84 * s);
      burgundy.data.set([toSrgb(r), toSrgb(g), toSrgb(b), 255], i * 4);
    }
    const bPlaces = await offerPlaces(burgundy, 'stain', () => Promise.resolve([]));
    expect(bPlaces.length).toBeGreaterThanOrEqual(1);
    expect(Math.hypot(middleOf(bPlaces[0]!.outline, burgundy).x - 200, middleOf(bPlaces[0]!.outline, burgundy).y - 150)).toBeLessThan(8);
  });

  it('looks for something only when the wish says it plainly', () => {
    expect(['Take the coffee stain off the shirt', 'Her face is much too dark', 'The window is washed out, bring it down', 'The mug floats, give it a soft shadow', 'Remove the shadow under the mug', 'Remove the cable', 'Take the scratch off the wall', 'Make the wall blue'].map(faultIn)).toEqual(['stain', 'dark face', null, 'missing shadow', null, null, 'thin line', null]);
  });

  it('accepts keep:"shadow" through withPicked and notes existing shadows in offerWords', () => {
    const places = [{ outline: [{ x: 100, y: 200 }, { x: 200, y: 200 }], soft: 0, score: 0.7, hasShadow: true, lightFrom: 'left' as const }];
    expect(offerWords({ what: 'missing shadow', places })).toContain('already has a shadow');
    const answer = withPicked({ action: 'strokes', strokes: [{ what: 'missing shadow', pick: 1, keep: 'shadow' }] }, { what: 'missing shadow', places }, photo);
    const read = 'raw' in answer ? readHandPlan({ strokes: (answer.raw as { strokes: unknown }).strokes }, photo) : answer;
    expect(read).toMatchObject({ plan: { strokes: [{ tool: 'darken', keep: 'shadow', hold: 'none', lightFrom: 'left', amount: 1.5 }] } });
  });
});
