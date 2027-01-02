// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent, AskRoadRun, AskSends } from '@/lib/automation/askFace/askFace';
import { WALK_PAGE } from '@/lib/automation/askLook/look';
import { CHECK_PAGE, SURE_PAGE } from '@/lib/automation/askLook/checked';
import { TOLD_PAGE, WHO_PAGE } from '@/lib/automation/askLook/told';
import { NoAnswer, type ModelAsk, type PaintAsk } from '@/lib/automation/askChain/types';
import type { Imagine } from '@/lib/automation/askRoad/contract';
import { photos, run as runInKit } from '@/lib/automation/askRoad/kitRun.harness';
import { writerPage } from '@/lib/automation/program/writerPage';
import { KEPT } from '@/lib/automation/programBox/keptNames';
import type { ProgramBoxJob } from '@/lib/automation/programBox/programBoxRun';
import { WriterError } from '@/lib/automation/program/writeProgram';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { createBlankDocument, type Document } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { cpuBudgetMs } from '@/test/cpuBudget';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';

const fake = vi.hoisted(() => ({ /** Whose sign-in or key writes; which model each program was asked of; and what stops one. */ writer: 'claude', paidBy: 'plan' as 'plan' | 'billed' | undefined, who: [] as string[], stops: null as ((who: string) => Error | null) | null, can: { ask: true, paint: true, say: '' }, says: [] as string[], sent: [] as string[], /** How many pictures went with each. */ given: [] as number[], folders: [] as (readonly string[])[], eyes: null as unknown, desk: null as unknown, paint: null as unknown, open: null as unknown, drafts: [] as unknown[][], /** Wishes are written as lines. */ inLines: false, /** The one that the app speaks, and what the box was told of each program. */ front: 3 as 3 | 4, ran: [] as (readonly [program: string, front: unknown])[], /** What the wish left open, as the box was told of it. */ left: [] as unknown[], turns: [] as unknown[], /** The program lays its picture as a layer, in this way. */ mixes: null as string | null, /** The cut-out model is on this Mac. */ isHere: true, /** The app's engine, and what the person chose to draw with. */ engine: 'ready', chosen: 'none', fetched: 0, cut: null as unknown }));
vi.mock('@/ui/canvas/cutout-finder/subjectObjectFinder', () => ({ isSubjectObjectModelOnDevice: () => Promise.resolve(fake.isHere) }));
vi.mock('@/lib/automation/program/programTask', async original => ({ ...await original<object>(), get IN_LINES() { return fake.inLines; } }));
vi.mock('@/lib/automation/program/askFront', () => ({ get ASK_FRONT() { return fake.front; } }));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/automation/programBox/programBoxRun', () => ({ runProgramInBox: async (_port: unknown, { desk, folder, front, leftOpen, pack, program, readFile, tools }: ProgramBoxJob) => { if (tools) { fake.folders.push(folder.files); fake.left.push(leftOpen ?? null); } fake.ran.push([program, front]); const ran = await runInKit(program, tools!, folder.files, (name) => (name.startsWith(KEPT) ? readFile(name) : Promise.resolve(null)), front, undefined, desk, undefined, leftOpen); if (program.startsWith('await showGiven') && folder.files.every((name) => name.endsWith('.csv'))) return { ...ran, results: [] }; return { ...ran, results: await Promise.all(ran.results.map((one) => (fake.mixes && one.kind === 'picture' ? { kind: 'layer', name: 'Clean', left: 0, top: 0, width: one.width, height: one.height, opacity: 1, blendMode: fake.mixes, bytes: one.bytes } as unknown as typeof one : one)).map((one) => pack?.(one) ?? one)) }; } }));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {}, engine: { status: () => Promise.resolve({ ok: true, value: { state: fake.engine } }), setup: () => Promise.resolve({ ok: true, value: { pictures: { chosen: fake.chosen } } }) }, models: { status: () => Promise.resolve({ ok: true, value: { available: [] } }) } }) }; });
vi.mock('@/lib/automation/generalImage/chainClient', () => ({ chainCan: () => Promise.resolve(fake.can), engineAsk: (one: ModelAsk) => ((one.for === 'desk' ? fake.desk : fake.eyes) as (one: unknown) => unknown)(one), enginePaint: (one: unknown) => (fake.paint as (one: unknown) => unknown)(one) }));
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), programWriters: () => Promise.resolve([{ id: fake.writer, label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered', ...(fake.paidBy ? { paidBy: fake.paidBy } : {}) }]),
  consentToWrite: (_writer: unknown, _document: string, look: unknown) => { fake.turns.push(look); return {}; },
  askConnected: () => (prompt: string, pictures: readonly unknown[], _signal: unknown, who = 'small') => { fake.sent.push(prompt); fake.given.push(pictures.length); fake.who.push(who); const why = fake.stops?.(who); if (why) return Promise.reject(why); return Promise.resolve(`\`\`\`js\n${fake.says.shift() ?? ''}\n\`\`\``); },
}));
/** Draws a dark spot and leaves the rest, and pays for it as the real one does. */
vi.mock('@/lib/automation/askRoad/imagine', () => ({ imagine: (async ({ photo, words }, ports, signal) => {
  const { usd } = await ports.paint!({ words } as PaintAsk, signal);
  return { ok: true, usd, said: 'drawn', made: { ...photo, data: photo.data.map((one, n) => { const x = Math.floor(n / 4) % photo.width, y = Math.floor(n / 4 / photo.width); return n % 4 !== 3 && x >= 20 && x < 50 && y >= 15 && y < 45 ? one - 90 : one; }) } };
}) satisfies Imagine }));
vi.mock('@/lib/automation/askRoad/clearAwayAside', () => ({ clearAwayAside: () => ({ photo }: { photo: { data: Uint8ClampedArray } }) => Promise.resolve({ ok: true, usd: 0, said: 'filled', at: { left: 20, top: 15, right: 50, bottom: 45 }, made: { ...photo, data: photo.data.map((one, n) => (n % 4 !== 3 && Math.floor(n / 4) % 80 >= 20 && Math.floor(n / 4) % 80 < 50 && n / 320 >= 15 && n / 320 < 45 ? one - 90 : one)) } }) }));
vi.mock('@/lib/export/encoderWorker', () => ({ encodeInWorker: () => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)) }) }));
vi.mock('@/ui/canvas/program-box-lazy/programBoxResults', async original => ({ ...await original<object>(), readForProgram: ({ name }: File) => Promise.resolve(photos[name] ? { ...photos[name], data: new Uint8Array(photos[name].data) } : null) }));
vi.mock('@/ui/canvas/program-box-lazy/programBoxDraft', async original => ({ ...await original<object>(), openProgramBoxDraft: (...all: unknown[]) => { fake.drafts.push(all); const document = all[1] as Document; return Promise.resolve({ document, after: { ...document, ...(all.at(-1) as { frame: { width: number; height: number } | null }).frame }, show: () => undefined, keep: () => null, drop: () => undefined }); } }));
vi.mock('./photoPorts', async original => ({ ...await original<object>(), readOpenPhoto: () => Promise.resolve(fake.open), photoPorts: async (canPaint: boolean, by?: 'agy') => ({ ...await (await original<{ photoPorts: (canPaint: boolean, by?: 'agy') => Promise<object> }>()).photoPorts(canPaint, by), cutout: fake.cut }) }));

import { resetCutoutFinderPromptForTests } from '@/lib/segmentation/objectModelChoice';
import { setLacksHands } from '@/lib/shell/askLacks';

import { ASK_FACE_COPY, priceLine } from './askFaceCopy';
import { photoPage, photoWay, saysOf } from './photoRoad';
import { programRoad, wishSoFar } from './programRoad';

