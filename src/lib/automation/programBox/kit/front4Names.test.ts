/** What front 4 refuses or prints names nothing that a program of that front does not have: read off the texts of the kit themselves, and off what is really said. */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { KEPT_LIST } from '@/lib/automation/programBox/keptNames';

import type { KitResult } from './folder';
import { inWordsOf, LEFT_SCOPE_4 } from './lineNames';
import { at, made, names, ran, type One, type Start } from './lines.harness';

const FOUR: Start = { front: 4 }, HERE = dirname(fileURLToPath(import.meta.url));
const LEFT = Object.keys(LEFT_SCOPE_4), OWN = LEFT.filter((name) => /[A-Z]/u.test(name) && name !== 'laidFlat');
/** An older command as a sentence names it: called, told to give something or in code marks; and wherever it stands, a name that is no word. */
const OLDER = new RegExp(String.raw`(?<![.\w'"/])(?:(?:${LEFT.join('|')})(?=\(| gave|\x60)|(?:${OWN.join('|')}|find\(photo)\b)`, 'u');
/** Commands that no program of front 4 can call and no step of a line calls for it: what they say is front 3's alone. */
const OF_FRONT_3 = new Set(['exampleLook.ts', 'layout.ts', 'looks.ts', 'placeLight.ts', 'things.ts', 'sheet.ts', 'signs.ts', 'lineNames.ts']);
/** The same of single sentences: how each begins. */
const ALONE = ['widen takes how many pixels', '`arrange(things', 'arrange(things', 'layered(photo, {', 'saveFile writes', '`variants` makes many', 'then turn(thing, 10) and a ground under it', 'since the size of a thing does not depend', 'one new layer that covers it', 'Nothing could be made clear at the place of `clear`'];

/** Every text of the kit that a person or a model may read. */
function texts(): { readonly file: string; readonly text: string }[] {
  const all: { file: string; text: string }[] = [];
  for (const folder of [HERE, join(HERE, 'lettering')]) for (const file of readdirSync(folder)) {
    if (!file.endsWith('.ts') || /\.(?:test|harness)\.ts$/u.test(file) || OF_FRONT_3.has(file)) continue;
    const see = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node)) all.push({ file, text: node.text });
      else if (ts.isTemplateExpression(node)) { all.push({ file, text: node.head.text + node.templateSpans.map(({ literal }) => `…${literal.text}`).join('') }); node.templateSpans.forEach(({ expression }) => { see(expression); }); }
      else ts.forEachChild(node, see);
    };
    see(ts.createSourceFile(file, readFileSync(join(folder, file), 'utf8'), ts.ScriptTarget.Latest, true));
  }
  return all.filter(({ text }) => text.length > 20);
}
const told = async (program: string, start: Start = FOUR): Promise<string[]> => { const lines: string[] = []; await ran(program, [], { ...start, print: (...all: readonly unknown[]) => { lines.push(all.map(String).join(' ')); } }); return lines; };
const lone = (all: readonly KitResult[]): One => all.filter((one) => one.kind === 'picture').at(-1)!;

describe('the names of front 4', () => {
  it('no sentence of the kit names an older command, once it is said in the words of that front', () => {
    const all = texts(), left = all.map(({ file, text }) => ({ file, now: inWordsOf(4, text).replace(/^…(?=find|cutOut)/u, '') })).filter(({ now }) => OLDER.test(now) && !ALONE.some((begins) => now.includes(begins)));
    expect(all.length).toBeGreaterThan(900);
    expect(left.map(({ file, now }) => `${file}: ${now}`)).toEqual(['unsure.ts: cutOut “…” is not sure: … % of its rim lies on an edge of the photo…. …']);
    // That one begins with `Careful: ` when it is printed.
    for (const [text, now] of [['Careful: Careful: cutOut “the mug” is not sure', 'Careful: find “the mug” is not sure'], ['Careful: clear: 1 place filled', 'Careful: erase: 1 place filled'], ['Careful: moved: It leaves the picture.', 'Careful: It leaves the picture.'], ['Careful: like: both are the same', 'Careful: match: both are the same']]) expect(inWordsOf(4, text!)).toBe(now);
  });
  it('said twice in those words it stays the same, and front 3 keeps its own', () => {
    for (const { text } of texts()) { const once = inWordsOf(4, text); expect(inWordsOf(4, once)).toBe(once); expect(inWordsOf(3, text)).toBe(text); }
  });
  it('what is really refused, at once, later, by a new file and by the end of the lines', async () => {
    for (const [program, says] of [
      ["await readText('a.jpg')", 'open(name) is a line for it'], ["await readText('a.psd')", "layers('menu.psd')"], ["photo.save('shop-01')", "save writes .png, .jpg, .webp or .tif, like .save('light.jpg'). A file with layers is put together: const doc = newFile({width, height});"],
      ['const doc = newFile({width: 9, height: 9}); doc.add(undefined);', "Pictures come from await open('b.jpg'), fill, words, cut, resize, change, px and draw()."], ["layers('a.psd').nothing()", 'It has set, each, sizes, check, save and say'],
      ["found[1].background('#ffffff', {on: 'ceiling'})", 'on'], ['photo.laidFlat([[1, 1], [90, 1], [90, 90], [1, 90]])', 'photo.laidFlat(corners, (front) => front.erase(place)).'],
    ] as const) {
      const why = await made(program, [], FOUR).then(() => 'nothing was refused', (error: unknown) => (error as Error).message);
      expect(why, program).toContain(says);
      expect(why, program).not.toMatch(OLDER);
    }
  });
  it('a line that begins with Careful, too: once, and by the step', async () => {
    const lines = await told("await photo.find('the mug', [60, 60, 140, 180]); await photo.erase([60, 60, 140, 180]);", { ...FOUR, ask: (header) => Promise.resolve({ header: { left: 60, top: 60, width: 80, height: 120, foot: 180, step: 'cut', sure: 0.4, wrong: [], ...((header as { tool?: string }).tool === 'clear' ? { doubt: 'clear: 1 place filled from the ground around. NOT DONE: it is guessed.', width: 320, height: 240, left: 0, top: 0 } : {}) }, payload: new Uint8ClampedArray((header as { tool?: string }).tool === 'clear' ? 320 * 240 * 4 : 80 * 120 * 4).fill(200) }) as never });
    expect(lines.some((one) => one.startsWith('Careful: find “the mug” is not sure: 40 %'))).toBe(true);
    for (const one of lines) { expect(one).not.toMatch(OLDER); expect(one).not.toMatch(/Careful: (?:Careful|clear|moved|like):/u); }
  });
  it('a number that is not there says what finds something else, in words that the desk and the road take', async () => {
    for (const desk of [true, false]) await expect(made('found[9].erase()', [], { ...FOUR, desk })).rejects.toThrow("found[9] is not there: they go from 1 to 2. Something else is found by its words and a box around all of it: photo.find('the jar with its lid', [left, top, right, bottom]).");
    expect(await told("console.log(found.length, found.map((one) => typeof one).join(' '))")).toEqual(['2 object object']);
  });
});

