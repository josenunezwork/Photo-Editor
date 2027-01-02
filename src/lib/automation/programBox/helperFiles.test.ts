/** What a person is told of must be there, and only what they asked for leaves the app. The programs are as a model wrote them for real wishes. */
import { expect, it } from 'vitest';

import { withoutEmpty } from './emptyLayers';
import { withoutHelpers } from './helperFiles';
import { makeCommands } from './kit/commands';
import type { KitFolder } from './kit/folder';
import { change, fill, measure, type Picture } from './kit/pictures';
import { checkResultHead, type ProgramBoxOutcome, type ProgramBoxResult } from './programBox';

const WIDE = 800, HIGH = 1600;
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
const MUG = { id: 1, name: 'Mug', groups: [], left: 0, top: 0, width: WIDE, height: HIGH, opacity: 1, visible: true };
/** A dark mug on an even ground, as one layer of the open picture. */
const photo = change(fill(WIDE, HIGH, '#aab4c8'), (r, g, b, a, x, y) => (x > 300 && x < 700 && y > 600 && y < 1250 ? [90, 70, 60, a] : [r, g, b, a]));
async function ran(program: string, withEmpty = false, ask?: KitFolder['ask']): Promise<ProgramBoxOutcome> {
  const folder: KitFolder = {
    names: ['a.jpg'], results: [], print: () => undefined, letters: (_text, { size }) => fill(size * 4, size, '#4a3522'),
    read: name => (name === 'a.jpg' ? Promise.resolve({ ...photo, data: new Uint8ClampedArray(photo.data) }) : Promise.reject(new Error('none'))),
    open: { name: 'mug', width: WIDE, height: HIGH, layers: [...(withEmpty ? [{ ...MUG, id: 2, name: 'Retouch' }] : []), MUG] },
    readLayer: id => Promise.resolve(id === 1 ? new Uint8Array(photo.data) : new Uint8Array(photo.data.length)),
    ...(ask ? { ask } : {}),
  }, { names, runLines, said } = makeCommands(folder);
  await new makeFunction(...Object.keys(names), `"use strict"; return (async () => {${program}\n})()`)(...Object.values(names));
  await runLines();
  return { results: folder.results.map(({ bytes, ...head }) => ({ ...checkResultHead(head, bytes.length), bytes })), answer: said(), printed: '' };
}
const layer = ({ results }: ProgramBoxOutcome, name: string): Picture => { const one = results.find((made) => made.kind === 'layer' && made.name === name) as Extract<ProgramBoxResult, { kind: 'layer' }>; return { ...one, data: new Uint8ClampedArray(one.bytes) }; };

const GROUND_AND_SHADOW = `
const doc = await openFile();
const W = doc.width, H = doc.height;
const bottom = 1250;
const cx = 525, cy = bottom - 22;
const blob = (d, edge) => Math.max(0, 1 - Math.max(0, d - edge) / (1 - edge));
const shadow = change(fill(W, H, 'transparent'), (r, g, b, a, x, y) => {
  const soft = blob(Math.hypot((x - cx - 60) / 450, (y - cy) / 115), 0.2);
  const contact = blob(Math.hypot((x - cx) / 295, (y - cy) / 48), 0.5);
  const alpha = 0.28 * soft * soft + 0.38 * contact * contact;
  return [92, 66, 40, Math.round(255 * Math.min(0.6, alpha))];
});
doc.add(fill(W, H, '#d9c3a0'), {name: 'Warm sand ground', left: 0, top: 0});
doc.add(shadow, {name: 'Soft shadow', left: 0, top: 0});
await doc.saveCopy();
answer({say: 'Your mug now stands on a warm sand colored ground with a soft shadow beneath it.', did: 'done'});`;
const SHADOW_AND_WORDS = `
const doc = await openFile();
const mug = doc.one('Mug').picture();
const W = doc.width, H = doc.height;
const shadow = change(fill(W, H, 'transparent'), (r, g, b, a, x, y) => {
  const wide = Math.hypot((x - 665) / 370, (y - 1228) / 85);
  const soft = (d, from) => { const t = Math.max(0, Math.min(1, (1.25 - d) / (1.25 - from))); return t * t * (3 - 2 * t); };
  return [78, 56, 34, Math.round(0.28 * soft(wide, 0.3) * 255)];
});
doc.add(shadow, {name: 'Mug shadow', left: 0, top: 0});
const text = cut(words('Hand Made', {size: 64, color: '#4a3522'}));
doc.add(text, {name: 'Hand Made', left: 72, top: 72});
savePicture(doc.draw(), 'preview.png');
doc.saveCopy();
answer({say: 'I added a soft shadow under the mug and wrote "Hand Made" small in the top left corner.', did: 'done'});`;

