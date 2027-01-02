// @vitest-environment jsdom
/** What the answer says of a layer that came out empty: its writer hears of it once, and then the person does. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent } from '@/lib/automation/askFace/askFace';

import type { PhotoEnd, PhotoJob } from './photoRoad';

const fake = vi.hoisted(() => ({ told: [] as string[][], programs: [] as string[], drawn: 0 }));
vi.mock('./photoPorts', () => ({ photoToolsCan: () => Promise.resolve({ ask: true, paint: false }) }));
vi.mock('./photoRoad', () => ({
  LOOKER: 'Claude', MOST_EDGE: 1, deskTextOf: () => Promise.resolve(() => null), photoSends: () => '', photoWay: () => Promise.resolve({ canPaint: false, flat: null, look: { words: 'A photo.', pictures: [] } }), photoDesk: () => ({ memory: { paid: { usd: 0, pictures: 0, refusal: null } }, photo: () => Promise.resolve(null) }),
  takePhotoRoad: async ({ run }: PhotoJob): Promise<PhotoEnd> => {
    for (const program of fake.programs) { try { const outcome = program.includes('imagine(') ? await inPasses(program, run) : await run(program, {} as never); return { program, outcome, frame: null, hidesPhoto: false, isSame: false, pictures: 0, doubts: [], notes: [], lines: [] } as never; } catch (error) { fake.told.push([program, (error as { detail: string }).detail]); } }
    throw new Error('never');
  },
}));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/platform/host/platformHost', async (original) => {
  const own = await original<{ getPlatformHost: () => object }>(), ok = (value: unknown) => Promise.resolve({ ok: true, value });
  return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: null, accounts: null, askWay: {
    state: () => ok({ chosen: 'key', hasKey: true, hint: '0000' }), onWrote: () => () => undefined, cancel: () => ok(null),
    ask: () => ok({ text: 'An answer.', usd: 0 }),
  } }) };
});
vi.mock('@/ui/canvas/program-box-lazy/programGlance', () => ({ glanceAtFiles: () => Promise.resolve({ words: 'A photo.', pictures: [], open: null }) }));

vi.mock('@/ui/canvas/program-box-lazy/programOver', async original => ({ ...await original<object>(), runProgramOver: ({ photos, program }: ProgramOver) => (program.includes('imagine(') ? inKit(program, photos!.tools) : program.startsWith('broken') ? Promise.reject(new ProgramBoxError('program', 'broken')) : Promise.resolve({ printed: '', answer: { did: 'done', say: 'The ground is sand now. The mug has a soft shadow.', value: null, missing: ['Soft shadow'] }, results: [{ kind: 'picture', name: 'new.png', width: 1, height: 1, quality: null, bytes: new Uint8Array(4) }] })) }));

import { darker, photos as samples, run as inKit, thing } from '@/lib/automation/askRoad/kitRun.harness';
import { newMemory, runInPasses, type PassJob } from '@/lib/automation/askRoad/passes';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import type { ProgramOver } from '@/ui/canvas/program-box-lazy/programOver';

import { programRoad } from './programRoad';

beforeEach(() => { fake.told = []; fake.drawn = 0; vi.stubGlobal('navigator', { onLine: true, userActivation: { isActive: true } }); });
afterEach(() => { vi.unstubAllGlobals(); });

const SHADOW = expect.stringContaining('“Soft shadow”') as unknown;
it.each([
  ['once, also when the same program runs in two steps', ['first', 'first', 'second'], [['first', SHADOW], ['first', SHADOW]]],
  ['not from the last try: the rest stands', ['broken', 'broken too', 'last'], [['broken', 'broken'], ['broken too', 'broken']]],
])('goes back to its writer %s, and then the card says that it is not there', async (_how, programs, told) => {
  fake.programs = programs;
  const all: AskFaceEvent[] = [], road = programRoad({} as never), files = [new File(['a'], 'a.jpg')];
  await road.sends(files, new AbortController().signal);
  road.begin({ words: 'Sand and a soft shadow', files, pictures: true }, (event) => { all.push(event); });
  await vi.waitFor(() => { expect(all.some(({ kind }) => kind === 'did')).toBe(true); });
  expect(fake.told).toEqual(told);
  const card = JSON.stringify(all.find(({ kind }) => kind === 'did'));
  expect([card.includes('The ground is sand now.'), card.includes('Nothing was painted for “Soft shadow”')]).toEqual([true, true]);
});

/** The steps of the photo road, with a picture that is drawn darker. */
function inPasses(program: string, run: PhotoJob['run']): ReturnType<PhotoJob['run']> {
  const imagine: PassJob['imagine'] = (...asked) => { fake.drawn += 1; return darker(...asked); };
  return runInPasses(program, { wish: 'Sand and a soft shadow', run: (text, tools) => run(text, tools), photo: name => Promise.resolve(samples[name] ?? null), memory: newMemory(), ports: { paint: () => Promise.reject(new Error('none')) } as never, cutOut: thing, imagine, signal: new AbortController().signal, agreed: { pictures: 9, usd: 9 }, agree: () => Promise.resolve(true) });
}
it('is no mistake of the writer while the picture it is made of is not drawn yet', async () => {
  // What is new in the drawing becomes the layer: nothing is, while the photo stands for it.
  fake.programs = [`const photo = await readPicture('a.jpg'), now = await imagine(photo, 'a soft shadow'), shadow = fill(80, 60, 'transparent');
for (let at = 0; at < now.data.length; at += 4) if (now.data[at] !== photo.data[at]) { shadow.data.set(now.data.subarray(at, at + 4), at); }
const doc = newFile({width: 80, height: 60}); doc.add(photo, {name: 'Photo'}); doc.add(shadow, {name: 'Soft shadow'}); savePicture(doc.draw(), 'new.png'); answer({say: 'It has a soft shadow.', did: 'done'});`];
  const all: AskFaceEvent[] = [], road = programRoad({} as never), files = [new File(['a'], 'a.jpg')];
  await road.sends(files, new AbortController().signal);
  road.begin({ words: 'Sand and a soft shadow', files, pictures: true }, (event) => { all.push(event); });
  await vi.waitFor(() => { expect(all.some(({ kind }) => kind === 'did') || fake.told.length > 0).toBe(true); });
  expect([fake.told, fake.drawn]).toEqual([[], 1]);
  expect(JSON.stringify(all.find(({ kind }) => kind === 'did'))).not.toContain('Nothing was painted');
});
it('still sends an empty layer back to the writer once the picture is drawn', async () => {
  const broken = `const photo = await readPicture('a.jpg'); await imagine(photo, 'a soft shadow');
const doc = newFile({width: 80, height: 60}); doc.add(photo, {name: 'Photo'}); doc.add(fill(80, 60, 'transparent'), {name: 'Soft shadow'}); savePicture(doc.draw(), 'new.png'); answer({say: 'It has a soft shadow.', did: 'done'});`;
  fake.programs = [broken, 'second'];
  const all: AskFaceEvent[] = [], road = programRoad({} as never), files = [new File(['a'], 'a.jpg')];
  await road.sends(files, new AbortController().signal);
  road.begin({ words: 'Sand and a soft shadow', files, pictures: true }, (event) => { all.push(event); });
  await vi.waitFor(() => { expect(all.some(({ kind }) => kind === 'did')).toBe(true); });
  expect([fake.drawn, fake.told]).toEqual([1, [[broken, SHADOW]]]);
});
