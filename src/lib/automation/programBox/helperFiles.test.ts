/** What a person is told of must be there, and only what they asked for leaves the app. The programs are as a model wrote them for real wishes. */
import { expect, it } from 'vitest';

import { withoutHelpers } from './helperFiles';
import { makeCommands } from './kit/commands';
import type { KitFolder } from './kit/folder';
import { change, fill, measure, type Picture } from './kit/pictures';
import { checkResultHead, type ProgramBoxOutcome, type ProgramBoxResult } from './programBox';

const WIDE = 800, HIGH = 1600;
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
/** A dark mug on an even ground, as one layer of the open picture. */
const photo = change(fill(WIDE, HIGH, '#aab4c8'), (r, g, b, a, x, y) => (x > 300 && x < 700 && y > 600 && y < 1250 ? [90, 70, 60, a] : [r, g, b, a]));
async function ran(program: string, name = 'Mug'): Promise<ProgramBoxOutcome> {
  const folder: KitFolder = {
    names: [], results: [], print: () => undefined, letters: (_text, { size }) => fill(size * 4, size, '#4a3522'), read: () => Promise.reject(new Error('none')),
    open: { name: 'mug', width: WIDE, height: HIGH, layers: [{ id: 1, name, groups: [], left: 0, top: 0, width: WIDE, height: HIGH, opacity: 1, visible: true }] },
    readLayer: () => Promise.resolve(new Uint8Array(photo.data)),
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
  const outcome = await ran(SHADOW_AND_WORDS), names = (wished: string): string[] => withoutHelpers(outcome, wished).results.map(({ name }) => name);
  expect(names('ad a soft shadw under the mug and write Hand Made small top left')).toEqual(['Mug shadow', 'Hand Made']);
  expect(names('Add a shadow, and give me a png of it too')).toContain('preview.png');
  // Under another name it is the same picture.
  const named = await ran(SHADOW_AND_WORDS.replace('preview.png', 'mug-shadow.png'));
  expect(withoutHelpers(named, 'add a shadow').results).toHaveLength(2);
  const told = { ...named, answer: { ...named.answer!, say: 'Done. mug-shadow.png is a flat one of it.' } };
  expect(withoutHelpers(told, 'add a shadow')).toBe(told);
});

it('keeps every picture that may be the result', () => {
  const picture = (name: string): ProgramBoxResult => ({ kind: 'picture', name, width: 1, height: 1, quality: null, bytes: new Uint8Array(4) }), of = (names: string[], did: 'done' | null = 'done') => withoutHelpers({ results: names.map(picture), answer: did && { did, say: 'Done.', value: null }, printed: '' }, 'all on white').results.map(({ name }) => name);
  expect(of(['preview.png'])).toEqual(['preview.png']);
  expect(of(['mug.jpg', 'vase-preview.jpg', 'test tube.jpg'])).toEqual(['mug.jpg', 'vase-preview.jpg', 'test tube.jpg']);
  expect(of(['mug.jpg', 'preview-2.png'])).toEqual(['mug.jpg']);
  expect(of(['mug.jpg', 'preview.png'], null)).toEqual(['mug.jpg', 'preview.png']);
});

it('refuses an empty layer, and one that lies outside, by its name', async () => {
  const add = (how: string): Promise<ProgramBoxOutcome> => ran(`const doc = await openFile(); ${how}; doc.saveCopy();`), clear = "fill(9, 9, 'transparent')";
  await expect(add(`doc.add(${clear}, {name: 'Soft shadow'})`)).rejects.toThrow(/“Soft shadow” is empty/u);
  await expect(add(`const one = doc.add(fill(9, 9, '#000000'), {name: 'Dot'}); one.setPicture(${clear})`)).rejects.toThrow(/“Dot” is empty/u);
  await expect(add("doc.add(fill(9, 9, '#000000'), {name: 'Dot', left: 5000})")).rejects.toThrow(/“Dot” lies wholly outside/u);
  expect((await add(`doc.add(${clear}, {name: 'Layer', empty: true}).name = 'Retouch'`)).results).toMatchObject([{ kind: 'layer', name: 'Retouch' }]);
});

it('changes the painted pixels alone where there are some, and says so when nothing was painted', () => {
  const dot = fill(2, 1, '#102030'); dot.data.fill(0, 4);
  expect([...change(dot, () => [9, 9, 9, 255]).data]).toEqual([9, 9, 9, 255, 0, 0, 0, 0]);
  expect(() => change(fill(2, 1, 'transparent'), () => [9, 9, 9])).toThrow('[r, g, b, a]');
});