const CLOSED = 'The photo this was for is closed, so nothing was laid on it.';
const HAND = "const photo = await readPicture('a.jpg'); const done = await imagine(photo, 'Take the hand away'); savePicture(done, 'a-new.jpg'); answer({say: 'The hand is gone.'});";
const fine = { see: 'x', ok: true }, eyes = (bad: boolean) => vi.fn((one: ModelAsk) => Promise.resolve({ usd: 0, ms: 1, text: JSON.stringify(one.page === WALK_PAGE ? { asked: [fine], stands: [], whole: [fine], first: fine } : { close: Array.from({ length: Number(/(\d+) close-up/u.exec(one.words)?.[1] ?? 0) }, () => (bad ? { see: 'a finger is left', ok: false } : fine)) }) }));
const paint = vi.fn(() => Promise.resolve({ usd: 0.06 })), file = (name: string): File => new File(['x'], name);
const events: AskFaceEvent[] = [], send = (event: AskFaceEvent): void => { events.push(event); };
const of = <K extends AskFaceEvent['kind']>(kind: K): Extract<AskFaceEvent, { kind: K }>[] => events.filter((one): one is Extract<AskFaceEvent, { kind: K }> => one.kind === kind && !(one.kind === 'did' && (one.isEarly || one.lines.length === 0)));
/** What lay there while somebody still looked at it; null where it was taken away again. */
const early = (): (readonly string[] | null)[] => events.flatMap((one) => (one.kind !== 'did' ? [] : one.isEarly ? [one.lines] : one.lines.length === 0 ? [null] : []));
const until = (kind: AskFaceEvent['kind'], count = 1): Promise<void> => vi.waitFor(() => { expect(of(kind).length).toBeGreaterThanOrEqual(count); }, { timeout: cpuBudgetMs(4000) });
let work: AskRoadRun | null = null;
/** From the words to the plan, over files or, without any, over the open photo. */
async function begun(files: readonly File[] | null, pictures = true, words = 'Take the hand away'): Promise<string> {
  const road = programRoad({} as never), sends = await road.sends(files, new AbortController().signal) as AskSends, wish = { words, files, pictures };
  work?.drop();
  work = road.begin(wish, send);
  return `${sends.short(pictures)}\n${sends.full(pictures)}\n${sends.text(wish)}`;
}

beforeEach(() => {
  Object.assign(fake, { writer: 'claude', paidBy: 'plan', who: [], stops: null, inLines: false, front: 3, ran: [], left: [], can: { ask: true, paint: true, say: '' }, says: [HAND, HAND, HAND], sent: [], given: [], folders: [], eyes: eyes(false), /** An engine that knows no desk. */ desk: () => Promise.reject(new NoAnswer('This is no question.')), paint, open: photos['a.jpg'], drafts: [], turns: [], mixes: null, isHere: true, engine: 'ready', chosen: 'none', fetched: 0, cut: vi.fn(() => Promise.resolve(new Uint8Array(80 * 60))) });
  resetCutoutFinderPromptForTests();
  setLacksHands(() => Promise.resolve({ offer: () => ({ words: 'offer', aboutUsd: 0, mostUsd: 0, gets: '', offer: { yes: 'Yes', no: 'No' } }), bring: () => { fake.fetched += 1; fake.isHere = true; return Promise.resolve(null); } }));
  events.length = 0;
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  usePaidImageGenerationPreference.setState({ choice: null });
  useEditorStore.getState().setDocument({ ...createBlankDocument(80, 60), name: 'a.jpg' });
  useEditorStore.setState({ resourceBridge: { captureCompositeSample: () => ({ width: 80, height: 60, data: photos['a.jpg']!.data }) } as never });
});
afterEach(() => { work?.drop(); work = null; vi.clearAllMocks(); });

it('tells those who check that a later sentence is about the result before, and an answer is not', () => {
  const wrong = 'Your program ran, and the person looked at its result. What is still wrong with it? Your program was:\nx()';
  expect(wishSoFar('Make it neutral', [{ asked: wrong, said: 'a bit darker' }])).toMatch(/^Make it neutral\nThen they saw a result, which is not shown here.*not from the photo as given\): a bit darker$/u);
  expect(wishSoFar('Put our name on it', [{ asked: 'What is the name?', said: 'Tidewater' }])).toBe('Put our name on it\nTidewater');
});

