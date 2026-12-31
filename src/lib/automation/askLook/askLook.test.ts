import { describe, expect, it } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import { doneNote } from './done';
import { EDGES_PAGE, lastLook } from './edges';
import { oldAlong } from './faint';
import { lookAt, WALK_PAGE } from './look';
import { mendedAt } from './mended';
import { pairOf } from './pairs';
import { isLightOnly } from './lightOnly';
import { signsOf } from './signs';
import { lookAtTold, toldOf } from './told';
import { turnedFrom } from './turned';
import { weighed } from './weighed';

type Color = readonly [number, number, number, number?];
function drawn(width: number, height: number, at: (x: number, y: number) => Color): Pixels {
  const out = blank(width, height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const [r, g, b, a = 255] = at(x, y); out.data.set([r, g, b, a], (y * width + x) * 4); }
  return out;
}
const kinds = (before: Pixels | null, after: Pixels): string[] => [...new Set(signsOf(before, after).map(({ kind }) => kind))].sort();
const WALL: Color = [230, 230, 230], RED: Color = [200, 30, 30];
/** A soft shadow around 150,150: darkest in the middle, gone at 90 pixels. */
const shadow = (x: number, y: number): Color => { const by = Math.round(80 * Math.max(0, 1 - Math.hypot(x - 150, y - 150) / 90)); return [230 - by, 230 - by, 230 - by]; };

describe('where a finished picture may be bad', () => {
  it('sees the ring that stays when a soft shadow is taken out by a limit, and none when it is gone', () => {
    const before = drawn(300, 300, shadow);
    expect(kinds(before, drawn(300, 300, (x, y) => { const one = shadow(x, y); return one[0] < 214 ? WALL : one; }))).toContain('edge');
    expect(kinds(before, drawn(300, 300, () => WALL))).toEqual([]);
  });
  it('sees the rest of a stroke', () => {
    const isStroke = (x: number, y: number): boolean => x >= 140 && x < 152 && y >= 40 && y < 260;
    expect(kinds(drawn(300, 300, (x, y) => (isStroke(x, y) ? RED : WALL)), drawn(300, 300, (x, y) => (isStroke(x, y) && y > 210 ? RED : WALL)))).toContain('rest');
  });
  it('sees old ground on the rim of a cut-out, and a strip along a side of a cut', () => {
    const far = (x: number, y: number): number => Math.hypot(x - 150, y - 150), before = drawn(300, 300, (x, y) => (far(x, y) < 100 ? [20, 120, 130] : [255, 255, 255]));
    expect(kinds(before, drawn(300, 300, (x, y) => (far(x, y) < 100 ? [20, 120, 130] : far(x, y) < 102 ? [255, 255, 255] : [0, 0, 0, 0])))).toEqual(['rim']);
    expect(kinds(before, drawn(300, 300, (x, y) => (far(x, y) < 100 ? [20, 120, 130] : [0, 0, 0, 0])))).toEqual([]);
    expect(kinds(before, drawn(200, 200, (x, y) => (y > 196 ? [255, 255, 255] : [150, 120 + x % 9, 90])))).toEqual(['strip']);
  });
});

const FINE = JSON.stringify({ asked: [{ what: 'a row', see: 'It is there.', ok: true }], stands: [], whole: [], first: { see: 'Nothing.', ok: true } });
it('walks over the whole picture once, and shows the place that somebody names', async () => {
  const now = drawn(2000, 1000, () => WALL), fine = { see: 'Fine.', ok: true }, finished = { name: 'a.png', now, before: now, given: null, known: '' }, pictures: number[] = [];
  const look = async (walk: object): Promise<unknown[]> => ((await lookAt('Take the cup away.', finished, (question) => { pictures.push(question.pictures.length); return Promise.resolve(JSON.stringify(walk)); })).doubts ?? []).map(({ isMissed, place, why }) => [why, isMissed ?? false, place && Object.values(place.box).map((one) => Math.round(one / 10) * 10)]);
  // The picture is seen 984 pixels wide, in a frame of 8: twice that is 2000.
  expect(await look({ asked: [{ what: 'the cup', see: 'A piece of the cup is left.', ok: false, at: [508, 208, 608, 308] }], stands: [fine], whole: [], first: { see: 'The piece.', ok: false } })).toEqual([['A piece of the cup is left.', true, [970, 360, 1270, 660]]]);
  // What strikes first somewhere else is a remark of its own; a place as large as the picture is no place.
  expect(await look({ asked: [{ what: 'the cup', see: 'A piece of the cup is left.', ok: false, at: [508, 208, 608, 308] }], stands: [fine], whole: [], first: { see: 'A stain.', ok: false, at: [58, 58, 108, 108] } })).toEqual([['A piece of the cup is left.', true, [970, 360, 1270, 660]], ['A stain.', false, expect.any(Array)]]);
  expect(await look({ asked: [fine], stands: [fine], whole: [], first: { see: 'It is all blue.', ok: false, at: [8, 8, 990, 498] } })).toEqual([['It is all blue.', false, null]]);
  expect(pictures).toEqual([2, 2, 2]);
});

