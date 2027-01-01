import { describe, expect, it } from 'vitest';

import type { Pixels, Size } from '@/lib/automation/askChain/types';

import { amongOthers, heldAgainst } from './against';
import { askEye, seenBy, shownOf } from './eye';
import { gistOf, type PhotoGist } from './facts';
import { glancesIn } from './glance';
import { groupsOf } from './groups';
import { askLine, forPhoto, lineIn, ownOf } from './line';
import { noteOf, offeredFor, takeUp } from './note';

type Rgb = readonly [number, number, number];
interface Drawn { readonly ground?: Rgb; readonly thing?: Rgb; readonly busy?: boolean; readonly by?: number; readonly at?: number; readonly seed?: number }
const SIDE = 240;
/** A striped block on a ground; `at`: how far it is moved to the left. */
function draw({ at = 0, busy = false, by = 1, ground = [250, 250, 250], seed = 0, thing = [120, 60, 40] }: Drawn = {}): { readonly photo: Pixels; readonly cover: (size: Size) => Uint8Array } {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4), isIn = (x: number, y: number): boolean => x >= 80 - at && x < 160 - at && y >= 60 && y < 190;
  for (let p = 0; p < SIDE * SIDE; p += 1) {
    const x = p % SIDE, y = Math.floor(p / SIDE), own = isIn(x, y), shade = own ? ((x + seed * 3) >> 3) % 2 * 24 : busy ? ((x >> 2) + (y >> 2)) % 3 * 40 - 40 : 0;
    data.set([...(own ? thing : ground).map((v) => (v + shade) * by), 255], p * 4);
  }
  return { photo: { width: SIDE, height: SIDE, data }, cover: ({ height, width }) => Uint8Array.from({ length: width * height }, (_, p) => (isIn(Math.floor((p % width) * SIDE / width), Math.floor(Math.floor(p / width) * SIDE / height)) ? 255 : 0)) };
}
const gist = (name: string, how: Drawn = {}): PhotoGist => { const { cover, photo } = draw(how); return gistOf(name, photo, cover); };
const THINGS: readonly Rgb[] = [[120, 60, 40], [40, 90, 60], [60, 60, 110], [150, 110, 40]];
const plain = THINGS.map((thing, n) => gist(`plain-${n.toString()}.jpg`, { thing, seed: n })), scenes = THINGS.map((thing, n) => gist(`scene-${n.toString()}.jpg`, { thing, busy: true, ground: [150, 130, 100], seed: n }));

describe('the photos of a project in groups', () => {
  it('puts plain grounds and scenes apart, whatever the things are, and tries a line on two of a group', () => {
    const { groups, odd } = groupsOf([...plain, ...scenes]);
    expect(groups.map(({ names }) => [...names].sort())).toEqual(expect.arrayContaining([plain.map(({ name }) => name), scenes.map(({ name }) => name)]));
    expect(groups).toHaveLength(2);
    for (const { hardest, middle, names } of groups) { expect(names).toContain(middle); expect(names).toContain(hardest); expect(hardest).not.toBe(middle); }
    expect(odd).toEqual([]);
  });
  it('names the double, the dark one, the one that is cut off and the only scene', () => {
    const { odd } = groupsOf([...plain, gist('again.jpg', { thing: THINGS[1]!, seed: 1 }), gist('dark.jpg', { by: 0.45 }), gist('cut.jpg', { at: 80, thing: [90, 40, 90] }), gist('scene.jpg', { busy: true, ground: [150, 130, 100] })]), why = new Map(odd.map((one) => [one.name, one.why]));
    expect([...why.keys()].filter((name) => name.startsWith('plain')).length).toBeLessThanOrEqual(1);
    expect(odd.find(({ why: words }) => words.includes('the same photo as'))).toBeDefined();
    expect(why.get('dark.jpg')).toContain('darker');
    expect(why.get('cut.jpg')).toContain('cut off at the left');
    expect(why.get('scene.jpg')).toContain('behind it');
  });
});

describe('the one look', () => {
  const all = [...plain, ...scenes], names = all.map(({ name }) => name), grouped = groupsOf(all);
  it('loses no photo that the answer passes over, and takes none twice', () => {
    const seen = seenBy('Here: {"groups": [{"name": "plain", "photos": [1, 2, 99], "work": "w"}, {"name": "scenes", "photos": [2, 5]}], "again": [{"what": "a stand", "photos": [5], "box": [10, 20, 60, 90]}], "matters": ["ground", "taste"]}', names, grouped)!;
    expect(seen.groups.flatMap(({ photos }) => photos).sort()).toEqual([...names].sort());
    expect(seen.groups[0]!.photos).toEqual(expect.arrayContaining(plain.map(({ name }) => name)));
    expect(seen.again[0]).toMatchObject({ best: names[4], box: { left: 0.1, bottom: 0.9 } });
    expect(seen.matters).toEqual(['ground']);
    expect(seenBy('I cannot say.', names, grouped)).toBeNull();
  });
  it('shows a spread of a large project, with what is hardest and odd in it', () => {
    const shown = shownOf(grouped, 5);
    expect(shown.length).toBeLessThanOrEqual(5);
    for (const { hardest, middle } of grouped.groups) expect(shown).toEqual(expect.arrayContaining([hardest, middle]));
    const { pictures, words } = askEye('On white.', names, grouped, new Map(names.map((name) => [name, draw().photo])));
    expect(pictures).toHaveLength(1);
    expect(words).toContain('8 photos');
  });
  it('counts a pair that is not spoken of as not looked at', () => {
    expect(glancesIn('{"pairs": [{"n": 2, "is": "wrong", "why": "a foot is left"}, {"n": 7, "is": "right"}]}', 2)).toEqual([null, { is: 'wrong', why: 'a foot is left' }]);
  });
});