it('paints the shadow that a program paints on a clear picture', async () => {
  const shadow = layer(await ran(GROUND_AND_SHADOW), 'Soft shadow');
  expect(measure(shadow).filled).toBeGreaterThan(0.01);
  expect(shadow.data[(1228 * WIDE + 525) * 4 + 3]).toBeGreaterThan(120);
  expect(shadow.data[3]).toBe(0);
});

it('hands out the layers, and not the picture that the program made of them for itself', async () => {
  const outcome = await ran(SHADOW_AND_WORDS), names = (wished: string): string[] => withoutHelpers(outcome, wished, ['mug']).results.map(({ name }) => name);
  expect(names('ad a soft shadw under the mug and write Hand Made small top left')).toEqual(['Mug shadow', 'Hand Made']);
  expect(names('Add a shadow, and give me a png of it too')).toContain('preview.png');
  // Under another name it is the same picture.
  const named = await ran(SHADOW_AND_WORDS.replace('preview.png', 'mug-shadow.png'));
  expect(withoutHelpers(named, 'add a shadow', []).results).toHaveLength(2);
  const told = { ...named, answer: { ...named.answer!, say: 'Done. mug-shadow.png is a flat one of it.' } };
  expect(withoutHelpers(told, 'add a shadow', [])).toBe(told);
});

it('keeps every picture that may be the result', () => {
  const picture = (name: string): ProgramBoxResult => ({ kind: 'picture', name, width: 1, height: 1, quality: null, bytes: new Uint8Array(4) }), of = (names: string[], did: 'done' | null = 'done', given: string[] = []) => withoutHelpers({ results: names.map(picture), answer: did && { did, say: 'Done.', value: null }, printed: '' }, 'all on white', given).results.map(({ name }) => name);
  expect(of(['preview.png'])).toEqual(['preview.png']);
  expect(of(['mug.jpg', 'vase-preview.jpg', 'test tube.jpg'])).toEqual(['mug.jpg', 'vase-preview.jpg', 'test tube.jpg']);
  expect(of(['mug.jpg', 'preview-2.png'])).toEqual(['mug.jpg']);
  // Their own photos are called so.
  expect(of(['test-1.jpg', 'test-2.jpg', 'mug.jpg'], 'done', ['test-1.jpg', 'test-2.jpg', 'mug.jpg'])).toHaveLength(3);
  expect(of(['check.jpg', 'stripe.jpg'], 'done', ['cloth/check.jpg', 'cloth/stripe.jpg'])).toHaveLength(2);
  expect(of(['mug.jpg', 'preview.png'], null)).toEqual(['mug.jpg', 'preview.png']);
});

