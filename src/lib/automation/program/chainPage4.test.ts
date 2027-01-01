/** The guide for front 4 tells what the kit does: each step, option and name of it is held against the kit, and each example is run in it, with the deep library handed in. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { FOR_ALL_PAGE_4 } from '@/lib/automation/askDesk/forAll';
import { deskPage } from '@/lib/automation/askDesk/page';
import { recipeFiles } from '@/lib/automation/lineRecipe/recipeFiles';
import { MORE_4, SCOPE_4, TAKES, TAKES_4 } from '@/lib/automation/programBox/kit/lineFront';
import { LEFT_SCOPE_4, SECOND, stepNamed, stepWord } from '@/lib/automation/programBox/kit/lineNames';
import { made, names, ran, shelfOf, type Start } from '@/lib/automation/programBox/kit/lines.harness';
import { fill } from '@/lib/automation/programBox/kit/pictures';
import { TABLE_FILE } from '@/lib/automation/programBox/kit/setPlan';
import { pixelNames } from '@/lib/automation/programBox/pixelKit/pixelKit';
import { linePage, LINE_PAGE } from '@/lib/automation/projectGist/line';

import { chainPage, chainRest, partsFor } from './chainPage';
import { CHAIN_EXAMPLES_4, FAMILIES_4, LAYER_PART_4, MIXED_EXAMPLES_4, SET_PART_4 } from './chainPage4';
import { WAITING } from './chainPage4.waits.harness';
import { photoGuide } from './photoGuide';
import { promptFor } from './programTask';

const read = (path: string): string => readFileSync(`src/lib/automation/${path}`, 'utf8').trim(), page = ['PAGE.md', 'PHOTO.md'].map((name) => read(`programBox/kit/${name}`)).join('\n\n');
const SEVERAL = { about: 'a.jpg: photo, 320 × 240\nb.jpg: photo, 320 × 240' }, LAYERED = { about: 'menu.psd:\nTitle, Photo' }, ONE = { about: 'a.jpg: photo, 320 × 240' };
const guide = chainPage(page, 4), all = [guide, SET_PART_4, LAYER_PART_4].join('\n\n'), desk = deskPage(read('askDesk/DESK-4.md'), page, true, { words: 'red', ...SEVERAL }, 4);
/** A program, or a call in the text, between back ticks. */
const codeIn = (text: string): string[] => [...[...text.matchAll(/```js\n([\s\S]*?)```/gu)].map(([, code]) => code!), ...[...text.replaceAll(/```js\n[\s\S]*?```/gu, '').matchAll(/`([^`\n]+)`/gu)].map(([, code]) => code!)];
const PLAIN = new Set(['forEach', 'filter', 'find', 'map', 'slice', 'join', 'all', 'log', 'min', 'max', 'hypot']);
const start = (more: Start = {}): Start => ({ front: 4, ...more, files: { ...Object.fromEntries(['badge.png', 'swatch.jpg', 'green.png'].map((name) => [name, fill(320, 240, '#28a046')])), ...more.files } });

it('keeps the text of front 3 to the letter: the app speaks it, and measures were taken with it', () => {
  const print = (text: string): string => createHash('sha256').update(text).digest('hex');
  expect([chainPage(page), partsFor(page, SEVERAL), partsFor(page, LAYERED)].map((text) => [text.length, print(text)])).toEqual([
    [17_996, '86b250dfa3b321831d5887328f7dd62db42e4ecf11bcea449ca4292f02e04a76'], [581, 'd033be9537a90536c922b136884a281950b115cb4251e32d9c078fe3962dd373'], [1233, '33c83303be8566e1d0c11e74156da3cbd028ac1f19ada3fd4267ec6449626a7b'],
  ]);
  expect(chainPage(page, 3)).toBe(chainPage(page));
});

it('stays under the cap for one photo, also with each part', () => {
  for (const about of [ONE, SEVERAL, LAYERED]) expect([guide, partsFor(page, about, 4)].join('\n\n').length).toBeLessThan(18_000);
});

it('tells no step and no option that the kit has not, each by the first word of front 4', () => {
  const told = new Map<string, Set<string>>();
  for (const code of codeIn(all).filter((one) => !one.startsWith('px.'))) for (const [call, name, args] of code.matchAll(/(?<!\bpx|\bpage|\bPromise|\bMath)\.(\w+)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/gu)) {
    if (/^\.(?:same|odd|groups|alike|each|sheet|check|set|sizes)\(/u.test(call) || (PLAIN.has(name!) && !(name === 'find' && !args!.includes('=>')) && !(name === 'join' && args === 'place'))) continue;
    const options = told.get(name!) ?? new Set<string>();
    told.set(name!, options);
    for (const [, inside] of args!.matchAll(/(?:^|, )\{([^{}]*)\}$/gu)) for (const [, option] of inside!.matchAll(/(?:^|, )(\w+)(?=:|,|$)/gu)) options.add(option!);
  }
  expect(told.size).toBeGreaterThan(24);
  for (const [name, options] of told) {
    if (name === 'save' && options.has('format')) continue;
    const step = stepNamed(name) as keyof typeof TAKES, all: Readonly<Record<string, { readonly how?: readonly string[]; readonly trial?: readonly string[] }>> = { ...TAKES, ...TAKES_4 }, more = (MORE_4 as Readonly<Record<string, readonly string[]>>)[step] ?? [];
    expect([name, step in all, stepWord(4, step)]).toEqual([name, true, name]);
    const { how = [], trial = [] } = all[step]!;
    // `cx, cy, r` are a circle, not options.
    expect([name, [...options].filter((one) => !['cx', 'cy', 'r'].includes(one) && ![...how, ...trial, ...more].includes(one))]).toEqual([name, []]);
  }
});

it('names nothing that has left the scope, no second word, and only first names of the library', () => {
  const firsts = new Set(pixelNames(() => null)), px = [...all.matchAll(/\bpx\.(\w+)/gu)].map(([, name]) => name!);
  expect(FAMILIES_4.length).toBe(13);
  expect(px.filter((name) => !firsts.has(name))).toEqual([]);
  for (const text of [all, desk]) {
    const called = codeIn(text).filter((one) => !one.startsWith('px.')).flatMap((code) => [...code.matchAll(/(?<![.\w'"])([a-z]\w*)\(/gu)].map(([, name]) => name!)), known = new Set<string>([...SCOPE_4, 'for', 'function']);
    expect([...new Set(called)].filter((name) => name in LEFT_SCOPE_4)).toEqual([]);
    expect(called.filter((name) => !known.has(name))).toEqual([]);
    expect([...text.matchAll(/(?<=[\])\w])\.(write|away|color|ground|turn|reword|like|soften|alone)\(/gu)].map(([one]) => one)).toEqual([]);
  }
  expect(Object.keys(SECOND)).toEqual(expect.arrayContaining(['text', 'erase', 'recolor', 'background']));
});

it.each([...CHAIN_EXAMPLES_4, ...MIXED_EXAMPLES_4])('runs the example: %s', async (_wish, line) => {
  // Places of the guide are of a photo of 1000: the small one of this harness gets them at its own size.
  const { results, said } = await ran(line.replace("'badge.png'", "'green.png'").replaceAll(/\d{3}/gu, (one) => (line.includes('cx:') ? Math.round(Number(one) / 2).toString() : one)), [], start());
  // An example that only answers a question gives its sentence and no picture; every other one gives a picture.
  if (/(?<![.\w])say\(/u.test(line)) expect([results.filter(({ kind }) => kind === 'picture').length, said()!.say.length > 10]).toEqual([0, true]);
  else expect(results.filter(({ kind }) => kind === 'picture').length).toBeGreaterThan(0);
  if (line.includes('.say(')) expect(said()!.say.length).toBeGreaterThan(10);
});

const table = { is: 'creative-gates-set-table', version: 1, counted: 4, mostLarger: 2, rows: ['a.jpg', 'b.jpg', 'c.jpg'].map((name) => ({ name, width: 320, height: 240, box: [60, 60, 140, 180], fills: 0.5, foot: 0.75, ground: '#c8c8c4', brightness: 0.7, sharpness: 0.8, colors: [], kind: 'plain' })), groups: null, steps: { usual: { size: 0.5, foot: 0.75, center: 0.5, middle: 0.5, ground: [200, 200, 196], shadow: 0 }, each: Array.from({ length: 3 }, () => ({ off: {}, isOddSize: false, words: [] })) } };
/** Cuts what is asked for out of the photo as it is, a block. */
const block: Start['ask'] = (header) => { const { box: { bottom, left, right, top } } = header as unknown as { readonly box: Readonly<Record<'bottom' | 'left' | 'right' | 'top', number>> }, [l, t, r, b] = [Math.max(left, 60), Math.max(top, 60), Math.min(right, 140), Math.min(bottom, 180)]; return Promise.resolve({ header: { left: l, top: t, width: r - l, height: b - t, foot: b, step: 'cut' }, payload: new Uint8ClampedArray(fill(r - l, b - t, '#2846aa').data) }) as never; };
const SHOP: Start = { front: 4, ask: block, files: { [TABLE_FILE]: table } }, MORE = ['b.jpg', 'c.jpg'], KIND = { groups: [{ letter: 'A', names: ['a.jpg', 'b.jpg', 'c.jpg'], middle: 'a.jpg', hardest: 'b.jpg', hard: '', words: 'plain' }], odd: [] };
it.each([
  "const [first] = await photos.facts; say(['name', 'width', 'height', 'box', 'fills', 'foot', 'ground', 'brightness', 'sharpness', 'colors', 'kind'].filter((one) => !(one in first)).join() || 'all there')",
  "const usual = await photos.usual; say('ground' in usual ? 'all there' : 'none')",
  "await photos.odd('ground'); say('all there')",
  "const [one] = await photos.groups('kind'); say(one.name !== undefined && one.photos.length ? 'all there' : 'none')",
  "await photos.alike(); say('all there')",
  "const {pass, fail} = await photos.check({ground: '#c8c8c4', fills: 0.5, size: [200, 200], sharpness: 0.1, weight: 900}); say(fail.every(({name, why}) => name && why) && pass !== undefined ? 'all there' : 'none')",
])('a set has what its part tells: %s', async (program) => {
  expect((await ran(program, MORE, { ...SHOP, files: { ...SHOP.files, [TABLE_FILE]: { ...table, groups: KIND } } })).said()!.say).toBe('all there');
});
it('a set is made one, laid on a sheet and saved as its part tells', async () => {
  expect((await made('photos.each((one) => one.light(0.2))', MORE, SHOP)).length).toBe(3);
  expect((await made("photos.sheet({labels: ['1', '2', '3'], columns: 2})", MORE, SHOP)).length).toBe(1);
  expect(names(await made("photos.save({format: 'png', weight: 300, name: (one, n) => 'shop-' + n + '.png'})", MORE, SHOP))).toEqual(['shop-0.png', 'shop-1.png', 'shop-2.png']);
  expect((await made("photos.same({ground: '#ffffff', size: [300, 300], fills: 0.5, foot: 0.8, light: 0.6})", MORE, SHOP)).length).toBe(3);
  expect(names(await made('photos.slice(-1).same(await photos.usual)', MORE, SHOP))).toEqual(['c-new.jpg']);
});

it('a layered file is the list and the many files that its part tells', async () => {
  const [, line] = /`(for \(const layer of [^`]*)`/u.exec(LAYER_PART_4)!, layer = "const [one] = await layers('a.psd').all; say(['name', 'kind', 'text', 'box', 'hidden', 'data'].filter((key) => !(key in one)).join() || 'all there')";
  expect(names(await made(line!.replace('sheet.psd', 'a.psd'), [], start())).sort()).toEqual(['Bag.png', 'Paper.png', 'Photo.png']);
  expect((await ran(layer, [], start())).said()!.say).toBe('all there');
  expect((await made("layers('a.psd').each([{name: 'one', file: 'green.png'}, {name: 'two', file: 'green.png'}], (row) => ({Photo: row.file})).sizes('4:5', 'story')", [], start())).length).toBe(6);
  expect((await made("layers('a.psd').set({Photo: 'green.png', Paper: '#2f6b46', Bag: null}).sizes('4:5')", [], start())).length).toBe(4);
  expect((await made("layers('a.psd').set({Bag: null}).check(brand)", [], start({ desk: false, files: Object.fromEntries((({ names: own, read: get }) => own.map((name) => [name, JSON.parse(new TextDecoder().decode((get(name) as { bytes: Uint8Array }).bytes)) as unknown]))(recipeFiles({ brand: { colors: ['#ffffff'], fonts: [] } }))) }))).length).toBeGreaterThan(0);
});

it.each([
  'found[1].erase()', "photo.text(['Spring', 'Sunday'], {as: 'badge', at: 'top right', color: '#223344', keep: []})", "photo.place('green.png', {at: 'top left', fills: 0.2, opacity: 0.6, keep: found[1]})",
  "photo.print('green.png', [[70, 70], [130, 70], [130, 120], [70, 120]], {on: 'flat', size: 'small', at: [0.5, 0.5]})", "photo.only([60, 60, 140, 180]).replaceText('old', 'new')", 'found[1].scale(1.2)', 'found[1].move(20, 0)', 'photo.flip()',
  "found[1].match('green.png', {light: 0.5, color: 0.5, shadow: 0.5})", 'photo.light({white: [0, 0, 40, 40]})', 'photo.blur(0.4, {keep: found[1]})', "found[1].background('#ffffff', {on: 'wall'})", "photo.fit('banner')", 'photo.rotate(-3, {level: true})',
  'photo.laidFlat([[60, 60], [140, 60], [140, 180], [60, 180]], (front) => front.only([70, 70, 120, 120]).light(0.3))', "together([found[1], found[2]], {size: [600, 400], ground: '#ffffff', gap: 0.1, tall: 'alike', labels: ['A', 'B']})",
  'const page = newFile({width: 200, height: 160}); page.add(await photo, {left: 0, top: 0}); open(page.draw())', "photo.find([100, 100]).recolor((x, y) => (x > 0.5 ? '#aa2222' : '#22aa22'))", 'photo.without(found[2]).light(0.3)', "photo.text('Sale', {bold: true, keep: []})", "photo.place('green.png', {shadow: 0.5})", 'found[1].shadow({strength: 0.5, soft: 0.5})', "found[1].outline('#ffffff', 8)", "found[1].glow('#ffd27a', 30)",
  'photo.contrast(0.3).saturation(-1).warmth(0.2).sharpen(0.5).shadows(0.4).highlights(-0.3).grain(0.3).vignette(0.4)', "found[1].background('#ffffff', {reflection: 0.35})",
  'found[1].grow(4).shrink(4).feather(6).rim().fillHoles().biggest().light(0.3)', "photo.find('the jar', (await photo.facts).box).light(0.3)",
  'photo.fit([320, 240], {weight: 480})', "photo.text('Sale')", "together([found[1], found[2]], {size: [600, 400], tall: ['12 cm', '30 cm']})", 'photo.own((picture) => px.pixelate(picture, picture.width / 64))', 'photo.own((picture) => px.motion(picture))',
  'photo.own((picture) => px.warp(picture, [[10, 10], [300, 20], [310, 230], [5, 220]], [320, 240]))', "open(px.composite(photo, '#00ff00', (await px.difference(photo.light(0.2), photo)).mask))",
])('does what a sentence tells: %s', async (line) => { expect((await made(line, [], start({ ask: block }))).filter(({ kind }) => kind === 'picture').length).toBeGreaterThan(0); });
it('hands back what it tells, holds it for the next program, and says, asks and refuses', async () => {
  const facts = "const facts = await photo.facts; say(['box', 'color', 'colors', 'brightness', 'sharpness', 'tilt', 'filled', 'foot'].filter((one) => !(one in facts)).join() || 'all there')";
  expect((await ran(facts, [], start())).said()!.say).toBe('all there');
  const first = await ran("keep('jar', found[1]); keep('many', 3); keep('place', await found[1].mask); keep('alone', await found[1].cutout); say('kept')", [], start({ desk: false, files: shelfOf([]) }));
  expect((await ran("say(String(await kept('many')))", [], start({ desk: false, files: shelfOf(first.results) }))).said()!.say).toBe('3');
  for (const [word, did] of [['say', 'done'], ['ask', 'ask'], ['refuse', 'refuse']] as const) expect((await ran(`${word}('Which jar?')`, [], start())).said()).toMatchObject({ did, say: 'Which jar?' });
});

it.each(WAITING)('waits for the kit: $says', async ({ isSet, needs, stops }) => {
  await expect(isSet ? ran(needs, MORE, SHOP) : ran(needs, [], start({ files: { 'list.csv': new TextEncoder().encode('name,Photo\none,green.png\n') } })), 'The kit does this now: move the sentence into chainPage4.ts and take it off this list.').rejects.toThrow(stops);
});

it('says the person’s rights as every front does, and asks for a line in the words of front 4', () => {
  const rights = /^`answer\(\{say.*?(Never guess .*)$/mu.exec(page)![1]!.replace("'refuse' only", '`refuse` only'), prompt = promptFor(page, { words: 'red', pictures: 1, inLines: true, front: 4, recipes: '**Recipes of this project**: one', ...ONE }, [], 2);
  expect(guide).toContain(rights);
  expect(prompt).toContain('**Recipes of this project**: one');
  for (const text of [prompt.replace(guide, ''), chainRest(page, 'await cutOut(photo)', 4), promptFor(page, { words: 'red', reply: 'a number', pictures: 1, inLines: true, front: 4, ...ONE }, [], 1)]) expect(text).not.toMatch(/`answer`|`value`/u);
  expect([linePage(3), linePage(4).includes('counted as every place on a line is')]).toEqual([LINE_PAGE, true]);
});

it('gives the desk the same guide behind its own page, and tells of no image model where there is none', () => {
  expect(desk).toContain(SET_PART_4);
  for (const line of guide.split('\n').filter((one) => one.startsWith('- '))) expect(desk).toContain(line);
  const poor = deskPage(read('askDesk/DESK-4.md'), page, false, { words: 'red', ...LAYERED }, 4);
  expect(poor.split('---').at(-1)).not.toMatch(/\bimagine\b/u);
  expect(poor).not.toContain(LAYER_PART_4);
  // The short road: its page says itself that there is none.
  const [own, photoTools] = ['PAGE.md', 'PHOTO.md'].map((name) => read(`programBox/kit/${name}`)) as [string, string];
  expect([true, false].map((canPaint) => /\bimagine\b/u.test(chainPage(photoGuide(own, photoTools, canPaint), 4)))).toEqual([true, false]);
});

it('tells the desk of a whole set no command that front 4 has not', () => {
  const older = [...FOR_ALL_PAGE_4.matchAll(/`(\w+)\(?/gu)].map(([, name]) => name!).filter((name) => ['answer', 'cutOut', 'maskOf', 'readPicture', 'savePicture', 'value', 'sure', 'did'].includes(name));
  expect([older, FOR_ALL_PAGE_4.includes('sure: false'), FOR_ALL_PAGE_4.includes('refuse(')]).toEqual([[], false, true]);
});