describe('the line of a group', () => {
  it('gives each photo its own place, and is refused when it names one of its own', () => {
    const own = ownOf(plain[0]!)!, larger = { ...plain[0]!, width: plain[0]!.width * 10, height: plain[0]!.height * 10 }, [inThree, inFour] = [ownOf(larger).box, ownOf(larger, 4).box], by = Math.max(larger.width, larger.height);
    // Each front counts in its own unit; outward to a whole one.
    if (by >= 1000) inThree.forEach((side, n) => { expect(Math.abs(side * 1000 / 640 - inFour[n]!)).toBeLessThanOrEqual(2.6); });
    expect(own.box[0]).toBeLessThan(80); expect(own.box[2]).toBeGreaterThan(160);
    expect(own.main).toEqual(own.box);
    const { facts, thing } = plain[0]!, two = ownOf({ ...plain[0]!, facts: { ...facts!, box: { left: 0.2, top: 0.2, right: 0.9, bottom: 0.8 } }, thing: { ...thing!, pieces: 2, main: { left: 0.2, top: 0.2, right: 0.6, bottom: 0.7 } } });
    expect(two.main[2]).toBeLessThan(two.box[2] - 40);
    const words = (one: typeof own): string => askLine('In green.', { project: '', same: '', stay: '' }, { name: 'mugs', photos: [one.file], work: 'a new color' }, { middle: one.file, hardest: one.file, hard: '' }, new Map([[one.file, draw().photo]]), new Map([[one.file, draw().photo]]), new Map([[one.file, one]]), '').words;
    expect(words(own)).not.toContain('own.main'); expect(words(two)).toContain('own.main');
    expect(forPhoto('go(own.box);', own)).toMatch(/^const own = \{.*"box".*\};\ngo\(own\.box\);$/u);
    expect(lineIn('```js\nconst p = await readPicture(own.file);\n```')).toBe('const p = await readPicture(own.file);');
    expect(lineIn('```js\nconst p = await readPicture("a.jpg");\n```')).toBeNull();
    expect(lineIn('```js\ncutOut(p, "it", seen(p, [1, 2, 3, 4]));\n```')).toBeNull();
    // Under front 4 no place that was typed passes either; a size, a share and a curve are no places.
    const inFront = (line: string): (string | null)[] => [lineIn(`\`\`\`js\n${line}\n\`\`\``), lineIn(`\`\`\`js\n${line}\n\`\`\``, 4)];
    for (const line of ["photo.find('the mug', [12, 40, 300, 410])", 'photo.erase([[120, 402], [240, 380], [246.5, 392]])', "photo.find('it', {cx: 300, cy: 200, r: 40})"]) expect(inFront(line)).toEqual([line, null]);
    for (const line of ["photo.find('the mug', own.box).background('#fff', {size: [1200, 1500]})", 'photo.text("Sale", {at: [0.5, 0.2]}).curve([[0, 0], [0.5, 0.6], [1, 1]])']) expect(inFront(line)).toEqual([line, line]);
  });
});