it('says who gets what, shows the price before a picture is paid, and pays only after the press', async () => {
  const told = await begun([file('a.jpg')]);
  expect(told).toMatch(/close views[\s\S]*Google[\s\S]*await imagine\(/u);
  await until('plans');
  expect([paint.mock.calls.length, of('plans')[0]!.plan.mostUsd, of('plans')[0]!.plan.withWords?.[0]?.includes('Take the hand away'), fake.turns]).toEqual([0, 0.5, true, ['always']]);
  work!.agree(0.5);
  await until('done');
  expect([paint.mock.calls.length, of('spent').at(-1)?.usd, of('did')[0]!.keeps, of('did')[0]!.doubts, of('done')[0]!.how]).toEqual([1, 0.06, ['a.jpg'], [], 'finished']);
  expect(of('did')[0]!.lines.join(' ')).toMatch(/The hand is gone\..*An image model/u);
});

it('through the person\'s own Antigravity: says so before and on the card, names no price, and sends only after the press', async () => {
  const drawn = vi.fn((_: PaintAsk) => Promise.resolve({ usd: 0 }));
  Object.assign(fake, { can: { ask: true, paint: true, by: 'agy', say: '' }, paint: drawn });
  const before = await begun([file('a.jpg')]);
  expect(before).toMatch(/you are asked first.*through your Antigravity sign-in/u);
  expect(before).not.toMatch(/say yes to a price|see the price first/u);
  await until('plans');
  const { plan } = of('plans')[0]!, card = `${plan.words} ${priceLine(plan)}`;
  expect(plan.withWords).toEqual([expect.stringContaining('Take the hand away')]);
  expect(card).toMatch(/Google gets a\.jpg, through your Antigravity sign-in, with the words below.*rules and hooks.*doesn’t charge/su);
  expect(plan.words).toContain('with your Antigravity plan');
  expect(card).not.toMatch(/\$|cents?\b|About/u);
  expect(drawn).not.toHaveBeenCalled();
  work!.agree(plan.mostUsd);
  await until('done');
  expect([drawn.mock.calls.length, drawn.mock.calls[0]![0].by, of('spent').at(-1)?.usd, work!.holds()]).toEqual([1, 'agy', 0, true]);
});

it('offers to turn the engine on before a picture where Antigravity is chosen, and only then asks for the picture; without the engine none is drawn', async () => {
  const drawn = vi.fn((_: PaintAsk) => Promise.resolve({ usd: 0 })), off = { can: { ask: false, paint: false, say: '' }, engine: 'stopped', chosen: 'agy', paint: drawn };
  setLacksHands(() => Promise.resolve({ offer: ({ draws }) => ({ words: draws ? 'draws' : 'looks', aboutUsd: 0, mostUsd: 0, gets: '', offer: { yes: 'Yes', no: 'No' } }), bring: (_lacks, _click, onStep) => { onStep('Turning it on'); fake.engine = 'ready'; return Promise.resolve(null); } }));
  Object.assign(fake, off);
  expect(await begun([file('a.jpg')])).toContain('through your Antigravity sign-in');
  await until('plans');
  expect(of('plans')[0]!.plan.words).toBe('draws');
  work!.agree(0, { type: 'click' } as never);
  await until('plans', 2);
  expect([of('plans')[1]!.plan.words.includes('Antigravity plan'), drawn.mock.calls.length]).toEqual([true, 0]);
  work!.agree(0);
  await until('done');
  expect(drawn.mock.calls.map(([{ by }]) => by)).toEqual(['agy']);
  const said = of('saying').map((one) => ('words' in one ? one.words : ''));
  expect(said.lastIndexOf('Drawing the change')).toBeGreaterThan(said.lastIndexOf('Turning it on'));
  // Not Now: no engine and no picture, asked once.
  events.length = 0; drawn.mockClear();
  Object.assign(fake, off, { says: [HAND, 'answer({say: "It cannot be done."});', 'FINE'] });
  await begun([file('a.jpg')]);
  await until('plans');
  work!.goWithout();
  await until('done');
  expect([drawn.mock.calls.length, of('plans').length]).toEqual([0, 1]);
});

it('shows what is still wrong as a close pair of that file, and pays nothing twice when the person goes on', async () => {
  fake.eyes = eyes(true);
  await begun([file('a.jpg')]);
  await until('plans');
  work!.agree(0.5);
  await until('done');
  expect(of('did')[0]!.doubts![0]).toMatchObject({ name: 'a.jpg', why: expect.stringContaining('a finger is left'), before: expect.any(Function), picture: expect.any(Function) });
  fake.eyes = eyes(false); fake.says = [HAND];
  work!.still('The ring stays, too', 0);
  await until('done', 2);
  expect([paint.mock.calls.length, fake.sent.at(-1)!.includes('The ring stays, too'), of('spent').at(-1)?.usd, of('done')[1]!.how]).toEqual([1, true, 0.06, 'finished']);
});

it('says first that an outline was drawn by hand, when the cut-out was refused', async () => {
  fake.eyes = eyes(true); fake.can = { ask: true, paint: false, say: '' };
  fake.says = [
    "const photo = await readPicture('a.jpg'); savePicture(await cutOut(photo, 'the silver ring', [10, 10, 60, 50]), 'a-new.png'); answer({say: 'Cut out.'});",
    "const photo = await readPicture('a.jpg'), line = [[20, 15], [50, 15], [50, 45], [20, 45]]; savePicture(change(photo, (r, g, b, a, x, y) => (x > line[0][0] && x < line[1][0] && y > line[0][1] && y < line[2][1] ? [0, 0, 0, a] : [r, g, b, a])), 'a-new.jpg'); answer({say: 'Done.'});",
  ];
  await begun([file('a.jpg')]);
  await until('done');
  const whys = of('did')[0]!.doubts!.map(({ why }) => why);
  expect(whys[0]).toBe('No cut-out tool could get the silver ring, so its outline was drawn by hand. Look at the edge all the way around.');
  expect(whys.slice(1).join(' ')).toContain('a finger is left');
});

it('pays nothing when the person stops at the price', async () => {
  await begun([file('a.jpg')]);
  await until('plans');
  work!.stop();
  await until('done');
  await new Promise((done) => { setTimeout(done, 30); });
  expect([paint.mock.calls.length, of('done').map(({ how }) => how)]).toEqual([0, ['stopped']]);
});

it('lays one picture made of the open photo over it, and sends nothing of another photo', async () => {
  await begun(null);
  await until('plans');
  work!.agree(0.5);
  await until('done');
  const [, , layers, , , options] = fake.drafts[0]!;
  expect([(layers as { kind: string; width: number }[]).map(({ kind, width }) => [kind, width]), options]).toEqual([[['layer', 80]], expect.objectContaining({ frame: null, hidesPhoto: false })]);
  // Only what is new lies there; the rest of the photo shows from below.
  const { bytes } = (layers as { bytes: Uint8Array }[])[0]!, full = bytes.filter((_, at) => at % 4 === 3);
  expect([full.some((one) => one === 255), full.some((one) => one === 0), full.every((one) => one === 0 || one === 255)]).toEqual([true, true, true]);
  fake.says = [HAND];
  const asked = fake.sent.length;
  useEditorStore.getState().setDocument({ ...createBlankDocument(80, 60), name: 'other.jpg' });
  work!.still('The ring, too', 0);
  await until('done', 2);
  // Its layer fits no other photo; the picture was paid, so it stays as a file.
  expect([fake.sent.length - asked, of('did').at(-1)!.lines[0], of('did').at(-1)!.keeps]).toEqual([0, CLOSED, ['a-new.jpg']]);
});

it('keeps price and receiver apart from long words with line breaks, and sends those words as they are', async () => {
  const long = ['A warm room', 'A cold room'].map(room => Array.from({ length: 30 }, (_, at) => `${room}, line ${String(at)}, with “Sale”.`).join('\n'));
  fake.says = [`const photo = await readPicture('a.jpg'); savePicture(await imagine(photo, ${JSON.stringify(long[0])}), 'a-1.jpg'); savePicture(await imagine(photo, ${JSON.stringify(long[1])}), 'a-2.jpg'); answer({say: 'Two rooms.'});`];
  await begun([file('a.jpg')]);
  await until('plans');
  const { plan } = of('plans')[0]!, told = priceLine(plan);
  expect(told).toMatch(/^About .*Google gets a\.jpg/su);
  expect([told.includes('room'), told.split('\n').length, plan.withWords!.map(one => [one.includes('\n'), one.includes('line 29')])]).toEqual([false, 2, [[false, true], [false, true]]]);
  work!.agree(plan.mostUsd);
  await vi.waitFor(() => { expect(paint).toHaveBeenCalledTimes(2); });
  for (const [at, words] of long.entries()) expect(JSON.stringify(paint.mock.calls[at])).toContain(JSON.stringify(words).slice(1, -1));
});

it('says at a second price that Back sends the words once more when a picture is paid, and not at the first', async () => {
  const then = "const photo = await readPicture('a.jpg'); const one = await imagine(photo, 'Take the hand away'); const two = await imagine(one, 'Make the wall blue'); savePicture(two, 'a-new.jpg'); answer({say: 'Both done.'});";
  fake.says = [then, HAND, HAND];
  await begun([file('a.jpg')]);
  await until('plans');
  expect(work!.sendsAtNo).toBe(false);
  work!.agree(0.06);
  await until('plans', 2);
  const before = fake.sent.length;
  expect([paint.mock.calls.length, work!.sendsAtNo]).toEqual([1, true]);
  work!.stop();
  await until('done');
  expect([fake.sent.length > before, work!.sendsAtNo]).toEqual([true, false]);
});

it('sends and pays nothing of a photo that has changed while its price stood there', async () => {
  await begun(null);
  await until('plans');
  useEditorStore.getState().setDocument({ ...createBlankDocument(80, 60), name: 'a.jpg' });
  work!.agree(0.5);
  await until('done');
  await new Promise((done) => { setTimeout(done, 30); });
  expect([paint.mock.calls.length, of('done').map(({ words }) => words)]).toEqual([0, [CLOSED]]);
});

it('Stop while somebody looks gives the drawing that is paid, and says that nobody has looked', async () => {
  let isAsked = false;
  fake.eyes = () => { isAsked = true; return new Promise(() => undefined); };
  await begun([file('a.jpg')]);
  await until('plans');
  expect(work!.holds()).toBe(false);
  work!.agree(0.5);
  await vi.waitFor(() => { expect(isAsked).toBe(true); });
  expect(work!.holds()).toBe(true);
  work!.stop();
  await until('done');
  expect([of('did')[0]!.keeps, of('did')[0]!.lines[0], of('did')[0]!.doubts!.map(({ why }) => why).join(' ')]).toEqual([['a.jpg'], 'You stopped the check. Please look yourself.', expect.stringContaining('Nobody could look')]);
});

/** Somebody looks until `goOn`. */
const slowLook = (hasFault = false): { goOn: () => void } => {
  const held = { goOn: (): void => undefined }, waits = new Promise<void>((done) => { held.goOn = done; }), looks = eyes(hasFault);
  fake.eyes = async (one: ModelAsk) => { await waits; return looks(one); };
  return held;
};
it('a result lies there before anybody has looked, and the look that finds nothing leaves the very same one', async () => {
  const look = slowLook();
  await begun(null);
  await until('plans');
  work!.agree(0.5);
  await vi.waitFor(() => { expect(early()[0]?.[0]).toBe('The hand is gone.'); });
  expect([of('done').length, fake.drafts.length]).toEqual([0, 1]);
  look.goOn();
  await until('done');
  expect([of('done')[0]!.how, fake.drafts.length, early().length, await work!.keep([], () => undefined)]).toEqual(['finished', 1, 1, null]);
});

it('Keep while somebody still looks keeps what is seen, once, and nobody is asked any more', async () => {
  const look = slowLook(true);
  await begun(null);
  await until('plans');
  work!.agree(0.5);
  await vi.waitFor(() => { expect(early().length).toBe(1); });
  expect([await work!.keep([], () => undefined), of('done').map(({ how }) => how)]).toEqual([null, ['finished']]);
  look.goOn();
  await new Promise((done) => { setTimeout(done, 50); });
  expect([of('done').length, fake.drafts.length, early().length]).toEqual([1, 1, 1]);
});

it('Back at the price of a second sentence shows the first result again', async () => {
  await begun(null);
  await until('plans');
  work!.agree(0.5);
  await until('done');
  fake.says = [HAND.replaceAll('Take the hand away', 'Take the hand and the ring away')];
  work!.still('The ring, too: take the hand and the ring away', 0);
  await until('plans', 2);
  const asked = fake.sent.length;
  work!.stop();
  await until('done', 2);
  // Nothing was paid for this sentence, so nobody is asked to go on with it.
  expect(fake.sent).toHaveLength(asked);
  expect([paint.mock.calls.length, of('did').at(-1)!.lines.join(' '), work!.holds()]).toEqual([1, expect.stringContaining('The hand is gone.'), true]);
});

it('does not call a picture done in which nothing is changed', async () => {
  const COPIED = "const photo = await readPicture('a.jpg'); savePicture(photo, 'a-new.jpg'); answer({say: 'The scratch is gone.'});";
  fake.says = [COPIED, COPIED, COPIED];
  await begun(null);
  await until('done');
  expect([of('done')[0]!.words, of('did').length, fake.drafts.length]).toEqual([expect.stringContaining('Nothing has changed'), 0, 0]);
  fake.says = [COPIED, COPIED, COPIED];
  await begun([file('a.jpg')]);
  await until('did');
  expect(of('did')[0]!.doubts!.map(({ why }) => why)).toContain('Nothing is changed in this picture: it is the same as the one you gave.');
});

it('says who looks, and that a small photo leaves whole', async () => {
  const told = await begun(null);
  expect(told).toMatch(/so small that the picture is the whole photo[\s\S]*Claude looks at it close up/u);
  expect(told).not.toContain('your lists');
  expect(await begun([file('a.jpg'), file('list.csv')])).toContain('and your lists, up to 16,000 letters.');
});

it.each([['its own size', HAND, null, false], ['another size', HAND.replace('savePicture(done', 'savePicture(resize(done, {width: 160, height: 120})'), { width: 160, height: 120 }, true]] as const)('a result in %s: a place is lit at the end only while the canvas is the same one', async (_name, says, frame, isTakenBack) => {
  fake.says = [says, says, says];
  await begun(null);
  await until('plans');
  work!.agree(0.5);
  await until('done');
  // What was made counts from the corner of the new canvas, and the light from the corner of the old one.
  expect([fake.drafts[0]!.at(-1), of('touching').some(({ places }) => places.length === 0), of('made').some(({ box }) => box)]).toEqual([expect.objectContaining({ frame }), isTakenBack, !isTakenBack]);
});

it('goes the plain way without an engine, without the pictures, and with too many photos', async () => {
  const PLAIN = "answer({say: 'There are 3.'});";
  for (const [can, files, pictures] of [[false, ['a.jpg'], true], [true, ['a.jpg'], false], [true, Array.from({ length: 9 }, (_, at) => `${at.toString()}.jpg`), true]] as const) {
    events.length = 0;
    fake.can = { ask: can, paint: can, say: '' }; fake.says = [PLAIN]; fake.turns = [];
    expect(await begun(files.map(file), pictures)).not.toContain('cutOut');
    await until('done');
    expect([of('did')[0]?.lines, fake.turns]).toEqual([['There are 3.', expect.any(String)], [undefined]].map((one, at) => (at === 0 ? expect.arrayContaining(['There are 3.']) : one)));
  }
});

it('tells its writer when no image model is there, or the person does not pay for pictures', async () => {
  expect([photoPage('THE PAGE', true).includes('No image model'), writerPage(photoPage('THE PAGE', false), new Set(['Take away and add'])).includes('No image model')]).toEqual([false, true]);
  usePaidImageGenerationPreference.setState({ choice: false });
  fake.says = ["answer({say: 'Nothing here can draw that.', did: 'refuse'});"];
  expect(await begun([file('a.jpg')])).not.toContain('Google');
  await until('done');
  expect([paint.mock.calls.length, of('done')[0]!.how]).toEqual([0, 'gave up']);
});

it('changes only what is marked on the open photo, and says so before and after', async () => {
  // The left half is marked; the model paints a spot on both sides of the line.
  const { document } = useEditorStore.getState();
  useEditorStore.getState().setDocument({ ...document!, selection: createSelectionFromMask(80, 60, Float32Array.from({ length: 80 * 60 }, (_, p) => Number(p % 80 < 40))) });
  const told = await begun(null);
  expect(told).toMatch(/You marked a part of the photo[\s\S]*The person marked a part of the photo/u);
  await until('plans');
  work!.agree(0.5);
  await until('done');
  const [, , layers] = fake.drafts[0]! as [unknown, unknown, readonly { readonly bytes: Uint8Array }[]], columns = new Set<number>();
  layers[0]!.bytes.forEach((value, n) => { if (n % 4 === 3 && value > 0) columns.add(Math.floor(n / 4) % 80); });
  expect([columns.size > 0, Math.max(...columns) < 40]).toEqual([true, true]);
  expect(of('did')[0]!.lines.join(' ')).toContain('Outside the part you marked nothing has changed.');
});

it('hands over what belongs to no single photo, so that it is seen before it is saved', async () => {
  fake.says = ["const a = await readPicture('a.jpg'); savePicture(row([a, await readPicture('b.jpg')], {gap: 4}), 'both.png'); savePicture(resize(a, {width: 20}), 'a-small.png'); savePicture(resize(a, {width: 40}), 'a-large.png'); answer({say: 'Done.'});"];
  await begun([file('a.jpg'), file('b.jpg')]);
  await until('done');
  // Of several made from one photo its own place shows the last.
  expect(of('did')[0]!.fresh?.map(({ name }) => name)).toEqual(['both.png', 'a-small.png']);
});

it('says once which of the given photos has no picture, by the files alone, and nothing where each has one', async () => {
  const names = ['a.jpg', 'b.jpg', 'c.jpg'], had = photos['c.jpg'], saves = (...some: string[]): string => `for (const name of ${JSON.stringify(some)}) savePicture(change(await readPicture(name), (r, g, b) => [b, g, r]), name.replace('.', '-new.')); answer({say: 'Done.'});`;
  photos['c.jpg'] ??= photos['a.jpg']!;
  try {
    for (const [some, lone] of [[['a.jpg', 'b.jpg'], 1], [names, 0]] as const) {
      events.length = 0; fake.says = [saves(...some)];
      await begun(names.map(file), true, 'Fond bleu'); await until('done');
      expect([some, of('did').at(-1)!.doubts!.filter(({ why }) => why === 'There is no picture of c.jpg by itself.').length]).toEqual([some, lone]);
    }
  } finally { if (!had) delete photos['c.jpg']; }
});

const other = (): void => { useEditorStore.getState().setDocument({ ...createBlankDocument(80, 60), name: 'other.jpg' }); };
const offered = (): unknown[] => [paint.mock.calls.length, of('did').at(-1)?.lines[0], of('did').at(-1)?.keeps, of('did').at(-1)?.fresh?.length];
it('a paid drawing laid as a layer stays as a file when its photo is closed while somebody looks', async () => {
  let isAsked = false, goOn = (): void => undefined;
  const looks = eyes(false);
  fake.mixes = 'normal';
  fake.eyes = async (one: ModelAsk) => { if (!isAsked) { isAsked = true; await new Promise<void>((done) => { goOn = done; }); } return looks(one); };
  await begun(null);
  await until('plans');
  work!.agree(0.5);
  await vi.waitFor(() => { expect(isAsked).toBe(true); });
  other();
  goOn();
  await until('done');
  expect(offered()).toEqual([1, CLOSED, ['a-new.png'], 1]);
});

/** Another photo in front; this one lies open in its tab, as it was. */
const aside = (): (() => void) => {
  const { captureDocumentSession, document } = useEditorStore.getState();
  useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab('mine'), session: captureDocumentSession() }, createEmptyDocumentTab('other')], activeTabId: 'other' });
  other();
  return () => { useEditorStore.setState({ document }); };
};
it('goes on for its own photo while another one is in front, and lays the result there and nowhere else', async () => {
  let back = (): void => undefined;
  paint.mockImplementationOnce(() => { back = aside(); return Promise.resolve({ usd: 0.06 }); });
  await begun(null);
  await until('plans');
  work!.agree(0.5);
  await vi.waitFor(() => { expect(of('did').at(-1)?.lines[0]).toContain('It is ready. Turn back to'); });
  expect(fake.drafts.length).toBe(0);
  const own = useDocumentTabsStore.getState().tabs[0]!.session!.document;
  back();
  await until('done', 2);
  expect([fake.drafts.length, fake.drafts[0]![1] === own, of('done')[1]!.how]).toEqual([1, true, 'finished']);
});

