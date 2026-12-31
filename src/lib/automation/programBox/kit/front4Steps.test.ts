/** The steps that front 4 alone has: sliders, effects, notes, and words and pictures by a thing. Each is a call into the deep floor `px`, and gives what that gives. */
import { describe, expect, it } from 'vitest';

import { KEPT_LIST } from '@/lib/automation/programBox/keptNames';

import { SECOND_4 } from './lineNames';
import { STEPS, TAKES_4 } from './lineFront';
import { at, made, names, ran, shelfOf, type One, type Start } from './lines.harness';
import { blankPicture, fill, type Picture } from './pictures';

/** Soft light from the left, a blue thing and a red one where the finds of the harness lie, with some grain, so that every slider has something to do. */
const lively = (by = 1): Picture => {
  const width = 320 * by, height = 240 * by, data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) {
    const x = (p % width) / by, y = Math.floor(p / width) / by, isIn = y >= 60 && y < 180, grain = ((p * 7919) % 13) - 6, light = 150 + x / 5;
    data.set([...(isIn && x >= 60 && x < 140 ? [40, 70, 170] : isIn && x >= 180 && x < 260 ? [170, 50, 40] : [light, light, light - 8]).map((one) => one + grain), 255], p * 4);
  }
  return { width, height, left: 0, top: 0, data };
};
/** A blue square on clear ground. */
const alone = (): Picture => { const all = blankPicture(100, 100), { data } = all; for (let y = 30; y < 70; y += 1) for (let x = 30; x < 70; x += 1) data.set([40, 70, 170, 255], (y * 100 + x) * 4); return all; };
const badge = (): Picture => fill(40, 24, '#d23c28');
const FILES = { 'a.jpg': lively(), 'badge.png': badge(), 'alone.png': alone() }, start: Start = { front: 4, files: FILES };
const pixels = (one: One | undefined): Uint8Array => new Uint8Array(one!.bytes), sizeOf = (one: One | undefined): number[] => { const { height, width } = one as One & { readonly width: number; readonly height: number }; return [width, height]; };
const run = (program: string, more: Partial<Start> = {}): Promise<readonly One[]> => made(program, [], { ...start, ...more });
/** The most that any value of a pixel differs, and in how many pixels. */
const apart = (one: One | undefined, other: One | undefined): { readonly most: number; readonly many: number } => { const [a, b] = [pixels(one), pixels(other)]; let most = 0, many = 0; for (let p = 0; p < a.length; p += 4) { let here = 0; for (let c = 0; c < 4; c += 1) here = Math.max(here, Math.abs(a[p + c]! - b[p + c]!)); if (here) many += 1; most = Math.max(most, here); } return { most, many }; };
/** Two expressions, each saved: the same picture, and another than the photo. */
const both = async (step: string, floor: string, more: Partial<Start> = {}): Promise<void> => {
  const all = await run(`open(${step}).save('step.png'); open(${floor}).save('floor.png'); open(await photo).save('was.png')`, more), [a, b, was] = ['step.png', 'floor.png', 'was.png'].map((name) => all.find((one) => one.name === name));
  expect([step, sizeOf(a), apart(a, b)]).toEqual([step, sizeOf(b), { most: 0, many: 0 }]);
  expect([step, sizeOf(a).join() === sizeOf(was).join() && apart(a, was).many === 0]).toEqual([step, false]);
};