describe('small things that said something else than they did', () => {
  const isGreen = ([r, g, b]: readonly number[]): boolean => g! > r! + 15 && g! > b!;
  it('things that were joined get one color together; a place with a color of its own is told', async () => {
    const both = lone(await made("found[1].join(found[2]).recolor('#2f6b46')", [], FOUR)), old = lone(await made("found[1].join(found[2]).color('#2f6b46')", [], { front: 3 }));
    expect([isGreen(at(both, 100, 120)), isGreen(at(both, 220, 120)), at(both, 160, 120)]).toEqual([true, true, [200, 200, 196]]);
    expect(isGreen(at(old, 220, 120))).toBe(false);
    expect((await told("found[1].join([180, 60, 260, 180]).recolor('#2f6b46')")).join(' ')).toContain("what was joined at [180, 60, 260, 180] has a color of its own and stayed as it was. By itself: photo.only([180, 60, 260, 180]).recolor('#2f6b46').");
    expect((await told("found[1].join([60, 60, 100, 180]).recolor('#2f6b46')")).join(' ')).not.toContain('stayed as it was');
  });
  it('a photo that is level already is not called turned', async () => {
    const said = async (program: string, front: 3 | 4 = 4): Promise<unknown> => (await ran(program, [], { front, desk: false })).said()?.say;
    expect(await said('photo.rotate(0, {level: true})')).toBe('Nothing in it stands askew, so it is as it was.');
    expect(await said('open(await photo.rotate(5)).rotate(0, {level: true})')).toMatch(/^It is turned by -\d(?:\.\d)? degrees, so that it is level/u);
    expect(await said('photo.rotate(5)')).toMatch(/^It is turned, and its edges/u);
    expect(await said('photo.turn(0, {level: true})', 3)).toMatch(/^It is turned/u);
  });
  it('a place that is no number is refused in a new file, and what is kept may go in', async () => {
    const file = (how: string): string => `const doc = newFile({width: 320, height: 240}); doc.add(await photo); doc.add(await found[1].cutout, ${how}); open(doc.draw()).save('a.png');`;
    await expect(made(file('{left: NaN}'), [], FOUR)).rejects.toThrow('doc.add: left is NaN and no number');
    await expect(made(file("{top: '5'}"), [], FOUR)).rejects.toThrow('doc.add: top is 5 and no number');
    expect(at(lone(await made(file('{left: 10, top: 10}'), [], FOUR)), 20, 20)).toEqual([40, 70, 170]);
    expect(names(await made("const doc = newFile({width: 320, height: 240}); doc.add(await photo, {name: 'Photo'}); doc.saveCopy('name.psd');", [], FOUR))).toEqual(['name.psd']);
    expect(names(await made(file('{left: NaN}').replace('.cutout', '').replace('await found[1]', '(await found[1].mask).cut()'), [], { front: 3 }))).toEqual(['a.png']);
  });
  it('`refused` is the name of the kit, and a recipe is no async function', async () => {
    const shelf: Start = { ...FOUR, desk: false, files: { [KEPT_LIST]: [] } };
    await expect(made("keep('refused', 3)", [], shelf)).rejects.toThrow("“refused” is the kit's own name");
    await expect(made("keep('Refused', photo.light(0.2))", [], shelf)).rejects.toThrow("Take another one: keep('result', …).");
    await expect(made("keep('refused', 3)", [], { ...shelf, front: 3 })).resolves.toBeDefined();
    await expect(made("recipe('white', async (photo) => { await photo.light(0.2); });", [], shelf)).rejects.toThrow('a recipe is one line of the photo and no async function');
    await expect(made("recipe('white', (photo) => photo.light(0.2)); photos.each('white');", [], shelf)).resolves.toBeDefined();
  });
});