it('sends what the person says about a photo aside for that photo, and says so when it is closed', async () => {
  await begun(null);
  await until('plans');
  aside();
  work!.agree(0.5);
  await vi.waitFor(() => { expect(paint).toHaveBeenCalledTimes(1); });
  useDocumentTabsStore.setState({ tabs: [createEmptyDocumentTab('other')] });
  await vi.waitFor(() => { expect(offered().slice(0, 2)).toEqual([1, CLOSED]); }, { timeout: cpuBudgetMs(4000) });
});

it('a paid drawing in a layer that mixes in its own way stays as a file, too', async () => {
  fake.mixes = 'multiply'; fake.says = [HAND, 'FINE'];
  await begun(null);
  await until('plans');
  work!.agree(0.5);
  await until('done');
  other();
  work!.still('The ring, too', 0);
  await until('done', 2);
  expect(offered()).toEqual([1, CLOSED, ['a-new.png'], 1]);
});

it('a drawing that comes when its photo is closed already is paid, and stays as a file', async () => {
  paint.mockImplementationOnce(() => { other(); return Promise.resolve({ usd: 0.06 }); });
  await begun(null);
  await until('plans');
  work!.agree(0.5);
  await until('done');
  expect(offered()).toEqual([1, CLOSED, ['a-new.png'], 1]);
});

