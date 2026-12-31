/** Front 4 with what a model writes: each program does what the guide (program/chainPage4.ts) says, or is refused with what to write instead. */
import { expect, it } from 'vitest';

import { KEPT_LIST } from '@/lib/automation/programBox/keptNames';

import { splitPsd } from './container';
import type { KitFolder } from './folder';
import { Doc } from './kit';
import { at, made, ran, shelfOf, type One, type Start } from './lines.harness';
import { fill, type Picture } from './pictures';

const start: Start = { front: 4 }, run = (program: string, more: Partial<Start> = {}): Promise<readonly One[]> => made(program, ['green.png'], { ...start, ...more });
const picture = (all: readonly One[]): One & { readonly width: number; readonly height: number } => all.find(({ kind }) => kind === 'picture') as never, WHITE = [255, 255, 255];
const refused = async (program: string, says: string, more: Partial<Start> = {}): Promise<void> => { await expect(run(program, more), program).rejects.toThrow(says); };

it('a rim and a glow go along where the thing goes, also through a color, a turn, and from one program to the next', async () => {
  for (const line of ["found[1].outline('#ffffff', 10).background('#102030')", "found[1].outline('#ffffff', 10).light(-0.2).background('#102030')", "found[1].outline('#ffffff', 10).recolor('#2f6b46').background('#102030')"]) {
    const one = picture(await run(line));
    for (const [x, y] of [[53, 120], [147, 120], [100, 53]] as const) expect(at(one, x, y)[0]!, line).toBeGreaterThan(180);
    expect(at(one, 30, 120), line).toEqual([16, 32, 48]);
  }
  expect(at(picture(await run("found[1].outline('#ffffff', 10).rotate(90).background('#102030')")), 120, 53)).toEqual(WHITE);
  const shelf = shelfOf(await run("keep('rimmed', found[1].outline('#ffffff', 10))", { files: { [KEPT_LIST]: [] }, desk: false }));
  expect(at(picture(await run("kept('rimmed').background('#102030')", { files: shelf, desk: false })), 53, 120)).toEqual(WHITE);
});

it('what was written beside a thing is not lost in silence under a new ground', async () => {
  for (const line of ["found[1].text('Set', {at: {under: true}, color: '#000000'}).background('#ffffff')", "photo.place('green.png', {at: 'top right'}); found[1].background('#ffffff')", "photo.label([{at: found[1], say: 'Mug'}]); found[1].background('#ffffff')"]) await refused(line, 'A new ground comes first');
  await run("found[1].text('A', {at: {on: true}, color: '#ffffff'}).background('#ffffff')");
  await run("found[1].background('#ffffff').text('Set', {at: {under: true}, color: '#000000'})");
});

it('a number where another thing goes is refused with what to write', async () => {
  for (const [line, says] of [
    ['photo.only([140, 60, 60, 180]).light(0.5)', 'the third number is larger than the first'], ["photo.text('Sale', {keep: [], at: [100, 100]})", 'and no spot'], ["photo.light('0.4')", 'a number from -1 to 1'],
    ["found[1].background('#ffffff', {at: [1000, 180]})", 'lies outside of the new picture, which is 320 by 240'], ["found[1].background('#ffffff', {at: 'the corner'})", "a word like 'bottom right'"], ["found[1].background('#ffffff', {fills: 80})", 'from 0.01 to 1'], ["found[1].background('#ffffff', {shadow: 3})", 'from 0 to 1'],
    ["found[1].background('#ffffff', {size: [300, 300], fills: 0.4, at: [0.02, 0.9]})", 'beyond the left edge'], ["photo.place('green.png', {at: [0.02, 0.5], fills: 0.4})", 'beyond the left edge'],
  ] as const) await refused(line, says);
  // Front 3 is frozen: there it stands as it was.
  await made("found[1].ground('#ffffff', {shadow: 3})");
});