it('keeps the open picture drawn in other states than the one that is handed back', async () => {
  const kept = async (steps: string, wished: string): Promise<string[]> => withoutHelpers(await ran(`const doc = await openFile(), W = doc.width, H = doc.height; ${steps} answer({say: 'Here they are.', did: 'done'});`), wished, []).results.flatMap(one => (one.kind === 'picture' ? [one.name] : []));
  expect(await kept("const g = doc.add(fill(W, H, '#f5efe0'), {name: 'Ground'}); savePicture(doc.draw(), 'cream.jpg'); g.setPicture(fill(W, H, '#888888')); savePicture(doc.draw(), 'gray.jpg'); g.setPicture(fill(W, H, '#3355aa')); savePicture(doc.draw(), 'blue.jpg'); doc.saveCopy();", 'show me the mug on cream, on gray and on blue')).toEqual(['cream.jpg', 'gray.jpg', 'blue.jpg']);
  expect(await kept("const t = doc.add(fill(90, 20, '#ff0000'), {name: 'Sale'}); doc.saveCopy(); t.remove(); savePicture(doc.draw(), 'plain.jpg');", 'write SALE on it and give me one without the word as well')).toEqual(['plain.jpg']);
  expect(await kept("const t = doc.add(fill(90, 20, '#ff0000'), {name: 'Sale'}); savePicture(doc.draw(), 'pale.jpg'); t.opacity = 0.5; doc.saveCopy();", 'a pale and a strong one')).toEqual(['pale.jpg']);
  expect(await kept("doc.add(fill(90, 20, '#ff0000'), {name: 'Sale'}); doc.saveCopy(); const d = doc.draw(); d.data.fill(99, 0, 4000); savePicture(d, 'striped.jpg');", 'write SALE on it, and one with a stripe')).toEqual(['striped.jpg']);
  expect(await kept("doc.add(fill(90, 20, '#ff0000'), {name: 'Sale'}); doc.saveCopy(); savePicture(doc.draw(), 'flat.jpg');", 'write SALE on it')).toEqual([]);
});

const layers = ({ results }: ProgramBoxOutcome): string[] => results.map(({ name }) => name);
const SAND = "const doc = await openFile(); doc.add(fill(doc.width, doc.height, '#d9c3a0'), {name: 'Sand ground'});", CLEAR = "fill(9, 9, 'transparent')";
it.each([
  ['Soft shadow', 'The mug has a soft shadow.', '', true],
  ['Soft shadow', 'Done.', 'sand, and a soft shadow', true],
  ['Glow for the mug', 'The ground is sand now. The colors of the handle are as they were.', '', false],
  ['Warm light', 'The ground is a light sand now.', '', false],
  ['Soft shadow', 'The ground is a soft sand now. The handle is cleaner.', 'on sand', false],
])('sends an empty layer back only when it is named by all of its own words: %s, %s', async (name, say, wished, isNamed) => {
  const outcome = await ran(`${SAND} doc.add(${CLEAR}, {name: '${name}'}); doc.saveCopy(); answer({say: '${say}', did: 'done'});`);
  expect(layers(outcome)).toEqual(['Sand ground']);
  const back = (): ProgramBoxOutcome => withoutEmpty(outcome, wished, true);
  if (isNamed) expect(back).toThrow(expect.objectContaining({ code: 'program', detail: expect.stringContaining(`“${name}”`) as unknown })); else expect(back().answer!.say).toContain(say);
  const told = withoutEmpty(outcome, wished, false).answer!.say;
  expect([told.startsWith(say), told.includes(`“${name}”`)]).toEqual([true, true]);
});

it('speaks of no empty layer that was taken out again, or was painted under another name', async () => {
  for (const [then, left] of [['one.remove()', ['Sand ground']], ["one.name = 'Shade'; one.setPicture(fill(9, 9, '#000000'))", ['Sand ground', 'Shade']]] as const) {
    const outcome = await ran(`${SAND} const one = doc.add(${CLEAR}, {name: 'Layer 2'}); ${then}; doc.saveCopy(); answer({say: 'Done.', did: 'done'});`);
    expect([layers(outcome), outcome.answer!.missing]).toEqual([left, undefined]);
  }
  const renamed = await ran(`${SAND} doc.add(${CLEAR}, {name: 'Layer 2'}).name = 'Shade'; doc.saveCopy(); answer({say: 'Done.', did: 'done'});`);
  expect(renamed.answer!.missing).toEqual(['Shade']);
});

it('goes on quietly where one photo of many has nothing to take away', async () => {
  const outcome = await ran(`for (const [n, has] of [false, true, false].entries()) { const doc = newFile({width: 20, height: 20}); doc.add(fill(20, 20, '#eeeeee'), {name: 'Ground'}); doc.add(has ? fill(3, 3, '#ffffff') : fill(3, 3, 'transparent'), {name: 'Dust'}); savePicture(doc.draw(), 'photo-' + n + '.jpg'); } answer({say: 'The dust is gone from all of them.', did: 'done'});`);
  expect(withoutEmpty(outcome, 'take the dust away', true)).toBe(outcome);
});