describe('a result held against its photo', () => {
  const NEW: Rgb = [230, 220, 203], { cover, photo } = draw({ ground: [180, 180, 180] });
  const made = (change: (x: number, y: number, isThing: boolean) => Rgb | null): Pixels => { const mask = cover(photo), data = photo.data.slice(); for (let p = 0; p < mask.length; p += 1) { const x = p % SIDE, y = Math.floor(p / SIDE), own = change(x, y, mask[p]! > 0) ?? (mask[p] ? null : NEW); if (own) data.set(own, p * 4); } return { ...photo, data }; };
  const why = (result: Pixels): string => heldAgainst('a', photo, result, cover).faults.map((one) => one.why).join('; ');
  it('says nothing of a right one, and names a bite, a wrong color and old ground', () => {
    expect(why(made(() => null))).toBe('');
    expect(why(made((x, y, isThing) => (isThing && Math.hypot(x - 120, y - 120) < 12 ? NEW : null)))).toContain('a part of the thing is gone');
    expect(why(made((x, y, isThing) => { const p = (y * SIDE + x) * 4; return isThing ? [photo.data[p]! * 0.6, photo.data[p + 1]!, Math.min(255, photo.data[p + 2]! + 60)] : null; }))).toContain('another color');
    expect(why(made((x, y, isThing) => (!isThing && x > 170 && x < 200 && y > 100 && y < 130 ? [180, 180, 180] : null)))).toContain('old ground');
  });
  it('holds a thing in a new color, dark or near to its ground, for as sharp and whole as it was, and finds a blur and a bite in it', () => {
    const grained = { ...photo, data: photo.data.map((one, p) => (p % 4 === 3 ? one : one + ((p >> 2) * 7 + Math.floor((p >> 2) / SIDE) * 13) % 23 - 11)) }, mask = cover(photo), lightAt = (p: number): number => grained.data[p * 4]! + grained.data[p * 4 + 1]! + grained.data[p * 4 + 2]!;
    const usual = lightAt(120 * SIDE + 120), faultsOf = (color: Rgb, toward: (p: number) => number = lightAt, isBite: (p: number) => boolean = () => false, ground: Rgb = [180, 180, 180]): string[] => {
      const data = grained.data.slice();
      for (let p = 0; p < mask.length; p += 1) if (mask[p]! > 127) data.set(isBite(p) ? ground : color.map((one) => one * toward(p) / usual), p * 4);
      for (let p = 0; p < mask.length; p += 1) if (mask[p]! <= 127) data.set(ground, p * 4);
      return heldAgainst('a', grained, { ...grained, data }, cover, { keepsColor: false, hasNewGround: false }).faults.map((one) => one.why);
    };
    const blurred = (p: number): number => { let sum = 0; for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) sum += lightAt(p + v * SIDE + u); return sum / 25; };
    for (const color of [[24, 24, 26], [30, 60, 140], [186, 184, 182]] as Rgb[]) expect(faultsOf(color)).toEqual([]);
    // Of a white one on light gray, too, a part that is gone is told, however near the two colors are.
    expect(faultsOf([236, 236, 235], lightAt, () => false, [216, 216, 215])).toEqual([]);
    expect(faultsOf([236, 236, 235], lightAt, (p) => p < 95 * SIDE, [216, 216, 215])).toEqual(['a part of the thing is gone, the new ground shows there']);
    expect(faultsOf([30, 60, 140], blurred)).toEqual(['the thing is softer than in its photo']);
    expect(faultsOf([30, 60, 140], lightAt, (p) => Math.hypot(p % SIDE - 120, Math.floor(p / SIDE) - 120) < 12)).toEqual(['a part of the thing is gone, the new ground shows there']);
  });
  it('sees in the group which one has another ground', () => {
    const all = amongOthers([made(() => null), made(() => null), made(() => null), made((_x, _y, isThing) => (isThing ? null : [214, 220, 230]))].map((one, n) => heldAgainst(n.toString(), photo, one, cover)));
    expect(all.map(({ faults }) => faults.some((one) => one.why.includes('not the one of the others')))).toEqual([false, false, false, true]);
  });
});

describe('what is kept of a project', () => {
  const all = [...plain, ...scenes], seen = seenBy('{"project": "blocks", "groups": [{"name": "plain", "photos": [1, 2, 3, 4], "work": "w"}, {"name": "scenes", "photos": [5, 6, 7, 8], "work": "v"}]}', all.map(({ name }) => name), groupsOf(all))!;
  const note = noteOf('On beige.', seen, new Map([['plain', 'one();'], ['scenes', 'two();']]), new Map(all.map((one) => [one.name, one])));
  it('gives a new photo the line of the group it is like, also after it was saved, and sends on what is like none', () => {
    const { fresh, known } = takeUp(JSON.parse(JSON.stringify(note)) as typeof note, [gist('new.jpg', { thing: [90, 30, 90] }), gist('room.jpg', { busy: true, ground: [150, 130, 100], thing: [90, 30, 90] }), gist('night.jpg', { ground: [20, 20, 30], thing: [200, 200, 190] })]);
    expect(known.get('new.jpg')?.line).toBe('one();');
    expect(known.get('room.jpg')?.line).toBe('two();');
    expect(fresh).toEqual(['night.jpg']);
  });
  it('offers a correction for the others of its group and keeps the last word on each photo', () => {
    const first = offeredFor(note, { photo: 'plain-0.jpg', group: 'plain', said: 'softer shadow' }, seen.groups[0]!.photos), next = offeredFor(first.note, { photo: 'plain-0.jpg', group: 'plain', said: 'no shadow' }, seen.groups[0]!.photos);
    expect(first.others).toEqual(['plain-1.jpg', 'plain-2.jpg', 'plain-3.jpg']);
    expect(next.note.corrections.map(({ said }) => said)).toEqual(['no shadow']);
  });
});