it('looks at all that was laid on a picture, in more than one question, and is sure only when each is answered', async () => {
  const now = drawn(1600, 400, (x) => (x % 200 < 100 ? RED : WALL)), laid = Array.from({ length: 8 }, (_, n) => ({ left: n * 200, top: 100, right: n * 200 + 100, bottom: 300 })), asked: number[] = [];
  const answer = (count: number, back: number): string => JSON.stringify({ close: Array.from({ length: count }, (_, n) => ({ see: 'It floats.', ok: n !== back })) });
  const look = (say: (count: number) => string, walk = FINE): ReturnType<typeof lookAt> => lookAt('Set them in a row.', { name: 'row.png', now, before: null, given: null, known: '', laid }, ({ page, pictures }) => { if (page === WALK_PAGE) return Promise.resolve(walk); asked.push(pictures.length); return Promise.resolve(say(pictures.length)); });
  const { doubts } = await look((count) => answer(count, 1));
  expect([asked, doubts?.map(({ place, why }) => [place?.box.left ?? null, why])]).toEqual([[6, 2], [[160, 'It floats.'], [1360, 'It floats.']]]);
  expect((await look((count) => (count === 2 ? 'Fine.' : answer(count, -1)))).doubts).toBeNull();
  expect((await look((count) => answer(count, -1), '{"asked": []}')).doubts).toBeNull();
});

describe('what a “Done” rests on', () => {
  const wall = drawn(300, 300, () => WALL), given = drawn(300, 300, shadow), finished = { name: 'a-clean.png', now: wall, before: given, given: null, known: '' };
  it('never calls a picture checked when no clear answer came', async () => {
    const looked = await lookAt('Take the shadow away.', finished, () => Promise.resolve('It is fine.'));
    expect(looked.doubts).toBeNull();
    const note = doneNote({ given: ['a.jpg', 'b.jpg', 'c.jpg'], made: [{ name: 'a-clean.png', from: 'a.jpg', change: '' }], opened: new Set(['a.jpg', 'b.jpg']), looks: [looked], pictures: ['a-clean.png'], madeAnew: false });
    expect(note.words).toBe('Not checked closely: a-clean.png.\nRead and left as they were: b.jpg.\nNot opened: c.jpg.');
  });
  it('hands on a doubt with its close pair', async () => {
    const looked = await lookAt('Take the shadow away.', finished, ({ page }) => Promise.resolve(page === WALK_PAGE ? JSON.stringify({ asked: [{ what: 'the shadow', see: 'Not clean.', ok: false }], stands: [], whole: [], first: { see: '', ok: true } }) : '{"close":[{"see":"A ring is left.","ok":false}]}'));
    expect(pairOf(looked.close.places[0]!).width).toBeGreaterThan(300);
    const note = doneNote({ given: ['a.jpg'], made: [{ name: 'a-clean.png', from: 'a.jpg', change: '' }], opened: new Set(['a.jpg']), looks: [looked], pictures: ['a-clean.png'], madeAnew: false });
    expect(note.doubts).toHaveLength(1);
    expect(note.doubts[0]!.picture!.width).toBeGreaterThan(300);
    expect(note.words).toBe('Please look at a-clean.png: A ring is left.');
  });
});

