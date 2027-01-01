/** What was good stays, whatever a later program makes or says; and a doubt is held against the picture and the place that it is of. */
import { expect, it, vi } from 'vitest';

import type { ModelAsk } from '@/lib/automation/askChain/types';
import type { Doubt } from '@/lib/automation/askLook/look';

import type { ClearAway, CutOut } from './contract';
import { photos, plain, run } from './kitRun.harness';
import { lookHere } from './overLook';
import { newMemory, type Memory } from './passes';
import { takeRoad, type RoadJob } from './road';

const NAMES = ['cup.jpg', 'jar.jpg', 'pot.jpg'];
for (const [n, name] of NAMES.entries()) photos[name] = plain(80, 60, 200 + n);
/** The kit gives no result the name of a given photo. */
const fresh = (...names: readonly string[]): string[] => names.map((name) => name.replace('.', '-new.'));
const js = (program: string): string => `\`\`\`js\n${program}\n\`\`\``, no = js("answer({did: 'refuse', say: 'The jar cannot be done.'});");
const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
const at = (why: string, place: ReturnType<typeof box> | null, more: Partial<Doubt> = {}): Doubt => ({ why, place: place && { box: place, signs: [], before: null, now: photos['cup.jpg']! }, ...more });
/** Darkens a corner of each photo and saves it. */
const make = (names: readonly string[], as = (name: string): string => name, by = 90): string => js(`for (const [name, to] of ${JSON.stringify(names.map((name) => [name, as(name)]))}) { const photo = await readPicture(name); for (let n = 0; n < 400; n += 1) if (n % 4 !== 3) photo.data[n] -= ${by.toString()}; savePicture(photo, to); } answer({say: 'Made it white.'});`);

/** `finds`: for each result in turn, what is said of its pictures by name. */
async function road(over: Partial<RoadJob> & { readonly writes: readonly string[]; readonly finds: readonly Readonly<Record<string, readonly Doubt[]>>[] }) {
  const { finds, writes, ...more } = over, left = [...writes], files = more.files ?? NAMES;
  /** A program runs several times until its pictures are there: its result is looked at once. */
  const looked: string[] = [];
  let now = '';
  const write = vi.fn<RoadJob['write']>(() => Promise.resolve(left.shift() ?? 'KEEP'));
  const eyes: RoadJob['eyes'] = { ...lookHere, gain: () => Promise.resolve(0), over: ({ one: { name } }) => { if (!looked.includes(now)) looked.push(now); return Promise.resolve({ now: null, looked: { name, close: { places: [], isPair: false, ground: null }, doubts: finds[looked.indexOf(now)]?.[name] ?? [] } }); } };
  const end = await takeRoad({
    wish: 'Make the background white', files, lists: '', page: 'THE PAGE', task: { words: 'x', about: 'x', pictures: 1 }, pictures: [], run: (program, tools) => { now = program; return run(program, tools, files); }, photo: (name) => Promise.resolve(photos[name] ?? null), eyes,
    ports: { ask: (_: ModelAsk) => Promise.resolve({ usd: 0, ms: 1, text: '{}' }), cutout: vi.fn(), paint: vi.fn() } as never, cutOut: vi.fn(), imagine: vi.fn(), signal: new AbortController().signal, write, glance: () => Promise.resolve({ words: '', pictures: [] }), look: 'always', jpeg: () => Promise.resolve(new Uint8Array(2)), onStage: () => undefined, agree: () => Promise.resolve(true), ...more,
  });
  return { end, write, names: end.outcome.results.map(({ name }) => name).sort(), say: end.outcome.answer?.say ?? '' };
}
const spot = at('The rim is gray.', box(0, 0, 20, 10)), miss = at('The ground is still gray.', null, { isMissed: true });

it('keeps the good pictures of the other photos beside a mend that made only one again, and loses none for a name that says nothing', async () => {
  const kept = await road({ writes: [make(NAMES), make(['jar.jpg'], undefined, 120)], finds: [{ 'jar-new.jpg': [spot] }] });
  expect([kept.names, kept.end.looks.length, kept.end.looks.flatMap(({ doubts }) => doubts)]).toEqual([fresh(...NAMES), 3, []]);
  expect(kept.say).toContain('The pictures of cup.jpg, pot.jpg are from the try before.');
  // The mended one, and not the first.
  expect((kept.end.outcome.results.find(({ name }) => name === 'jar-new.jpg') as { bytes: Uint8Array }).bytes[0]).toBe(201 - 120);
  const unnamed = await road({ writes: [make(NAMES), make(['jar.jpg'], () => 'new.png')], finds: [{ 'jar-new.jpg': [spot] }] });
  expect(unnamed.names).toEqual(fresh(...NAMES));
  // One that was left out because it was wrong is still asked for.
  const left = await road({ wish: 'Make all white', writes: [make(NAMES), make(['cup.jpg', 'pot.jpg'], undefined, 120), make(NAMES, undefined, 130)], finds: [{ 'jar-new.jpg': [miss] }] });
  expect([left.names, left.say, left.write.mock.calls.length]).toEqual([fresh(...NAMES), 'Made it white.', 3]);
  // A sheet that is made again takes the place of what lay beside it.
  const sheet = await road({ writes: [make([...NAMES, 'cup.jpg'].slice(1), (name) => (name === 'cup.jpg' ? 'sheet.png' : name)), make(['cup.jpg'], () => 'sheet.png')], finds: [{ 'sheet.png': [miss] }] });
  expect(sheet.names).toEqual(['sheet.png']);
});