describe('a step and its function of the deep floor give the same picture for the same number', () => {
  it.each([
    ['contrast(0.3)', 'px.contrast(await photo, 0.3)'], ['contrast(-0.4)', 'px.contrast(await photo, -0.4)'], ['saturation(0.5)', 'px.saturation(await photo, 0.5)'], ['warmth(-0.3)', 'px.warmth(await photo, -0.3)'],
    ['sharpen(0.6)', 'px.sharpen(await photo, 0.6)'], ['sharpen(-0.5)', 'px.blur(await photo, 4.5)'], ['shadows(0.4)', 'px.adjust(await photo, {shadows: 0.4})'], ['highlights(-0.4)', 'px.adjust(await photo, {highlights: -0.4})'],
    ['grayscale()', 'px.saturation(await photo, -1)'], ['grayscale(0.5)', 'px.saturation(await photo, -0.5)'], ['grain()', 'px.grain(await photo, 0.3)'], ['vignette(0.7)', 'px.vignette(await photo, 0.7)'], ['opacity(0.5)', 'px.opacity(await photo, 0.5)'], ['fade(0.25)', 'px.opacity(await photo, 0.75)'],
  ])('%s', (step, floor) => both(`photo.${step}`, floor));
  it('a rim and a glow around a picture on clear ground, which grows for them', async () => {
    const laid = (floor: string): string => `await (async () => { const thing = await open('alone.png'), ground = px.opacity(thing, 0), under = ${floor}; return px.composite(px.composite(ground, under), thing); })()`;
    await both("open('alone.png').outline('#ffffff', 6)", laid("px.outline(thing, {color: '#ffffff', width: 6})"));
    await both("open('alone.png').glow({color: '#ffcc00', size: 12})", laid("px.glow(thing, {color: '#ffcc00', size: 12})"));
    // The square lies 30 pixels from each edge.
    const all = await run("open('alone.png').outline('#ffffff', 6).save('in.png'); open('alone.png').outline('#ffffff', 40).save('out.png')"), [inside, out] = all.map(sizeOf);
    expect([inside, out![0]! >= 119 && out![0]! <= 122, out![0] === out![1]]).toEqual([[100, 100], true, true]);
  });
});

it('a slider behind a where changes that place alone, and 0 changes nothing', async () => {
  for (const step of ['contrast(0.6)', 'saturation(-1)', 'warmth(0.8)', 'sharpen(1)', 'sharpen(-1)', 'shadows(0.8)', 'highlights(-0.8)', 'grayscale()', 'grain(0.8)', 'vignette(1)']) {
    const [one, was] = await run(`found[1].${step}.save('one.png'); open(await photo).save('was.png')`);
    const now = pixels(one), before = pixels(was);
    let out = 0, inside = 0;
    for (let p = 0; p < 320 * 240; p += 1) { const x = p % 320, y = Math.floor(p / 320), isFar = x < 50 || x > 150 || y < 50 || y > 190; if ([0, 1, 2].some((c) => now[p * 4 + c] !== before[p * 4 + c])) { if (isFar) out += 1; else inside += 1; } }
    expect([step, out, inside > 0]).toEqual([step, 0, true]);
  }
  const [none, was] = await run("photo.contrast(0).saturation(0).warmth(0).sharpen(0).shadows(0).highlights(0).save('none.png'); open(await photo).save('was.png')");
  expect(apart(none, was).many).toBe(0);
});

it('a number off the scale is refused with the scale, and an unknown option with the known ones', async () => {
  for (const [line, why] of [['contrast(40)', '-1 to 1'], ['saturation(1.2)', '-1 to 1'], ['warmth("warm")', 'warmth'], ['sharpen(3)', '-1 to 1'], ['grain(20)', '0 to 1'], ['vignette(-0.2)', '0 to 1'], ['fade(30)', '0 to 1'], ['opacity(70)', '0 to 1'], ['outline({colour: "#fff"})', 'colour'], ['shadow({blur: 3})', 'blur'], ["text('Sale', {keep: [], heavy: true})", 'heavy'], ["place('badge.png', {glow: true})", 'glow'], ["background('#ffffff', {reflection: 3})", '0 to 1']] as const) await expect(run(`photo.${line}`), line).rejects.toThrow(why);
});

it('second words do what their first word does', async () => {
  for (const [second, first] of Object.entries(SECOND_4)) {
    const GIVEN: Readonly<Record<string, string>> = { label: "([{at: [100, 20], say: 'Rim'}])", grayscale: '()', away: '()', flip: '()', color: "('#2f6b46')", ground: "('#ffffff')", outline: "('#ffffff', 8)", write: "('Sale', {keep: []})" }, given = GIVEN[first] ?? '(0.4)', of = ['away', 'color', 'ground', 'outline'].includes(first) ? 'found[1]' : 'photo', [a, b] = await run(`${of}.${second}${given}.save('a.png'); ${of}.${first}${given}.save('b.png')`);
    expect([second, apart(a, b).many]).toEqual([second, 0]);
  }
});