it('tells the walk where something added reaches over the edge of a thing, and says nothing of a word that lies on it or beside it', async () => {
  const now = drawn(984, 984, () => WALL), pouch = { left: 200, top: 100, right: 600, bottom: 900 }, told: string[] = [];
  const look = (label: typeof pouch): Promise<unknown> => lookAt('Add a label.', { name: 'a.png', now, before: null, given: null, known: '', laid: [pouch, label] }, ({ page, words }) => { if (page === WALK_PAGE) told.push(words); return Promise.resolve(FINE); });
  await look({ left: 550, top: 50, right: 700, bottom: 200 });
  await look({ left: 300, top: 300, right: 500, bottom: 350 });
  await look({ left: 620, top: 100, right: 720, bottom: 200 });
  // The picture is seen in its own size, in a frame of 8.
  expect(told.map((words) => words.includes('At [558, 108, 608, 208] of the picture'))).toEqual([true, false, false]);
  expect(told.map((words) => words.includes('reaches over'))).toEqual([true, false, false]);
});

describe('what is said of photos', () => {
  const done = { did: 'done', say: 'A flame burns in a.jpg.', value: ['a.jpg'] } as const, given = ['a.jpg', 'b.jpg', 'list.csv'];
  it('is looked at again where eyes can tell, not where a list decides, nothing is said of one photo, or a picture was made', () => {
    expect(toldOf(given, done, [])).toEqual([{ name: 'a.jpg', said: 'the answer names it' }, { name: 'b.jpg', said: 'the answer does not name it' }]);
    expect(toldOf(given, done, [{ kind: 'move', from: 'b.jpg', name: 'dark/b.jpg', bytes: new Uint8Array() }])).toEqual([{ name: 'a.jpg', said: 'it stays as it is' }, { name: 'b.jpg', said: 'it goes into the folder dark' }]);
    expect(toldOf(['101.jpg', '102.jpg'], { ...done, value: ['101.jpg'] }, [], 'photo,price\n101,20')).toEqual([]);
    expect(toldOf(given, { ...done, say: 'Two.', value: 2 }, [])).toEqual([]);
    expect(toldOf(given, done, [{ kind: 'picture', name: 'c.jpg', width: 1, height: 1, quality: null, bytes: new Uint8Array(4) }])).toEqual([]);
  });
  it('is in doubt only when a second one, asked alone, sees the same fault; what nobody looked at is named, and is no doubt', async () => {
    const photos = toldOf(given, done, []), look = (says: (string | null)[], broken = '') => lookAtTold({ wish: 'Where is a flame?', answer: done, photos, lists: '', read: (name) => Promise.resolve(name === broken ? null : drawn(20, 20, () => WALL)), ask: () => Promise.resolve(says.shift() ?? null) });
    const first = JSON.stringify({ photos: [{ see: 'No flame.', right: 'not named', ok: false }, { see: 'A bag.', right: 'not named', ok: true }] });
    expect(await look([first, JSON.stringify({ see: 'The wick is not lit.', right: 'A' })])).toEqual({ doubts: [{ name: 'a.jpg', why: 'The wick is not lit.' }], unseen: [] });
    expect(await look([first, JSON.stringify({ see: 'It is lit.', right: 'B' })])).toEqual({ doubts: [], unseen: [] });
    expect(await look([null])).toEqual({ doubts: [], unseen: ['a.jpg', 'b.jpg'] });
    expect(await look([JSON.stringify({ photos: [{ see: 'A flame.', right: 'named', ok: true }] })], 'b.jpg')).toEqual({ doubts: [], unseen: ['b.jpg'] });
  });
});

it('keeps a doubt that nobody weighed', async () => {
  const doubts = [{ place: null, why: 'A ring is left.' }, { place: null, why: 'It is small.' }], picture = drawn(20, 20, () => WALL), weigh = (says: string | null) => weighed('Take the shadow away', { before: picture, given: null, name: 'a.jpg', now: picture }, doubts, { files: ['a.jpg'], others: [] }, () => Promise.resolve(says));
  expect(await weigh(JSON.stringify({ remarks: [{ see: 'A pale ring is there.', holds: true }, { see: 'Fine.', holds: false }] }))).toEqual({ doubts: [{ place: null, why: 'A pale ring is there.' }], answered: [{ why: 'It is small.', instead: 'Fine.' }] });
  // Hard to see is told, and nothing is taken back without a word.
  expect((await weigh(JSON.stringify({ remarks: [{ see: 'A pale ring is there.', holds: 'slight' }, { see: '', holds: false }] }))).doubts).toEqual([{ place: null, why: 'A pale ring is there.', isSlight: true, isFaint: true }, { place: null, why: 'It is small.', isSlight: true, isFaint: true }]);
  expect(await weigh('{"remarks": []}')).toEqual({ doubts, answered: [] });
  expect(await weigh(null)).toEqual({ doubts, answered: [] });
});