it('keeps what the kit doubts of a picture that stays, and nothing of one that was made again or left out', async () => {
  const says = (program: string, ...signs: readonly string[]): string => program.replace('for (', `for (const sign of ${JSON.stringify(signs)}) console.log('Careful: ' + sign); for (`);
  const first = says(make(NAMES), 'cup.jpg: it is soft.', 'in pot-new.jpg the words run off.', 'jar.jpg: it is soft.', 'in jar-new.jpg the words run off.', 'it is dark.'), signs = ['Careful: cup.jpg: it is soft.', 'Careful: in pot-new.jpg the words run off.', 'Careful: it is dark.'];
  const again = await road({ writes: [first, make(['jar.jpg'], undefined, 120)], finds: [{ 'jar-new.jpg': [spot] }] });
  expect([again.names, again.end.outcome.printed.split('\n')]).toEqual([fresh(...NAMES), signs]);
  const still = await road({ writes: [first, says(make(['jar.jpg'], undefined, 120), 'jar.jpg: it is soft.')], finds: [{ 'jar-new.jpg': [spot] }] });
  expect(still.end.outcome.printed.split('\n')).toEqual(['Careful: jar.jpg: it is soft.', ...signs]);
  // One name that stands in another one is another photo.
  const alike = { '1.jpg': plain(80, 60, 210), '11.jpg': plain(80, 60, 220) };
  Object.assign(photos, alike);
  const numbered = await road({ files: Object.keys(alike), writes: [says(make(Object.keys(alike)), '11.jpg: it is soft.'), make(['11.jpg'], undefined, 120)], finds: [{ '11-new.jpg': [spot] }] });
  expect([numbered.names, numbered.end.outcome.printed]).toEqual([['1-new.jpg', '11-new.jpg'], '']);
});

it('hands out the good pictures beside a no for one of them, and only the no when nothing good is left', async () => {
  const some = await road({ writes: [make(NAMES), no], finds: [{ 'jar-new.jpg': [miss] }] });
  expect([some.names, some.say]).toEqual([fresh('cup.jpg', 'pot.jpg'), '2 of 3 pictures came out well. Left out: jar-new.jpg. The jar cannot be done.']);
  const unmade = await road({ wish: 'Make all white', writes: [make(['cup.jpg', 'pot.jpg']), no], finds: [{}] });
  expect([unmade.names, unmade.say, unmade.end.looks.length]).toEqual([fresh('cup.jpg', 'pot.jpg'), 'Done for 2 pictures. Not done: jar.jpg. The jar cannot be done.', 2]);
  const none = await road({ files: ['cup.jpg'], writes: [make(['cup.jpg']), no], finds: [{ 'cup-new.jpg': [miss] }] });
  expect([none.names, none.say]).toEqual([[], 'The jar cannot be done.']);
});

const stamp = box(20, 15, 50, 45), clear: ClearAway = ({ photo }) => Promise.resolve({ ok: true, usd: 0, said: 'clear: filled', at: stamp, made: { ...photo, data: photo.data.map((one, n) => (n % 4 === 3 ? one : one - 20)) } });
const states = ({ steps }: Memory): string[] => [...steps.values()].map(({ of, state }) => `${of} ${state}`).sort();

it('holds a smear against the filling of its own photo alone', async () => {
  const memory = newMemory(), fills = js(`for (const name of ${JSON.stringify(NAMES)}) { const photo = await readPicture(name); savePicture(await clear(photo, seen(photo, [[20, 15], [50, 15], [50, 45], [20, 45]])), name); } answer({say: 'Gone.'});`);
  const { names } = await road({ clear, memory, writes: [fills], finds: [{ 'jar-new.jpg': [at('A smear shows.', box(25, 20, 40, 40))] }] });
  expect([states(memory), names]).toEqual([['cup.jpg done', 'jar.jpg refused', 'pot.jpg done'], fresh(...NAMES)]);
});