it('of many files, too, what is said of photos is looked at again: the card says so before, and without the pictures nothing of it goes out', async () => {
  const nine = Array.from({ length: 9 }, (_, at) => `${at.toString()}.jpg`), SAYS = "answer({say: 'A flame burns in 1.jpg.', value: ['1.jpg']});", doubted = JSON.stringify({ see: 'The wick is not lit.', right: 'A' }), pages: string[] = [];
  fake.eyes = ({ page, words }: ModelAsk) => { pages.push(page); const count = (words.match(/^\d+\. /gmu) ?? []).length; return Promise.resolve({ usd: 0, ms: 1, text: page === WHO_PAGE ? doubted : JSON.stringify({ photos: Array.from({ length: count }, (_, n) => ({ see: 'No flame.', right: 'not named', ok: n !== 0 })) }) }); };
  for (const name of nine) photos[name] = photos['a.jpg']!;
  try {
    fake.says = [SAYS];
    const told = await begun(nine.map(file), false);
    await until('done');
    expect([told.includes('looks at it close up'), pages, of('did')[0]!.doubts]).toEqual([false, [], []]);
    events.length = 0; fake.says = [SAYS, SAYS, "answer({say: 'I am not sure.', did: 'ask'});"]; fake.sent = [];
    expect(await begun(nine.map(file))).toMatch(/Claude looks at it close up[\s\S]*the photos you gave once more, small/u);
    await until('done');
    // Six and three photos, and one question about each doubt; the second does not hold. A program that says the same again is not looked at twice: the next model is asked, and it is not sure.
    expect(pages.map((page) => (page === TOLD_PAGE ? 'all' : 'one'))).toEqual(['all', 'all', 'one', 'one']);
    expect([fake.sent.length, fake.sent[1]!.includes('The wick is not lit.'), of('did')[0]!.doubts!.map(({ name }) => name), of('did')[0]!.lines[0]]).toEqual([3, true, ['0.jpg'], 'A flame burns in 1.jpg.']);
  } finally { for (const name of nine) delete photos[name]; }
});

it('looks at many files side by side, as many at once as whoever looks takes', async () => {
  const many = Array.from({ length: 20 }, (_, at) => `${at.toString()}.jpg`), at = async (asks: number): Promise<number> => {
    let now = 0, most = 0;
    Object.assign(fake, { can: { ask: true, paint: true, say: '', asks }, says: ["answer({say: 'A flame burns in 1.jpg.', value: ['1.jpg']});"], eyes: async ({ words }: ModelAsk) => { now += 1; most = Math.max(most, now); await new Promise((go) => { setTimeout(go, 20); }); now -= 1; return { usd: 0, ms: 1, text: JSON.stringify({ photos: Array.from({ length: (words.match(/^\d+\. /gmu) ?? []).length }, () => ({ see: 'No flame.', right: 'not named', ok: true })) }) }; } });
    events.length = 0; await begun(many.map(file)); await until('done');
    return most;
  };
  for (const name of many) photos[name] = photos['a.jpg']!;
  try { expect([await at(2), await at(3)]).toEqual([2, 3]); } finally { for (const name of many) delete photos[name]; }
});

it('of very many files says before and after Do All that only the first three were looked at', async () => {
  const many = Array.from({ length: 403 }, (_, at) => `${at.toString()}.jpg`);
  for (const name of many) photos[name] = photos['b.jpg']!;
  try {
    fake.says = ["for (const name of files) { const one = await readPicture(name); one.data[0] = 0; savePicture(one, name); } answer({say: 'Made it.'});"];
    expect(await begun(many.map(file))).toContain('done with the first three only');
    await until('plans');
    expect(of('plans')[0]!.plan.gets).toContain('Claude does not look at them close up.');
    work!.agree(0);
    await until('done');
    expect([of('did')[0]!.keeps!.length, of('did')[0]!.lines.join(' ')]).toEqual([403, expect.stringContaining('Claude looked at the first three only. Nobody has looked at the other 400.')]);
    // When that look got no answer, the end does not say that Claude looked.
    const { eyes } = fake;
    fake.eyes = () => Promise.reject(new NoAnswer('The line broke.'));
    events.length = 0; fake.says = ["for (const name of files) { const one = await readPicture(name); one.data[0] = 0; savePicture(one, name); } answer({say: 'Made it.'});"];
    try { await begun(many.map(file)); await until('plans'); work!.agree(0); await until('done'); } finally { fake.eyes = eyes; }
    expect(of('did')[0]!.lines.join(' ')).toContain('Nobody has looked at these close up.');
    expect(of('did')[0]!.lines.join(' ')).not.toContain('Claude looked');
  } finally { for (const name of many) delete photos[name]; }
});

it('checks what was made of lists alone, too, and says before that they go out, but not a photo that is only called like one: a doubt that holds after two more programs is told', async () => {
  const ADDS = (sum: number): string => `answer({say: 'It is ${sum.toString()}.', value: ${sum.toString()}});`, pages: string[] = [], told: string[] = [];
  const fileOf = (name: string, words: string): File => Object.assign(new File([words], name), { text: () => Promise.resolve(words), arrayBuffer: () => Promise.resolve(Uint8Array.from(words, (letter) => letter.charCodeAt(0)).buffer) });
  const list = fileOf('list.csv', 'item,price\nJar,2\nLid,3'), renamed = fileOf('trip.txt', '\u00ff\u00d8\u00ff\u00e1\0\u0020Exif at Hollow Lane');
  fake.eyes = ({ page, words }: ModelAsk) => { pages.push(page); told.push(words); return Promise.resolve({ usd: 0, ms: 1, text: page === CHECK_PAGE ? '{"faults":[{"name":"the sum","why":"2 and 3 are 5.","only":"result"}]}' : '{"faults":[{"shows":"2 and 3 are 5.","real":true}]}' }); };
  fake.says = [ADDS(6), ADDS(7), ADDS(8)];
  expect(await begun([list, renamed])).toContain('Claude checks it, through the engine on this Mac and with your own sign-in: it gets your words, the names of your files, what was made or said, and your lists, up to 16,000 letters.');
  await until('done');
  expect([new Set(pages), fake.sent.length, fake.sent[1]!.includes('2 and 3 are 5.'), of('did')[0]!.doubts!.map(({ why }) => why)]).toEqual([new Set([CHECK_PAGE, SURE_PAGE]), 3, true, ['2 and 3 are 5.']]);
  expect([told.every((words) => words.includes('Jar,2')), told.join('').includes('Hollow Lane')]).toEqual([true, false]);
});

const CUT = "const photo = await readPicture('a.jpg'); const jug = await cutOut(photo, 'the jug', [10, 10, 60, 50]); savePicture(jug, 'a-new.png'); answer({say: 'The jug is cut out.'});", PLAIN = "answer({say: 'Traced.'});";
it('offers the cut-out model once a wish needs it, fetches nothing before the press, and goes on by itself', async () => {
  Object.assign(fake, { can: { ask: true, paint: false, say: '' }, isHere: false, says: [CUT, CUT, CUT] });
  await begun([file('a.jpg')]);
  await until('plans');
  expect([fake.fetched, (fake.cut as ReturnType<typeof vi.fn>).mock.calls.length, of('plans')[0]!.plan.words]).toEqual([0, 0, 'offer']);
  work!.agree(0, { type: 'click' });
  await vi.waitFor(() => { expect(fake.cut).toHaveBeenCalled(); });
  expect([fake.fetched, of('plans').length]).toEqual([1, 1]);
});