it('knows a photo that was turned or mirrored, and tells whoever weighs a doubt about it', async () => {
  // Light at the left, a dark block at the top.
  const photo = drawn(80, 60, (x, y) => (y < 20 && x > 50 ? [20, 20, 20, 255] : [240 - x * 2, 200, 180, 255])), turned = drawn(60, 80, (x, y) => { const at = ((59 - x) * 80 + y) * 4; return [photo.data[at]!, photo.data[at + 1]!, photo.data[at + 2]!, 255]; }), lighter = { ...photo, data: photo.data.map((one, n) => (n % 4 === 3 ? one : one + 12)) };
  expect([turnedFrom(photo, turned)?.words.includes('a quarter to the right'), turnedFrom(photo, photo), turnedFrom(photo, lighter)]).toEqual([true, null, null]);
  let words = '';
  await weighed('Stand them upright', { before: photo, given: null, name: 'a.jpg', now: turned, turned: turnedFrom(photo, turned)!.words }, [{ place: null, why: 'It lies on its side.' }], { files: ['a.jpg'], others: [] }, (question) => { ({ words } = question); return Promise.resolve(null); });
  expect(words).toContain('done on purpose');
});

it('measures a line of the old color round a thing, and none where the whole thing took the new one', () => {
  const far = (x: number, y: number): number => Math.hypot(x - 150, y - 150), before = drawn(300, 300, (x, y) => (far(x, y) < 90 ? RED : WALL)), green: Color = [40, 140, 60];
  expect(oldAlong(before, drawn(300, 300, (x, y) => (far(x, y) < 87 ? green : far(x, y) < 90 ? RED : WALL)))?.share).toBeGreaterThan(0.3);
  expect(oldAlong(before, drawn(300, 300, (x, y) => (far(x, y) < 90 ? green : WALL)))?.share ?? 0).toBeLessThan(0.05);
});

it('follows all edges, and tells what the large model sees: for one or two slight flaws nothing begins anew, a remark is taken back only with what is there instead, and without its answer the first look stands', async () => {
  const before = drawn(600, 400, (x, y) => (Math.hypot(x - 300, y - 200) < 120 ? RED : [90, 120, 90])), now = drawn(600, 400, (x, y) => (Math.hypot(x - 300, y - 200) < 120 ? RED : WALL)), finished = { name: 'a.png', now, before, given: null, known: '' }, first = Promise.resolve({ name: 'a.png', doubts: [], close: { places: [], isPair: true, ground: null } });
  const small = ({ page, pictures }: { page: string; pictures: readonly Pixels[] }): Promise<string> => Promise.resolve(JSON.stringify(page === EDGES_PAGE ? { pieces: pictures.slice(2).map((_, n) => (n < 2 ? { fault: 'rim', sure: 80 - n, where: 'a green line' } : { fault: 'none', sure: 90, where: '' })) } : { faults: [] }));
  const told = async (flaw: string | null): Promise<Awaited<ReturnType<typeof lastLook>>> => (await lastLook('A light ground', finished, first, 1, small, ({ pictures }) => Promise.resolve(flaw && JSON.stringify({ pieces: pictures.slice(2).map((_, n) => ({ see: 'A green line on the right.', flaw: n ? 'none' : flaw })) }))));
  const faint = (await told('slight')).doubts!;
  expect([(await told('plain')).doubts!.map(({ isFaint }) => isFaint), faint.map(({ isFaint, isSlight, why }) => [isFaint, isSlight, why])]).toEqual([[undefined], [[true, true, 'A green line on the right.']]]);
  // Three small teeth under the magnifying glass are no reason either, unless whoever saw the whole named one of them.
  const many = async (said: readonly { place: null; why: string }[]): Promise<readonly unknown[]> => (await lastLook('A light ground', finished, Promise.resolve({ name: 'a.png', doubts: said, close: { places: [], isPair: true, ground: null } }), 1, ({ page, pictures }) => Promise.resolve(JSON.stringify(page === EDGES_PAGE ? { pieces: pictures.slice(2).map((_, n) => ({ fault: 'torn', sure: 80 - n, where: 'uneven' })) } : { faults: [] })), ({ pictures }) => Promise.resolve(JSON.stringify({ pieces: pictures.slice(2).map(() => ({ see: 'The edge is slightly uneven.', flaw: 'slight' })) })))).doubts!.map(({ isFaint }) => isFaint);
  expect([await many([]), (await many([{ place: null, why: 'Its edge is ragged.' }])).every((one) => one === undefined)]).toEqual([[true, true, true], true]);
  expect([(await told('none')).doubts, (await told('none')).answered?.[0], (await told(null)).doubts]).toEqual([[], { why: 'a green line', instead: 'A green line on the right.' }, []]);
});