it('compares a place only in a picture of the same size: a doubt about a title takes no good filling back', async () => {
  const on = (size: string): string => js(`const photo = await readPicture('cup.jpg'); savePicture(${size.replace('IT', 'await clear(photo, seen(photo, [[20, 15], [50, 15], [50, 45], [20, 45]]))')}, 'cup.jpg'); answer({say: 'Gone.'});`), finds = [{ 'cup-new.jpg': [at('The title is hard to read.', box(22, 18, 40, 40))] }];
  const larger = await road({ clear, files: ['cup.jpg'], writes: [on('resize(IT, {width: 200})')], finds }), same = await road({ clear, files: ['cup.jpg'], writes: [on('IT')], finds });
  expect([larger.names, larger.end.looks[0]!.doubts!.length, same.names]).toEqual([fresh('cup.jpg'), 1, []]);
  // Cropped first and filled then: the place is that in the picture, and not in the photo.
  const cropped = js("const whole = await readPicture('cup.jpg'); const photo = {left: 0, top: 0, width: 60, height: 50, data: new Uint8ClampedArray(12000)}; for (let y = 0; y < 50; y += 1) for (let n = 0; n < 240; n += 1) photo.data[y * 240 + n] = whole.data[((y + 5) * 80 + 10) * 4 + n]; savePicture(await clear(photo, seen(photo, [[20, 15], [50, 15], [50, 45], [20, 45]])), 'cup.jpg'); answer({say: 'Gone.'});");
  expect((await road({ clear, files: ['cup.jpg'], writes: [cropped], finds: [{ 'cup-new.jpg': [at('A smear shows.', box(22, 17, 40, 40))] }] })).names).toEqual([]);
  // Two stamps in opposite corners: what lies between them was never filled.
  const two: ClearAway = async (...all) => ({ ...await clear(...all), at: box(0, 0, 80, 60), places: [box(0, 0, 10, 10), box(70, 50, 80, 60)] }) as never;
  expect((await road({ clear: two, files: ['cup.jpg'], writes: [on('IT')], finds })).names).toEqual(fresh('cup.jpg'));
});

it('asks its writer to mend an outline drawn by hand before the picture is refused for it', async () => {
  const refused: CutOut = () => Promise.resolve({ ok: false, usd: 0, say: 'cutOut could not get the lamp.' }), cut = js("const photo = await readPicture('lamp.jpg'); savePicture(await cutOut(photo, 'the lamp', [10, 10, 60, 50]), 'lamp.jpg'); answer({say: 'Done.'});");
  photos['lamp.jpg'] = { ...plain(80, 60, 220), data: plain(80, 60, 220).data.map((one, n) => { const x = Math.floor(n / 4) % 80, y = Math.floor(n / 320); return n % 4 !== 3 && x >= 20 && x < 60 && y >= 12 && y < 48 ? 40 : one; }) };
  const edge = [[20, 12], [30, 12], [40, 12], [50, 12], [60, 12], [60, 24], [60, 36], [60, 48], [50, 48], [40, 48], [30, 48], [20, 48], [20, 36], [20, 24]], traced = (ground: string): string => js(`const photo = await readPicture('lamp.jpg'); const lamp = traced(photo, 'the lamp', seen(photo, ${JSON.stringify(edge)})); savePicture(newGround(photo, lamp, '${ground}'), 'lamp.jpg'); answer({say: 'Done.'});`);
  const { end, names, write } = await road({ cutOut: refused, files: ['lamp.jpg'], writes: [cut, traced('#f0f0f0'), traced('#ffffff')], finds: [{ 'lamp-new.jpg': [at('A thin rim is left.', box(5, 5, 20, 20), { kind: 'rim' })] }] });
  expect([write.mock.calls.length, String(write.mock.calls[2]?.[0]).includes('A thin rim is left.'), names, end.outcome.answer?.did]).toEqual([3, true, fresh('lamp.jpg'), 'done']);
});

it('says which steps the pictures were made with that are handed out, and not those of one left out', async () => {
  const memory = newMemory(), draws = js(`for (const name of ${JSON.stringify(NAMES)}) { const photo = await readPicture(name); savePicture(await imagine(photo, 'A cat in ' + name), name); } answer({say: 'Drawn.'});`);
  const imagine: RoadJob['imagine'] = ({ photo }) => Promise.resolve({ ok: true, usd: 0.05, said: 'drawn', made: { ...photo, data: photo.data.map((one, n) => (n % 4 === 3 ? one : one - 50)) } });
  const { end } = await road({ memory, imagine, writes: [draws, no], finds: [{ 'jar-new.jpg': [miss] }] });
  expect([end.used!.map(({ of }) => of), [...end.gone!]]).toEqual([['cup.jpg', 'pot.jpg'], ['jar.jpg']]);
  // A picture that the program had changed before it was drawn on is told in words, and is of its photo all the same.
  const changed = await road({ imagine, read: () => ['cup.jpg'], writes: [draws.replace('savePicture', 'photo.data[0] = 7; savePicture'), make(['jar.jpg'], undefined, 120)], finds: [{ 'jar-new.jpg': [spot] }] });
  expect([changed.names, changed.end.used!.length]).toEqual([fresh(...NAMES), 3]);
});