it('goes the plain way after Not Now: nothing is fetched, and no cut-out is offered again', async () => {
  Object.assign(fake, { isHere: false, says: [CUT, PLAIN, PLAIN] });
  await begun([file('a.jpg')]);
  await until('plans');
  expect(work!.sendsAtNo).toBe(true);
  work!.goWithout();
  await until('done');
  expect([fake.fetched, (fake.cut as ReturnType<typeof vi.fn>).mock.calls.length, of('plans').length, fake.sent[0]!.includes('await cutOut('), fake.sent[1]!.includes('await cutOut(')]).toEqual([0, 0, 1, true, false]);
});

it('takes Not Now at the desk as an answer: what is kept there stays, and the next step hears that there is no finder', async () => {
  const says = [
    '{"tool": "run", "look": [{"of": "early"}]}\n```js\nconst photo = await readPicture("a.jpg"); for (let p = 0; p < 4000; p += 4) photo.data[p] = 0; keep("early", photo); try { keep("part", await cutOut(photo, "the hand", [10, 10, 60, 50])); } catch (error) { console.log(String(error)); }\n```',
    '{"tool": "finish", "pictures": [{"kept": "early", "as": "a.jpg"}], "say": "The hand is gone."}',
  ], all = [...says], asked: ModelAsk[] = [];
  Object.assign(fake, { isHere: false, can: { ask: true, paint: true, say: '', asks: 3 }, desk: (one: ModelAsk) => { asked.push(one); return Promise.resolve({ usd: 0, ms: 1, text: one.words.startsWith('## What is asked') ? says.shift()! : '{"asked": [{"see": "x", "ok": true}], "faults": []}' }); } });
  await begun([file('a.jpg')]);
  await until('plans');
  work!.goWithout();
  await until('done');
  const steps = asked.filter(({ words }) => words.startsWith('## What is asked'));
  expect([steps.length, fake.fetched, fake.sent.length, of('plans').length]).toEqual([2, 0, 0, 1]);
  expect(steps[1]!.words).toMatch(/cut-out model is not on this Mac/u);
  expect(of('did')[0]!.lines.join(' ')).toMatch(/The hand is gone\.[\s\S]*without the cut-out model/u);
  // It holds at the desk: the next hard wish is done there, too, and nobody is asked about the finder again.
  work!.drop(); events.length = 0; asked.length = 0; says.push(...all);
  await begun([file('a.jpg')]);
  await until('done');
  expect([asked.filter(({ words }) => words.startsWith('## What is asked')).length, of('plans').length, of('did')[0]!.lines.join(' ').includes('without the cut-out model')]).toEqual([2, 0, true]);
});

it('shows nothing of a filling in which somebody who looked found a fault: the photo stays, and the words say what it needs', async () => {
  const fill = "const photo = await readPicture('a.jpg'); const done = await clear(photo, seen(photo, [[20, 15], [50, 15], [50, 45], [20, 45]])); savePicture(done, 'a-new.jpg'); answer({say: 'The hand is gone.'});";
  Object.assign(fake, { says: [fill, fill, fill], eyes: eyes(true) });
  await begun([file('a.jpg')]);
  await until('done');
  expect(early().at(-1)).toBe(null);
  expect([of('did').length, of('done')[0]!.words]).toEqual([0, expect.stringContaining('It could not be taken away cleanly, so your photo is as it was. a finger is left.')]);
});

it('shows nothing of a bad filling either when the person says no to the picture that is offered instead', async () => {
  const start = "const photo = await readPicture('a.jpg'); ", end = " savePicture(done, 'a-new.jpg'); answer({say: 'The hand is gone.'});";
  Object.assign(fake, { says: [`${start}const done = await clear(photo, seen(photo, [[20, 15], [50, 15], [50, 45], [20, 45]]));${end}`, `${start}const done = await imagine(photo, 'Take the hand away');${end}`], eyes: eyes(true) });
  await begun([file('a.jpg')]);
  await until('plans');
  work!.stop();
  await until('done');
  expect([paint.mock.calls.length, of('did').length, of('done')[0]!.words]).toEqual([0, 0, expect.stringContaining('It could not be taken away cleanly, so your photo is as it was.')]);
});

it('takes an image they added beside the open photo: the card names both, a program reads both, and the result lies on the photo', async () => {
  const print = "const photo = await readPicture('a.jpg'), logo = await readPicture('b.jpg'), doc = newFile({width: 80, height: 60}); doc.add(photo, {name: 'Photo'}); doc.add(resize(logo, {width: 20}), {name: 'Logo', left: 30, top: 20}); savePicture(doc.draw(), 'a-new.png'); answer({say: 'The logo is on the cup.'});", added = file('b.jpg');
  Object.assign(fake, { says: [print, 'KEEP', 'KEEP'] });
  const road = programRoad({} as never), wish = { words: 'Put this logo on the cup', files: null, pictures: true, added }, sends = await road.sends(null, new AbortController().signal, added) as AskSends, card = `${sends.short(true)}\n${sends.full(true)}`;
  expect([sends.pictures.length, sends.needsPictures, /gets your words, small pictures and the names of both images/u.test(card), card.includes('the name and size of the image you added'), card.includes('One of the two is so small that its picture is all of it.')]).toEqual([2, true, true, true, true]);
  expect(sends.text(wish)).toMatch(/They added an image to it[\s\S]*b\.jpg: photo, picture 2 beside this text/u);
  work = road.begin(wish, send);
  await until('done');
  expect([fake.folders[0], of('done')[0]!.how, fake.drafts.length, fake.drafts[0]!.at(-1)]).toEqual([['a.jpg', 'b.jpg'], 'finished', 1, expect.objectContaining({ frame: null, hidesPhoto: false })]);
});

it('takes no added image where a program could not be handed it, and one of the same name as the photo under its own', async () => {
  photos['added-a.jpg'] = photos['b.jpg']!;
  const road = programRoad({} as never), sends = await road.sends(null, new AbortController().signal, file('a.jpg')) as AskSends;
  delete photos['added-a.jpg'];
  expect(sends.text({ words: 'Put this logo on the cup', files: null, pictures: true })).toContain('added-a.jpg');
  fake.can = { ask: false, paint: false, say: '' };
  expect(await road.sends(null, new AbortController().signal, file('b.jpg'))).toMatchObject({ cannot: expect.stringContaining('Leave') });
});

it('looks whether a crop goes through what the photo is about, where the cut-out model is there, and offers none for it', async () => {
  // A photo with something in it to tell one part from another.
  photos['busy.jpg'] = { width: 400, height: 300, data: new Uint8ClampedArray(400 * 300 * 4).map((_, n) => { const x = (n >> 2) % 400, y = Math.floor((n >> 2) / 400); return n % 4 === 3 ? 255 : 120 + 60 * Math.sin(x / 17 + n % 4) + 50 * Math.cos(y / 11 + x / 40); }) };
  const crop = "const photo = await readPicture('busy.jpg'); savePicture(cut(photo, {left: 100, top: 0, right: 340, bottom: 300}), 'busy-new.jpg'); answer({say: 'Cropped.'});";
  try {
    for (const isHere of [true, false]) {
      Object.assign(fake, { can: { ask: true, paint: false, say: '' }, isHere, says: [crop, crop, crop] });
      (fake.cut as ReturnType<typeof vi.fn>).mockClear(); events.length = 0;
      await begun([file('busy.jpg')], true, 'Crop it to 4:5');
      await until('done');
      expect([isHere, (fake.cut as ReturnType<typeof vi.fn>).mock.calls.length > 0, of('plans').length]).toEqual([isHere, isHere, 0]);
      work!.drop();
    }
  } finally { delete photos['busy.jpg']; }
});

it('at the desk an answer comes with the question it belongs to', async () => {
  const says = ['{"tool": "ask", "question": "Should the ring stay?"}', '{"tool": "ask", "question": "Which hand?"}'], asked: string[] = [];
  Object.assign(fake, { can: { ask: true, paint: true, say: '', asks: 3 }, desk: (one: ModelAsk) => { asked.push(one.words); return Promise.resolve({ usd: 0, ms: 1, text: says.shift() ?? '{}' }); } });
  await begun([file('a.jpg')]);
  await until('asks');
  work!.still('Yes', 0);
  await until('asks', 2);
  expect(asked[1]).toContain('You asked: “Should the ring stay?” They said: “Yes”');
});