it('takes a mend only when the look likes it better in both orders, changes nothing outside of the place, and tells what is not gone', async () => {
  const box = { left: 100, top: 100, right: 200, bottom: 200 }, now = drawn(400, 300, (x, y) => (Math.hypot(x - 150, y - 150) < 9 ? RED : x > 300 && y > 200 ? [20, 20, 20, 255] : WALL)), finished = { name: 'a.png', now, before: null, given: null, known: '' };
  const doubt = { kind: 'rest' as const, why: 'A red dot is left.', place: { box, signs: [], before: null, now } }, looked = { name: 'a.png', doubts: [doubt], close: { places: [], isPair: false, ground: null } };
  const mended = async (better: readonly string[], named: string): Promise<unknown[]> => {
    const answers = [...better], end = await mendedAt('Take the dot away', finished, looked, [], () => Promise.resolve(JSON.stringify({ better: answers.shift() ?? 'same', named })));
    const isIn = (p: number): boolean => { const x = p % 400, y = (p - x) / 400; return x >= box.left && x < box.right && y >= box.top && y < box.bottom; };
    return [end.now.data[(150 * 400 + 150) * 4 + 1] !== RED[1], end.now.data.every((one, at) => one === now.data[at] || isIn(at >> 2)), end.looked.doubts!.length];
  };
  expect([await mended(['B', 'A'], 'gone'), await mended(['B', 'A'], 'left'), await mended(['B', 'B', 'B', 'B'], 'gone'), await mended(['same'], 'left')]).toEqual([[true, true, 0], [true, true, 1], [false, true, 1], [false, true, 1]]);
});

it('a program is taken for light and color alone only when it does nothing else to the picture', () => {
  const light = "const p = await readPicture('a (1).jpg');\nconst out = await fixLight(p, {by: 0.3, white: seen(p, [1, 2, 3, 4])});\nawait savePicture(out, 'a.jpg');\nanswer({say: 'Lighter, change(d) nothing else.', did: 'done'});";
  expect([light, light.replace('fixLight(p,', 'recolor(p,'), `${light}\nsavePicture(change(p, (r, g, b, a) => [r, g, b, a]), 'b.jpg');`, light.replace('answer(', 'out.data[0] = 1;\nanswer('), `${light}\ncut(out, [0, 0, 9, 9]);`, light.replace('out, \'a.jpg\'', '`${cut(p)}`')].map(isLightOnly)).toEqual([true, false, false, false, false, false]);
  // A line says it in its own words; about one thing, or with one more step, it is more than light.
  expect(['photo.light(0.4)', "photo.light({warmer: 0.3}).light(0.2).say('Das Foto ist jetzt etwas heller.')", 'photos.forEach((one) => one.light(0.3))', "open('a.jpg').light(-0.2).save('b.jpg')", 'found[1].light(0.3)', 'photo.only(found[1]).light(0.3)', 'photo.without(found[1]).light(0.3)', 'photo.light(0.3).turn(-3, {level: true})', "photo.light(0.3).write('Sale')"].map(isLightOnly)).toEqual([true, true, true, true, false, false, false, false, false]);
});
