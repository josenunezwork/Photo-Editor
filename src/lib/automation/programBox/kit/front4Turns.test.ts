/** What cost front 4 a turn in the comparison of 84 wishes: the very ways those programs were written, each done now without being sent back. */
import { describe, expect, it } from 'vitest';

import { KEPT_LIST } from '@/lib/automation/programBox/keptNames';

import type { KitResult } from './folder';
import { at, made, ran, shelfOf, type One, type Start } from './lines.harness';

const FOUR: Start = { front: 4 }, SHELF: Start = { front: 4, desk: false, files: { [KEPT_LIST]: [] } };
/** One program behind the other: what the first one kept lies on the shelf of the second. */
const then = async (first: string, second: string): Promise<KitResult[]> => [...await made(second, [], { ...SHELF, files: shelfOf(await made(first, [], SHELF)) })].filter(({ name }) => !name?.startsWith('~kept'));
/** What a program printed. */
async function printed(program: string, start: Start = FOUR): Promise<string> { const said: string[] = []; await ran(program, [], { ...start, print: (...all: readonly unknown[]) => { said.push(all.map(String).join(' ')); } }); return said.join('\n'); }
const pictureOf = (all: readonly KitResult[]): One => all.filter((one) => one.kind === 'picture').at(-1)!;

describe('nobody has to write await', () => {
  const RESULT = "keep('result', photo.light(0.3)); keep('m', await found[2].mask); keep('much', 0.4); keep('box', [200, 200, 400, 500]);";
  it('a kept picture goes into px as it is, with a mask that waits, too', async () => {
    const all = await then(RESULT, "const m = px.soften(found[2].mask, 2); open(px.composite(kept('result'), photo, m)).save('back.png');");
    // The red thing is the photo's own again, and beside it the picture stays lighter.
    expect(at(pictureOf(all), 220, 120)).toEqual([170, 50, 40]);
    expect(at(pictureOf(all), 20, 20)[0]).toBeGreaterThan(205);
  });
  it('the program reads its size and its pixels at once', async () => {
    const all = await then(RESULT, "const base = kept('result'); const out = {width: base.width, height: base.height, left: 0, top: 0, data: new Uint8ClampedArray(base.data)}; out.data[0] = 7; const {width} = base; console.log(width, base.data.length); open(out).save('own.png');");
    expect(at(pictureOf(all), 0, 0)[0]).toBe(7);
  });
  it('what code writes into a kept picture is in it, and what is kept stays as it was', async () => {
    const all = await then(RESULT, "const base = kept('result'); base.data.fill(9); const other = kept('result'); open({...base}).save('a.png'); open(other).save('b.png');");
    const [a, b] = all.filter((one) => one.kind === 'picture') as [One, One];
    expect(at(a, 5, 5)).toEqual([9, 9, 9]);
    expect(at(b, 5, 5)[0]).toBeGreaterThan(205);
  });
  it('a kept number, box and mask are used where they stand', async () => {
    const all = await then(RESULT, "photo.only(kept('m')).light(kept('much')).save('a.png'); console.log(kept('box')[2] - kept('box').left, px.count(kept('m')));");
    expect(at(pictureOf(all), 20, 20)).toEqual([200, 200, 196]);
    expect(at(pictureOf(all), 220, 120)[0]).toBeGreaterThan(175);
  });
  it('a line goes into px, and what comes out goes on into steps, options, keep and open', async () => {
    const all = await made("const paper = px.averageColor(photos[0]); const m = px.grow(photo.only([60, 60, 140, 180]).mask, 2); keep('m', m); open(px.composite(photo.light(0.4), '#00ff00', m)).fit([320, 240], {keep: m}).save('a.png'); found[2].background(paper).save('b.png');", [], SHELF), [a, b] = all.filter((one) => one.name === 'a.png' || one.name === 'b.png') as [One, One];
    expect(at(a, 150, 120)).toEqual([0, 255, 0]);
    expect(at(b, 100, 100)[2]).toBeLessThan(185);
  });
  it('found[1] in px is the thing where a picture is wanted, and its mask where a mask is', async () => {
    expect(await printed('console.log(px.averageColor(found[1]), px.count(found[1]), px.averageColor(photo, found[2]), found[1].mask.box.right);')).toContain('#2846aa 9600 #aa3228 140');
  });
  it('whoever asks a line for its numbers at once hears how it is written', async () => {
    await expect(made('console.log(found[1].facts.color);', [], FOUR)).rejects.toThrow('Reading takes a moment: write “(await found[1].facts).color”.');
    await expect(made('const a = px.blur(photos[0], 3); console.log(a.width);', [], FOUR)).rejects.toThrow('write “await px.blur(…)”');
  });
  it('a name that nothing is kept under is said when it is asked for, and not before', async () => {
    await expect(made("if (false) kept('nothing').data; photo.light(0.2).save('a.png');", [], SHELF)).resolves.toHaveLength(1);
    await expect(made("px.blur(kept('nothing'), 2);", [], SHELF)).rejects.toThrow('Nothing is kept as “nothing”');
  });
  it('under front 3 all of it is as it was', async () => {
    const files = shelfOf(await made(RESULT, [], { ...SHELF, front: 3 }));
    await expect(made("const base = kept('result'); console.log(base.width);", [], { ...SHELF, front: 3, files })).rejects.toThrow('Reading takes a moment: write “await kept(\'result\')”.');
  });
});