it('front 3 has none of them, and says so as before', async () => {
  for (const step of [...Object.keys(TAKES_4), ...Object.keys(SECOND_4)]) { expect(STEPS).not.toContain(step); await expect(made(`photo.find(1).${step}(0.4)`, [], { files: FILES }), step).rejects.toThrow(); }
  for (const line of ["write('Sale', {keep: [], bold: true})", "write('Sale', {at: {under: 1}})", "add('badge.png', {shadow: true})", "ground('#ffffff', {reflection: 0.4})"]) await expect(made(`photo.find(1).${line}`, [], { files: FILES }), line).rejects.toThrow();
});

it('a rim, a glow and a shadow lie around the thing and never on it, and a photo keeps its size', async () => {
  for (const step of ["outline('#28a046', 8)", "glow('#28a046', 16)", 'shadow({strength: 1, soft: 4, down: 10})', 'shadow()']) {
    const [one, was] = await run(`found[1].${step}.save('one.png'); open(await photo).save('was.png')`);
    expect([step, sizeOf(one), at(one!, 100, 120), at(one!, 220, 120)]).toEqual([step, [320, 240], at(was!, 100, 120), at(was!, 220, 120)]);
    expect([step, apart(one, was).many > 100]).toEqual([step, true]);
  }
  const [rim] = await run("found[1].outline('#28a046', 8)");
  expect(at(rim!, 100, 184)).toEqual([40, 160, 70]);
});

it('what was just placed or written is what the next step is for', async () => {
  const [one, other] = await run("photo.place('badge.png', {at: 'top left', opacity: 0.5}).save('one.png'); photo.place('badge.png', {at: 'top left'}).opacity(0.5).save('other.png')");
  expect(apart(one, other).most).toBeLessThanOrEqual(1);
  const [half, whole, none] = await run("photo.text('SALE', {keep: found[1], at: 'top', color: '#000000'}).fade(0.5).save('half.png'); photo.text('SALE', {keep: found[1], at: 'top', color: '#000000'}).save('whole.png'); photo.text('SALE', {keep: found[1], at: 'top', color: '#000000'}).fade(1).save('none.png')"), [was] = await run("open(await photo).save('was.png')");
  expect(apart(none, was).many).toBe(0);
  const [dark, pale] = [apart(whole, was).most, apart(half, was).most];
  expect([dark > 80, Math.abs(pale - dark / 2) < 12]).toEqual([true, true]);
  // A shadow of its own lies below the badge, not on it.
  const [cast, plain] = await run("photo.place('badge.png', {at: [0.5, 0.15]}).shadow({strength: 1, soft: 2, down: 12}).save('cast.png'); photo.place('badge.png', {at: [0.5, 0.15]}).save('plain.png')"), [asOption] = await run("photo.place('badge.png', {at: [0.5, 0.15], shadow: {strength: 1, soft: 2, down: 12}}).save('option.png')");
  expect([apart(cast, plain).many > 60, apart(cast, asOption).many]).toEqual([true, 0]);
  await expect(run('found[1].opacity(0.5)')).rejects.toThrow('placed just before');
  await expect(run('photo.shadow()')).rejects.toThrow('shadow needs one thing, and 2 stand here');
});

it('a line that an earlier program had worked out still knows what it placed last', async () => {
  const before = "photo.place('badge.png', {at: 'top left'})", shelf = { ...FILES, [KEPT_LIST]: [] }, first = await run(`await keep('mine', ${before})`, { desk: false, files: shelf });
  const [on] = await run("kept('mine').place('badge.png', {at: 'top right'}).opacity(0.4).save('on.png')", { desk: false, files: { ...FILES, ...shelfOf(first) } }), [whole] = await run(`${before}.place('badge.png', {at: 'top right'}).opacity(0.4).save('on.png')`);
  expect(apart(on, whole).many).toBe(0);
});

it('a mirror image lies below the thing on its new ground, as strong as it was asked', async () => {
  const [plain, weak, strong] = await run("for (const by of [0, 0.3, 0.9]) found[1].background('#ffffff', {shadow: false, size: [320, 400], reflection: by}).save(`by${by}.png`)"), from = (one: One | undefined): number => { const [width, height] = sizeOf(one) as [number, number]; let bottom = 0; for (let y = 0; y < height; y += 1) if (at(one!, width >> 1, y)[2]! > 120 && at(one!, width >> 1, y)[0]! < 80) bottom = y; return bottom; };
  const under = from(plain) + 6, x = sizeOf(plain)[0]! >> 1, red = [plain, weak, strong].map((one) => at(one!, x, under)[0]!);
  expect([red[0]! > red[1]! + 15, red[1]! > red[2]! + 40, at(strong!, x, from(plain) - 20)]).toEqual([true, true, at(plain!, x, from(plain) - 20)]);
});