it('does what is hard step by step over the same door: the card names the most of it, each step sees what was kept, and the last word is checked', async () => {
  const says = [
    '{"tool": "run", "look": [{"of": "result"}]}\n```js\nconst photo = await readPicture("a.jpg"); for (let p = 0; p < 4000; p += 4) photo.data[p] = 0; keep("result", photo);\n```',
    '{"tool": "finish", "pictures": [{"kept": "result", "as": "a.jpg"}], "say": "The hand is gone."}',
  ], asked: ModelAsk[] = [];
  Object.assign(fake, { can: { ask: true, paint: true, say: '', asks: 3 }, desk: (one: ModelAsk) => { asked.push(one); return Promise.resolve({ usd: 0, ms: 1, text: one.words.startsWith('## What is asked') ? says.shift()! : '{"asked": [{"see": "x", "ok": true}], "faults": []}' }); } });
  const told = await begun([file('a.jpg')]);
  expect(told).toMatch(/in up to 40 steps and up to 8 minutes[\s\S]*places in them at full size/u);
  await until('done');
  const steps = asked.filter(({ words }) => words.startsWith('## What is asked'));
  expect([steps.length, steps[0]!.words.includes('Take the hand away'), steps[1]!.words.includes('result'), fake.sent.length, paint.mock.calls.length]).toEqual([2, true, true, 0, 0]);
  expect([of('did')[0]!.keeps, of('did')[0]!.lines.join(' ').includes('The hand is gone.')]).toEqual([['a.jpg'], true]);
  // The text shown before is the one that goes.
  expect(told).toContain(steps[0]!.page);
  // Nobody hears of what the desk keeps for itself as if it were a file of theirs.
  expect(JSON.stringify(events)).not.toContain('~kept');
});

it('leaves a layered file and the list that fills it to one program: at the desk its many files would be lost', async () => {
  const port = {} as Parameters<typeof photoWay>[3], files = ['card.psd', 'prices.csv', 'mug.jpg'].map((name) => new File(['x'], name));
  await expect(photoWay(files, null, false, port, new AbortController().signal)).resolves.toBeNull();
});

const LIGHTER = "const photo = await readPicture('a.jpg'); for (let p = 0; p < photo.data.length; p += 4) photo.data[p] = 9; savePicture(photo, 'a-new.jpg'); answer({say: 'Done.'});", BROKEN = 'nothing.is.here();', HARD = 'Take the hand away', EASY = 'A bit brighter';
it.each([
  ['a hard wish on the plan', 'claude', HARD, [LIGHTER], ['large']], ['an easy one on the plan', 'claude', EASY, [LIGHTER], ['small']],
  ['a hard one whose first two programs broke, on the plan', 'claude', HARD, [BROKEN, BROKEN, LIGHTER], ['large', 'large', 'large']], ['an easy one that broke twice, on the plan', 'claude', EASY, [BROKEN, BROKEN, LIGHTER], ['small', 'small', 'large']],
  ['a hard one by key', 'claude-key', HARD, [LIGHTER], ['small']], ['an easy one by key', 'claude-key', EASY, [LIGHTER], ['small']],
])('who writes %s', async (_what, writer, words, says, who) => {
  Object.assign(fake, { writer, says: [...says] });
  await begun([file('a.jpg')], true, words);
  await until('done');
  expect([of('done')[0]!.how, fake.who]).toEqual(['finished', who]);
  expect(of('did')[0]!.lines.join(' ')).not.toMatch(/went on with this/u);
});
it.each([['billed', /billed by use[\s\S]*costs money/u], [undefined, /cannot tell whether[\s\S]*costs money/u]] as const)('asks no dearer model where the sign-in is %s, in no step, and says that it costs money', async (paidBy, told) => {
  for (const [words, says] of [[HARD, [LIGHTER]], [EASY, [BROKEN, BROKEN, LIGHTER]]] as const) {
    Object.assign(fake, { paidBy, says: [...says], who: [] });
    events.length = 0;
    const card = await begun([file('a.jpg')], true, words);
    expect(card).toMatch(told);
    expect(card).not.toMatch(/Claude Opus|your plan/u);
    await until('done');
    // The third is asked as the next one and goes to the same model (writeProgram.ts).
    expect([of('done')[0]!.how, fake.who.slice(0, 2)]).toEqual(['finished', says.slice(0, 2).map(() => 'small')]);
  }
  const led: string[] = [], RUN = '{"tool": "run", "look": [{"of": "result"}]}\n```js\nconst photo = await readPicture("a.jpg"); for (let p = 0; p < 4000; p += 4) photo.data[p] = 0; keep("result", photo);\n```', steps = [RUN, '{"tool": "finish", "pictures": [{"kept": "result", "as": "a.jpg"}], "say": "The hand is gone."}'];
  Object.assign(fake, { can: { ask: true, paint: true, say: '', asks: 3 }, desk: (one: ModelAsk) => { if (one.words.startsWith('## What is asked')) led.push(one.model); return Promise.resolve({ usd: 0, ms: 1, text: one.words.startsWith('## What is asked') ? steps.shift()! : '{"asked": [{"see": "x", "ok": true}], "faults": []}' }); } });
  events.length = 0;
  expect(await begun([file('a.jpg')], true, HARD)).not.toMatch(/Claude Opus|your plan/u);
  await until('done');
  expect(led).toEqual(['large', 'large']);
});
it('goes on with the usual model when the plan has no more of the strongest, and says so; with nothing left at all it ends as ever', async () => {
  Object.assign(fake, { says: [BROKEN, LIGHTER], stops: (who: string) => (who === 'large' ? new WriterError('plan-used-up') : null) });
  await begun([file('a.jpg')], true, HARD);
  await until('done');
  expect([of('done')[0]!.how, fake.who]).toEqual(['finished', ['large', 'small', 'small']]);
  expect(of('did')[0]!.lines.join(' ')).toMatch(/no Claude Opus left for now\. It starts again.*Claude Sonnet went on/u);
  Object.assign(fake, { who: [], stops: () => new WriterError('plan-used-up') });
  events.length = 0;
  await begun([file('a.jpg')], true, HARD);
  await until('done');
  expect([of('done')[0]!.how, of('did'), fake.who]).toEqual(['gave up', [], ['large', 'small']]);
});
it('names under Fix It on the open photo everyone who gets something then, and the whole photo and the result with it', async () => {
  for (const [writer, names] of [['codex', ['Codex', 'Claude']], ['claude', ['Claude']]] as const) {
    const looks = eyes(false);
    Object.assign(fake, { writer, says: [LIGHTER, LIGHTER], eyes: looks, sent: [], given: [] });
    events.length = 0;
    await begun(null, true, 'Make it lighter');
    await until('done');
    const says = ASK_FACE_COPY.mendGoes({ goes: work!.stillGoes, isPlaced: true });
    Object.assign(fake, { sent: [], given: [] }); looks.mockClear();
    work!.still('Fix It: An edge is rough.', 0);
    await until('done', 2);
    // The writer gets the photo; whoever looks gets all of the result and all of the photo.
    expect([fake.given.length > 0 && fake.given[0]! > 0, looks.mock.calls.length > 0, looks.mock.calls.some(([{ pictures }]) => pictures.length > 1)], writer).toEqual([true, true, true]);
    expect(['Codex', 'Claude'].filter(name => says.includes(name)), says).toEqual(names);
    expect(says).toMatch(/your words and this place.*small pictures and close views of the whole photo and of the result/u);
  }
});
it('leads at the desk by the same rule, and says before what of the plan that takes', async () => {
  const RUN = '{"tool": "run", "look": [{"of": "result"}]}\n```js\nconst photo = await readPicture("a.jpg"); for (let p = 0; p < 4000; p += 4) photo.data[p] = 0; keep("result", photo);\n```', END = '{"tool": "finish", "pictures": [{"kept": "result", "as": "a.jpg"}], "say": "The hand is gone."}';
  for (const [isGone, who] of [[false, ['lead', 'lead']], [true, ['lead', 'large', 'large']]] as const) {
    const says = [RUN, END], led: string[] = [];
    Object.assign(fake, { can: { ask: true, paint: true, say: '', asks: 3 }, desk: (one: ModelAsk) => {
      if (!one.words.startsWith('## What is asked')) return Promise.resolve({ usd: 0, ms: 1, text: '{"asked": [{"see": "x", "ok": true}], "faults": []}' });
      led.push(one.model);
      return isGone && one.model === 'lead' ? Promise.reject(new NoAnswer('Your Claude plan is used up. It starts again at 14:00.')) : Promise.resolve({ usd: 0, ms: 1, text: says.shift()! });
    } });
    events.length = 0;
    const card = await begun([file('a.jpg')], true, HARD);
    expect(card).toMatch(/Claude Opus leads[\s\S]*uses more of your plan/u);
    expect(card).toMatch(/may cost money past your plan’s limit/u);
    expect(card).not.toMatch(/no (?:other )?money/u);
    await until('done');
    expect([of('done')[0]!.how, led, fake.sent.length, of('did')[0]!.lines.join(' ').includes('no Claude Opus left for now. It starts again at 14:00. Claude Sonnet went on')]).toEqual(['finished', who, 0, isGone]);
  }
  fake.writer = 'claude-key';
  expect(await begun([file('a.jpg')], true, HARD)).not.toContain('Claude Opus');
});