it('a refusal speaks of the commands that a program of this front has', async () => {
  for (const line of ["photo.print('green.png', [60, 60, 140, 180], {on: 'flat'})", "photo.print('green.png', [[60, 60], [140, 60], [140, 180], [60, 180]])", "photo.text('', {keep: []})", 'photo.only({left: 1}).light(0.2)', "photo.part('#00ff00').recolor('#2f6b46')", 'photo.erase([[60, 60, 140, 180], null])']) {
    const why = await run(line).then(() => 'none', (error: unknown) => (error as Error).message);
    expect(why, line).not.toMatch(/none|\b(?:cutOut|printOn|partOf|seen|write|clear)\b(?=\(| gave)/u);
  }
});

it('the box of `facts` is the same place for a line and for code that counts the pixels of a picture', async () => {
  const wide = fill(2000, 1000, '#c8c8c4'), of: Picture = { ...wide, left: 0, top: 0 };
  for (let y = 200; y < 600; y += 1) for (let x = 400; x < 800; x += 1) of.data.set([40, 70, 170], (y * 2000 + x) * 4);
  const files = { 'a.jpg': of }, facts = "const p = await photo, f = await photo.part('#2846aa').facts;";
  for (const code of ['px.crop(p, f.box)', 'cut(p, f.box)']) { const one = picture(await run(`${facts} open(${code}).save('crop.png')`, { files })); expect([one.width, one.height, ...at(one, 1, 1)]).toEqual([400, 400, 40, 70, 170]); }
  const { said } = await ran(`${facts} say(JSON.stringify(measure(p, f.box).box))`, [], { ...start, files });
  expect(JSON.parse(said()!.say)).toEqual({ left: 400, top: 200, right: 800, bottom: 600 });
  await refused(`${facts} open(px.crop(px.resize(p, 500), f.box)).save('crop.png')`, 'measured in the photo of 2000 by 1000', { files });
});

it('what a line hands back is there too where the program has read the photo', async () => {
  const { said } = await ran('const p = await photo; say((await photo.facts).color + (await photo.mask).size)', [], start);
  expect(said()!.say).toMatch(/^#[0-9a-f]{6}/u);
});

it('things of one photo stand together as large as they are beside each other', async () => {
  const half = fill(320, 240, '#c8c8c4'), of: Picture = { ...half, left: 0, top: 0 };
  for (let y = 60; y < 180; y += 1) for (let x = 60; x < 140; x += 1) { of.data.set([40, 70, 170], (y * 320 + x) * 4); if (y >= 120) of.data.set([170, 50, 40], (y * 320 + x + 120) * 4); }
  const one = picture(await run("together([photo.part('#2846aa'), photo.part('#aa3228')], {size: [600, 400]})", { files: { 'a.jpg': of } })), high = (is: (rgb: readonly number[]) => boolean): number => { let all = 0; for (let y = 0; y < one.height; y += 1) { let has = false; for (let x = 0; x < one.width && !has; x += 1) has = is(at(one, x, y)); if (has) all += 1; } return all; };
  expect(high(([r, , b]) => b! > r! + 80) / high(([r, , b]) => r! > b! + 80)).toBeCloseTo(2, 0);
});

it('the inside of a line and the names that the box keeps are closed', async () => {
  for (const line of ['found[1].shop.kit', 'photo.light(0.1).shop.kit', "open('a.jpg').shop.kit"]) await refused(`say(typeof ${line})`, 'no “shop”');
  // Nor does a file of layers hand out what the box is made of, under both fronts.
  for (const front of [3, 4] as const) {
    await expect(made('say(typeof newFile({width: 9, height: 9}).folder)', [], front)).rejects.toThrow('has no “folder”');
    await expect(made("say(typeof layers('a.psd').tools)", [], front)).rejects.toThrow('has no “tools”');
    expect((await ran('say(Object.keys(newFile({width: 9, height: 9}).lettering).join())', [], front)).said()!.say).toBe('advance,letters');
  }
  for (const front of [3, 4] as const) for (const line of ["photo.save('~plan/set.png')", "photo.light(0.1).save('~kept/x~1.png')", "newFile({width: 9, height: 9}).saveCopy('~kept/x.psd')"]) await expect(made(line, [], front), line).rejects.toThrow('keeps for itself');
  await expect(made("saveFile('{}', '~plan/set.json')")).rejects.toThrow('keeps for itself');
  await refused("open('b.jpg').light(0.1)", 'There are: “a.jpg”, “a.psd”, “green.png”.');
  // `together` takes what was found by its number, too, and says so of a whole photo.
  expect(await run('together([1, 2])')).toEqual(await run('together([found[1], found[2]])'));
  await refused("together([found[1], open('green.png')])", 'one of these is a whole photo');
});

it('what its photo cuts off at the bottom gets no shadow on the floor of a layered file, also when a line laid it on nothing', async () => {
  const cone = "const cone = change(fill(80, 80, '#c04030'), (r, g, b, a, x, y) => [r, g, b, Math.abs(x - 40) < 10 + y / 4 ? 255 : 0]), thing = {...cone, left: 100, top: 220}, doc = newFile({width: 300, height: 300});";
  const card = new Uint8Array((await made(`${cone} doc.add(fill(300, 300, '#f2eee6'), {name: 'Ground'}); doc.add(shadow(thing), {name: 'Shadow'}); doc.add(thing, {name: 'Photo'}); doc.saveCopy('card.psd')`)).find(({ kind }) => kind === 'photoshop')!.bytes);
  const photoTo = (bottom: number): Picture => { const of = { ...fill(320, 240, '#c8c8c4'), left: 0, top: 0 }; for (let y = 100; y < bottom; y += 1) for (let x = 100; x < 180; x += 1) of.data.set([40, 70, 170], (y * 320 + x) * 4); return of; };
  for (const [bottom, has] of [[200, true], [240, false]] as const) for (const thing of ["photo.part('#2846aa')", "photo.part('#2846aa').background('transparent')"]) {
    const all = await run(`layers('card.psd').set({Photo: ${thing}}).save('new.psd')`, { files: { 'a.jpg': photoTo(bottom), 'card.psd': card } }), doc = new Doc(splitPsd(new Uint8Array(all.find(({ kind }) => kind === 'photoshop')!.bytes)), null, {} as KitFolder);
    expect(doc.one('Shadow').picture().data.some((value, n) => n % 4 === 3 && value > 0), `${thing} down to ${bottom.toString()}`).toBe(has);
  }
  // The same thing on a plain ground: what a color finds is cut off as well as what was found by words.
  expect((await ran("const f = await photo.part('#2846aa').facts; say(f.cutOff.join())", [], { ...start, files: { 'a.jpg': photoTo(240) } })).said()!.say).toBe('bottom');
});

it('a layered file that the program has saved can be opened again as layers', async () => {
  const all = await run("await layers('a.psd').set({Bag: '#2f6b46'}).save('b.psd'); await layers('b.psd').set({Photo: null}).save('c.jpg')");
  expect(all.map((one) => ('name' in one ? one.name : ''))).toEqual(['b.psd', 'c.jpg']);
  expect(at(all[1]!, 160, 140)[1]!).toBeGreaterThan(at(all[1]!, 160, 140)[0]!);
});