describe('words and pictures by a thing', () => {
  /** The box of all that differs from the photo. */
  const changed = (one: One, was: One): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } => { const [now, before] = [pixels(one), pixels(was)], [width] = sizeOf(one) as [number]; const box = { left: Infinity, top: Infinity, right: -1, bottom: -1 }; for (let p = 0; p < now.length / 4; p += 1) if ([0, 1, 2].some((c) => Math.abs(now[p * 4 + c]! - before[p * 4 + c]!) > 24)) { const x = p % width, y = Math.floor(p / width); box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); } return box; };
  const by = async (line: string): Promise<ReturnType<typeof changed>> => { const [one, was] = await run(`${line}.save('one.png'); open(await photo).save('was.png')`); return changed(one!, was!); };
  it.each([['a number', '1'], ['a find', 'found[1]'], ['a box', '[60, 60, 140, 180]'], ['a mask', 'await found[1].mask'], ['a line', 'photo.only([60, 60, 140, 180])']])('under %s, its middle over the middle of the thing', async (_, place) => {
    const text = await by(`photo.text('Set', {color: '#000000', at: {under: ${place}}})`), picture = await by(`photo.place('badge.png', {at: {under: ${place}}})`);
    for (const { bottom, left, right, top } of [text, picture]) expect([top >= 180, bottom <= 240, Math.abs((left + right) / 2 - 100) <= 3]).toEqual([true, true, true]);
  });
  it('above it, beside it off what else was found, on it, and `true` for what the line is for', async () => {
    const above = await by("found[1].text('Set', {color: '#000000', at: {above: true}})"), on = await by("found[1].place('badge.png', {fills: 0.1, at: {on: true}})"), same = await by("photo.text('Set', {color: '#000000', at: {above: 1}})");
    expect([above.bottom <= 60, Math.abs((above.left + above.right) / 2 - 100) <= 3, above]).toEqual([true, true, same]);
    expect([on.left >= 60, on.right <= 140, on.top >= 60, on.bottom <= 180]).toEqual([true, true, true, true]);
    const { left, right } = await by("photo.place(fill(20, 20, '#28a046'), {fills: 0.08, at: {beside: 1}})");
    expect((right <= 60) || (left >= 140 && right <= 180)).toBe(true);
  });
  it('where there is no room it refuses, says how much there is and where there is more', async () => {
    const tight = 'photo.only([10, 10, 310, 225])';
    await expect(run(`${tight}.text('A long name for a small place', {at: {under: true}})`)).rejects.toThrow(/pixels are free there/u);
    await expect(run("photo.text('Set', {at: {under: true}})")).rejects.toThrow('text needs one thing, and 2 stand here');
    await expect(run("photo.text('Set', {at: {below: 1}})")).rejects.toThrow('takes one side');
    await expect(run("photo.text('Set', {at: {under: 1, above: 1}})")).rejects.toThrow('takes one side');
    await expect(run("photo.text('Set', {as: 'strip', at: {under: 1}})")).rejects.toThrow('strip');
  });
  it('bold words are the heavier ones, and a badge has its own weight', async () => {
    await expect(run("photo.text('Set', {keep: [], as: 'badge', bold: true})")).rejects.toThrow('own weight');
    expect(names(await run("photo.text('Set', {keep: found[1], bold: true})"))).toEqual(['a-new.jpg']);
  });
  it('without a word a picture takes the corner that `px.calmest` names', async () => {
    const { said } = await ran("const {box} = (await photo.place('badge.png', {fills: 0.12}).parts).mask, size = {width: box.right - box.left, height: box.bottom - box.top}; say(JSON.stringify([box, px.calmest(await photo, size, {corners: true, margin: 0.06, keep: [await found[1].mask, await found[2].mask]})]))", [], start);
    const [lies, calm] = JSON.parse(said()!.say!) as [Record<'left' | 'top', number>, Record<'left' | 'top', number>];
    expect([Math.abs(lies.left - calm.left) <= 1, Math.abs(lies.top - calm.top) <= 1]).toEqual([true, true]);
  });
});

