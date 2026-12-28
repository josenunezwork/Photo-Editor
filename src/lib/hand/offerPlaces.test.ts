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