it('refuses layers of which nobody would see anything, and keeps an empty one that was asked for', async () => {
  const add = (how: string, ask?: KitFolder['ask']): Promise<ProgramBoxOutcome> => ran(`const doc = await openFile(); ${how}; doc.saveCopy(); answer({say: 'Done.', did: 'done'});`, false, ask), clear = "fill(9, 9, 'transparent')";
  await expect(add(`doc.add(${clear}, {name: 'Soft shadow'})`)).rejects.toThrow(/“Soft shadow” is empty/u);
  await expect(add(`doc.add(fill(9, 9, '#000000'), {name: 'Dot'}).setPicture(${clear})`)).rejects.toThrow(/“Dot”/u);
  await expect(add("doc.add(fill(9, 9, '#000000'), {name: 'Dot', left: 5000})")).rejects.toThrow(/“Dot”/u);
  // While a picture is still a stand-in, an empty layer made after it passes without being handed back; once real, or before any stand-in, it still throws.
  const standInAsk: KitFolder['ask'] = () => Promise.resolve({ header: { same: true }, payload: new Uint8ClampedArray(0) });
  const realAsk: KitFolder['ask'] = () => Promise.resolve({ header: { step: 's1' }, payload: new Uint8ClampedArray(photo.data) });
  const whileStandIn = await add(`await imagine(await readPicture('a.jpg'), 'a soft shadow'); doc.add(${clear}, {name: 'Dot'})`, standInAsk);
  expect([layers(whileStandIn), whileStandIn.answer!.missing]).toEqual([[], ['Dot']]);
  expect(() => withoutEmpty(whileStandIn, 'a dot', true, false)).toThrow(expect.objectContaining({ detail: expect.stringContaining('“Dot”') as unknown }));
  expect(() => withoutEmpty(whileStandIn, 'a dot', true, true)).not.toThrow();
  await expect(add(`await imagine(await readPicture('a.jpg'), 'a soft shadow'); doc.add(${clear}, {name: 'Dot'})`, realAsk)).rejects.toThrow(/“Dot” is empty/u);
  await expect(ran(`const doc = await openFile(); doc.add(${clear}, {name: 'Dot'}); doc.saveCopy(); await imagine(await readPicture('a.jpg'), 'a soft shadow');`, false, standInAsk)).rejects.toThrow(/“Dot” is empty/u);
  await expect(add(`await imagine(await readPicture('a.jpg'), 'a soft shadow'); doc.one('Mug').hidden = true; doc.add(${clear}, {name: 'Dot'})`, standInAsk)).rejects.toThrow(/what is there stays as it is/u);
  const asked = await add(`doc.add(${clear}, {name: 'Layer', empty: true}).name = 'Retouch'`);
  expect([layers(asked), asked.answer!.missing]).toEqual([['Retouch'], undefined]);
  // First laid, then painted.
  const later = await add(`doc.add(${clear}, {name: 'Dot'}).setPicture(fill(9, 9, '#000000'))`);
  expect([layers(later), later.answer!.missing]).toEqual([['Dot'], undefined]);
});

it('changes the painted pixels alone, and all of a clear picture that was made to be painted', async () => {
  const dot = fill(2, 1, '#102030'); dot.data.fill(0, 4);
  expect([...change(dot, () => [9, 9, 9, 255]).data]).toEqual([9, 9, 9, 255, 0, 0, 0, 0]);
  expect([...change(fill(1, 1, 'transparent'), () => [9, 9, 9, 255]).data]).toEqual([9, 9, 9, 255]);
  const empty = { ...fill(1, 1, '#000000'), data: new Uint8ClampedArray(4) };
  expect([...change(empty, () => [20, 20, 20, 255]).data]).toEqual([0, 0, 0, 0]);
  // An empty layer among those of the open file.
  for (const to of ['[r + 10, g, b - 10]', '[r + 10, g, b - 10, a]']) {
    const warmer = await ran(`const doc = await openFile(); for (const one of doc.all()) one.setPicture(change(one.picture(), (r, g, b, a) => ${to})); doc.saveCopy(); answer({say: 'Warmer.', did: 'done'});`, true);
    expect([layers(warmer), warmer.answer!.missing]).toEqual([['Mug'], undefined]);
  }
});
