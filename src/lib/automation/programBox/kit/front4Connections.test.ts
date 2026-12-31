/** As connections.test.ts, for the ways in that front 4 alone has: each with all that is a place there, and all that is a picture. */
import { expect, it } from 'vitest';

import { at, isGreen, made, named } from './lines.harness';

/** All green; and the blue thing at the left as a mask of one's own. */
const GREEN = '[40, 160, 70, 255]', COVER = 'Array.from({length: 320 * 240}, (_, p) => (p % 320 >= 60 && p % 320 < 140 && p >= 320 * 60 && p < 320 * 180 ? 1 : 0))';
/** `isRound`: its box is another one. */
const PLACES_4: readonly { readonly is: string; readonly gives: string; readonly isRound?: true }[] = [
  { is: 'a number', gives: '1' }, { is: 'a find', gives: 'found[1]' }, { is: 'a box', gives: '[60, 60, 140, 180]' }, { is: 'a circle', gives: '{cx: 100, cy: 120, r: 50}', isRound: true }, { is: 'an outline', gives: '[[60, 60], [140, 60], [140, 180], [60, 180]]' },
  { is: 'a list', gives: '[[60, 60, 140, 120], [60, 120, 140, 180]]' }, { is: 'a place of a line', gives: 'photo.only([60, 60, 140, 180])' }, { is: 'a mask', gives: 'await found[1].mask' }, { is: 'a mask of the deep floor', gives: 'px.invert(px.invert(await found[1].mask))' }, { is: 'a mask of one’s own', gives: `(() => { const all = ${COVER}; return {width: 320, height: 240, data: all}; })()` },
], TAKERS_4 = ["photo.text('Set', {at: {under: place}})", "photo.text('Set', {at: {beside: place}, bold: true})", "photo.place('green.png', {fills: 0.1, at: {above: place}})", "photo.place('green.png', {fills: 0.1, at: {on: place}, shadow: true})", "photo.label([{at: place, say: 'Blue'}], {keep: 2})", "photo.label([{at: place, height: '28 cm'}], {as: 'sizes'})", 'photo.arrow([20, 20], place)', "photo.measure(place, 2, '12 cm')"];
it.each(TAKERS_4.flatMap((line) => PLACES_4.map((giver) => ({ line, ...giver }))))('$is goes into $line', async ({ gives, isRound, line }) => {
  const [one] = await made(`const place = ${gives}; ${line}`, ['green.png'], 4), [same] = await made(`const place = found[1]; ${line}`, ['green.png'], 4), print = (one: { readonly bytes: Uint8Array | Uint8ClampedArray } | undefined): string => Buffer.from(one!.bytes).toString('base64');
  if (!isRound) expect(print(one) === print(same)).toBe(true);
  const [was] = await made('photo.contrast(0)', [], 4);
  expect(print(one) === print(was)).toBe(false);
});
it.each([
  ['a line', `photo.change(() => ${GREEN})`], ['what `await` gives of a line', `await photo.change(() => ${GREEN})`], ['a picture of the kit', "fill(320, 240, '#28a046')"], ['a promise of one', "(async () => fill(320, 240, '#28a046'))()"], ['a file by its name', "'green.png'"], ['a file that is open', "open('green.png')"], ['what a line is for, alone', "await open('green.png').alone"],
  ['a picture of the deep floor', "px.contrast(fill(320, 240, '#28a046'), 0)"], ['a layered file that is drawn', "(() => { const doc = newFile({width: 320, height: 240}); doc.add(fill(320, 240, '#28a046')); return doc.draw(); })()"]
])('%s is placed by a thing, with a shadow', async (_, gives) => {
  const all = await made(`const own = ${gives}; photo.place(own, {fills: 0.15, at: {above: 1}, shadow: {strength: 0.5, soft: 2, down: 4}}).save('out.png')`, ['green.png'], 4), one = named(all, 'out.png');
  let many = 0;
  for (let y = 0; y < 60; y += 1) for (let x = 60; x < 140; x += 1) if (isGreen(at(one, x, y))) many += 1;
  expect([many > 100, isGreen(at(one, 100, 120)), isGreen(at(one, 220, 120))]).toEqual([true, false, false]);
});
it('a layer out of the list of a layered file is placed as it is', async () => {
  const [one] = await made("photo.place((await layers('a.psd').all).find(({name}) => name === 'Photo'), {fills: 0.15, at: {above: 1}})", [], 4), [r, , b] = at(one!, 100, 30);
  expect([Math.abs(r! - 80) < 8, Math.abs(b! - 180) < 8]).toEqual([true, true]);
});