describe('notes on a picture', () => {
  it('names, numbers and sizes stand off the thing, each with its line', async () => {
    for (const [parts, how] of [["[{at: [100, 70], say: 'Lid'}]", '{keep: [found[1], found[2]]}'], ['[{at: found[1]}, {at: found[2]}]', "{as: 'numbers'}"], ["[{at: found[1], height: '28 cm'}]", "{as: 'sizes'}"]]) {
      const [one, was] = await run(`photo.label(${parts!}, ${how!}).save('one.png'); open(await photo).save('was.png')`);
      expect([how, sizeOf(one), apart(one, was).many > 20]).toEqual([how, [320, 240], true]);
    }
    for (const [line, why] of [['label([])', 'takes a list'], ['label([{at: 1}])', 'takes a list'], ["label([{at: [10, 10], height: '2 cm'}], {as: 'sizes'})", 'is a spot'], ["label([{at: 1, say: 'A'}], {as: 'arrows'})", 'not']] as const) await expect(run(`photo.${line}`), line).rejects.toThrow(why);
  });
  it('an arrow ends before the thing that it points at', async () => {
    const [one, was] = await run("photo.arrow([20, 20], found[1], {color: '#28a046'}).save('one.png'); open(await photo).save('was.png')");
    expect([apart(one, was).many > 60, at(one!, 100, 120), at(one!, 66, 70)]).toEqual([true, at(was!, 100, 120), at(was!, 66, 70)]);
    await expect(run('photo.arrow([20, 20], [21, 20])')).rejects.toThrow('two ends');
  });
  it('a measured line has ends, and its words stand beside it off both things', async () => {
    const [one, was] = await run("photo.measure([60, 200], [140, 200], '28 cm', {color: '#000000'}).save('one.png'); open(await photo).save('was.png')"), now = pixels(one), before = pixels(was);
    expect(at(one!, 90, 200)[0]).toBeLessThan(30);
    for (let y = 60; y < 180; y += 1) for (let x = 60; x < 140; x += 1) if (now[(y * 320 + x) * 4] !== before[(y * 320 + x) * 4]) throw new Error(`the thing is covered at ${x}, ${y}`);
    expect(apart(one, was).many).toBeGreaterThan(120);
    await expect(run('photo.measure([60, 200], [140, 200])')).rejects.toThrow('needs the words');
  });
});

it('lengths are the same share of a photo of any size', async () => {
  const wide = 5, spots: number[] = [];
  for (const by of [2, wide]) { const [one] = await run("photo.only([60, 60, 140, 180]).outline('#28a046', 10)", { files: { ...FILES, 'a.jpg': lively(by) } }); let far = 0; const y = 120 * by; const [width] = sizeOf(one) as [number]; for (let x = 0; x < width; x += 1) { const [r, g, b] = at(one!, x, y) as [number, number, number]; if (g > r + 60 && g > b + 60) far += 1; } spots.push(far / width); }
  expect(Math.abs(spots[0]! - spots[1]!)).toBeLessThan(0.006);
});

it('facts tell of sharpness, tilt and detail, and only under front 4', async () => {
  const told = async (front: 3 | 4): Promise<Record<string, unknown>> => JSON.parse((await ran('const facts = await photo.facts; say(JSON.stringify({sharpness: facts.sharpness, tilt: facts.tilt, detail: facts.detail, names: Object.keys(facts)}))', [], { front, files: FILES })).said()!.say!) as Record<string, unknown>;
  const [old, now] = [await told(3), await told(4)];
  expect([old.sharpness, old.tilt, old.detail]).toEqual([undefined, undefined, undefined]);
  expect([typeof now.sharpness, typeof now.tilt, typeof now.detail]).toEqual(['number', 'number', 'number']);
  expect((now.names as string[]).slice(0, (old.names as string[]).length)).toEqual(old.names);
});

it('a layered file is made once for each row of a list, by its name too, and gives its layers as pictures', async () => {
  const csv = new TextEncoder().encode('sku,photo\none,green.png\ntwo,badge.png\n');
  const { results, said } = await ran("say((await layers('a.psd').all).map(({name}) => name).join()); layers('a.psd').each('list.csv', (row) => ({Photo: row.photo})).save('{sku}.png')", ['green.png'], { front: 4, files: { ...FILES, 'list.csv': csv } });
  expect(names(results).filter((name) => name.endsWith('.png'))).toEqual(['one.png', 'two.png']);
  expect(said()!.say).toContain('Bag');
});