/** The finder sees one thing of 30 by 30 pixels. */
const oneThing = vi.fn(() => Promise.resolve(new Uint8Array(80 * 60).map((_, p) => (p % 80 >= 20 && p % 80 < 50 && p / 80 >= 15 && p / 80 < 45 ? 255 : 0))));
it('writes a wish as a line: the card names the second picture with the numbers, and the box is handed what they stand for', async () => {
  Object.assign(fake, { inLines: true, cut: oneThing, says: ["found[1].color('#1f4d3a')"] });
  const told = await begun([file('a.jpg')], true, 'Our mug in dark green');
  expect(told).toMatch(/looked for on this Mac first.*the small picture a second time, with a number on each thing[\s\S]*# Lines, and your own code where no line does it[\s\S]*What is found in the photo already: picture 2[\s\S]*once you have sent it/u);
  // Nothing is looked for, and nothing goes out, before the press: what stands there says so.
  expect(told).not.toContain('found[1]: ');
  await until('done');
  expect([of('done')[0]!.how, of('did')[0]!.keeps, fake.sent.length, fake.fetched, paint.mock.calls.length]).toEqual(['finished', ['a.jpg'], 1, 0, 0]);
  expect(fake.sent[0]).toMatch(/picture 2 shows each by its number[\s\S]*found\[1\]: a thing by itself/u);
  expect(fake.folders[0]).toEqual(['a.jpg', `${KEPT}found1.json`, `${KEPT}found1.png`]);
});
it('sets a thing anew on a plain ground where the wish leaves that open, tells it in one line, and the next words have the old size back', async () => {
  const line = "found[1].ground('#ffffff', {open: 'mug'})", lines = (): string => of('did').at(-1)!.lines.join(' ');
  Object.assign(fake, { inLines: true, cut: oneThing, says: [line, line, line] });
  const card = await begun([file('a.jpg')], true, 'Our mug on a plain white ground');
  await until('done');
  // Its writer is asked, and the card shows that before.
  for (const text of [card, fake.sent[0]!]) expect(text).toContain('If “mug” names the product');
  expect([fake.left, lines()]).toEqual([[['our', 'mug']], expect.stringContaining('larger and in the middle')]);
  work!.still('keep its size and place', 0);
  await until('done', 2);
  expect([fake.left.at(-1), lines().includes('in the middle')]).toEqual([null, false]);
  // Of two photos nothing is set: they may belong together.
  fake.left = [];
  await begun([file('a.jpg'), file('b.jpg')], true, 'Our mug on a plain white ground');
  await until('done', 3);
  expect([fake.left.filter(Boolean), fake.sent.at(-1)!.includes('They said nothing of size or place')]).toEqual([[], false]);
});
it('at the desk, too: asked for its old size it is made from the photo once more, and any other word goes on from what stands', async () => {
  const again = async (next: string): Promise<readonly unknown[]> => {
    const run = (step: string): string => `{"tool": "run", "look": [{"of": "result"}]}\n\`\`\`js\nreturn ${step};\n\`\`\``, done = '{"tool": "finish", "pictures": [{"kept": "result", "as": "a.jpg"}], "say": "Done."}', says = [run("found[1].ground('#ffffff', {open: 'plant'})"), done, run('photo.light(-0.2)'), done], asked: ModelAsk[] = [];
    Object.assign(fake, { inLines: true, left: [], cut: oneThing, can: { ask: true, paint: false, say: '', asks: 3 }, desk: (one: ModelAsk) => { asked.push(one); return Promise.resolve({ usd: 0, ms: 1, text: one.words.startsWith('## What is asked') ? says.shift() ?? done : '{"asked": [{"see": "x", "ok": true}], "faults": []}' }); } });
    events.length = 0;
    await begun(null, true, 'The plant on a plain white ground');
    await until('done');
    const first = of('did').at(-1)!.lines.join(' ').includes('larger and in the middle'), before = asked.length;
    work!.still(next, 0);
    await until('done', 2);
    return [first, asked.slice(before).find(({ words }) => words.startsWith('## What is asked'))!.words.includes('The plant on a plain white ground\n')];
  };
  expect([await again('keep its size and place'), await again('a bit darker')]).toEqual([[true, true], [true, false]]);
});
it('speaks one front from the first look to the last: guide, looks, box and what stands ready change together, and today it is 3', async () => {
  const { ASK_FRONT } = await vi.importActual<typeof import('@/lib/automation/program/askFront')>('@/lib/automation/program/askFront');
  expect(ASK_FRONT).toBe(3);
  for (const [front, line, step] of [[3, "found[1].color('#1f4d3a')", '.color('], [4, "found[1].recolor('#1f4d3a')", '.recolor(']] as const) {
    Object.assign(fake, { inLines: true, front, cut: oneThing, says: [line], sent: [], ran: [] });
    events.length = 0;
    const told = await begun([file('a.jpg')], true, 'Our mug in dark green');
    await until('done');
    expect([of('done')[0]!.how, of('did')[0]!.keeps, fake.sent.length]).toEqual(['finished', ['a.jpg'], 1]);
    // What stands on the card is what goes out.
    for (const text of [told, fake.sent[0]!]) expect([text.includes('**One unit.**'), text.includes(`found[1]${step}'#1f4d3a'`)]).toEqual([front === 4, true]);
    expect(fake.ran.filter(([program]) => program === line).map(([, its]) => its)).toEqual([front]);
    expect(fake.ran.find(([program]) => program.startsWith('await showGiven({each'))).toEqual([`await showGiven({each: true${front === 4 ? ', front: 4' : ''}});`, 3]);
  }
});
it('numbers nothing where the cut-out model is not on this Mac, and offers none for it', async () => {
  Object.assign(fake, { inLines: true, isHere: false, cut: oneThing, says: ['photo.light(0.4)'] });
  await begun([file('a.jpg')], true, 'A little brighter');
  await until('done');
  expect([of('done')[0]!.how, of('plans').length, fake.fetched, oneThing.mock.calls.length, fake.folders[0]]).toEqual(['finished', 0, 0, 0, ['a.jpg']]);
  expect(fake.sent[0]).toContain('# Lines, and your own code where no line does it');
  expect(fake.sent[0]).not.toContain('What is found in the photo already');
});
it('says nothing of numbers without the small pictures, beside a list, and with the page of commands', async () => {
  fake.inLines = true;
  for (const [files, pictures] of [[[file('a.jpg')], false], [[file('a.jpg'), file('prices.csv')], true]] as const) expect(await begun(files, pictures)).not.toMatch(/a number on each thing|once you have sent it/u);
  fake.inLines = false;
  expect(await begun([file('a.jpg')])).not.toMatch(/a number on each thing|once you have sent it|# Lines, and your own code where no line does it/u);
});

it('a doubt in words alone is about the one photo that they name, and about none where they name several or none', () => {
  const says = saysOf(['1.jpg', '11.jpg', 'prices.csv']);
  expect(['There is no picture of 11.jpg by itself.', '1.jpg and 11.jpg are not of one size.', 'prices.csv has an empty row.'].map(why => says(why).name)).toEqual(['11.jpg', undefined, undefined]);
});
