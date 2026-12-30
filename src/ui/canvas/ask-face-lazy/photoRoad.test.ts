// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AskFaceEvent, AskRoadRun } from '@/lib/automation/askFace/askFace';
import { WALK_PAGE } from '@/lib/automation/askLook/look';
import type { ModelAsk, PaintAsk } from '@/lib/automation/askChain/types';
import type { Imagine } from '@/lib/automation/askRoad/contract';
import { photos, run as runInKit } from '@/lib/automation/askRoad/kitRun.harness';
import type { ProgramBoxJob } from '@/lib/automation/programBox/programBoxRun';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { createBlankDocument, type Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const fake = vi.hoisted(() => ({ can: { ask: true, paint: true, say: '' }, says: [] as string[], sent: [] as string[], eyes: null as unknown, paint: null as unknown, open: null as unknown, drafts: [] as unknown[][], turns: [] as unknown[] }));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/automation/programBox/programBoxRun', () => ({ runProgramInBox: (_port: unknown, { program, tools }: ProgramBoxJob) => runInKit(program, tools!) }));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {}, models: { status: () => Promise.resolve({ ok: true, value: { available: ['isnet'] } }) } }) }; });
vi.mock('@/lib/automation/generalImage/chainClient', () => ({ chainCan: () => Promise.resolve(fake.can), engineAsk: (one: unknown) => (fake.eyes as (one: unknown) => unknown)(one), enginePaint: (one: unknown) => (fake.paint as (one: unknown) => unknown)(one) }));
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  consentToWrite: (_writer: unknown, _document: string, look: unknown) => { fake.turns.push(look); return {}; },
  askConnected: () => (prompt: string) => { fake.sent.push(prompt); return Promise.resolve(`\`\`\`js\n${fake.says.shift() ?? ''}\n\`\`\``); },
}));
/** Draws a dark spot and leaves the rest, and pays for it as the real one does. */
vi.mock('@/lib/automation/askRoad/imagine', () => ({ imagine: (async ({ photo, words }, ports, signal) => {
  const { usd } = await ports.paint!({ words } as PaintAsk, signal);
  return { ok: true, usd, said: 'drawn', made: { ...photo, data: photo.data.map((one, n) => { const x = Math.floor(n / 4) % photo.width, y = Math.floor(n / 4 / photo.width); return n % 4 !== 3 && x >= 20 && x < 50 && y >= 15 && y < 45 ? one - 90 : one; }) } };
}) satisfies Imagine }));
vi.mock('@/lib/export/encoderWorker', () => ({ encodeInWorker: () => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)) }) }));
vi.mock('@/ui/canvas/program-box-lazy/programBoxResults', async original => ({ ...await original<object>(), readForProgram: ({ name }: File) => Promise.resolve(photos[name] ? { ...photos[name], data: new Uint8Array(photos[name].data) } : null) }));
vi.mock('@/ui/canvas/program-box-lazy/programBoxDraft', async original => ({ ...await original<object>(), openProgramBoxDraft: (...all: unknown[]) => { fake.drafts.push(all); const document = all[1] as Document; return Promise.resolve({ document, after: { ...document, ...(all.at(-1) as { frame: { width: number; height: number } | null }).frame }, show: () => undefined, keep: () => null, drop: () => undefined }); } }));
vi.mock('./photoPorts', async original => ({ ...await original<object>(), readOpenPhoto: () => Promise.resolve(fake.open) }));

import { photoPage } from './photoRoad';
import { programRoad } from './programRoad';

const HAND = "const photo = await readPicture('a.jpg'); const done = await imagine(photo, 'Take the hand away'); savePicture(done, 'a-new.jpg'); answer({say: 'The hand is gone.'});";
const fine = { see: 'x', ok: true }, eyes = (bad: boolean) => vi.fn((one: ModelAsk) => Promise.resolve({ usd: 0, ms: 1, text: JSON.stringify(one.page === WALK_PAGE ? { asked: [fine], stands: [], whole: [fine], first: fine } : { close: Array.from({ length: Number(/(\d+) close-up/u.exec(one.words)?.[1] ?? 0) }, () => (bad ? { see: 'a finger is left', ok: false } : fine)) }) }));
const paint = vi.fn(() => Promise.resolve({ usd: 0.06 })), file = (name: string): File => new File(['x'], name);
const events: AskFaceEvent[] = [], send = (event: AskFaceEvent): void => { events.push(event); };
const of = <K extends AskFaceEvent['kind']>(kind: K): Extract<AskFaceEvent, { kind: K }>[] => events.filter((one): one is Extract<AskFaceEvent, { kind: K }> => one.kind === kind);
const until = (kind: AskFaceEvent['kind'], count = 1): Promise<void> => vi.waitFor(() => { expect(of(kind).length).toBeGreaterThanOrEqual(count); }, { timeout: 4000 });
let work: AskRoadRun | null = null;
/** From the words to the plan, over files or, without any, over the open photo. */
async function begun(files: readonly File[] | null, pictures = true): Promise<string> {
  const road = programRoad({} as never), sends = await road.sends(files, new AbortController().signal), wish = { words: 'Take the hand away', files, pictures };
  work = road.begin(wish, send);
  return `${sends!.short}\n${sends!.full(pictures)}\n${sends!.text(wish)}`;
}

beforeEach(() => {
  Object.assign(fake, { can: { ask: true, paint: true, say: '' }, says: [HAND, HAND, HAND], sent: [], eyes: eyes(false), paint, open: photos['a.jpg'], drafts: [], turns: [] });
  events.length = 0;
  usePaidImageGenerationPreference.setState({ choice: null });
  useEditorStore.getState().setDocument({ ...createBlankDocument(80, 60), name: 'a.jpg' });
  useEditorStore.setState({ resourceBridge: { captureCompositeSample: () => ({ width: 80, height: 60, data: photos['a.jpg']!.data }) } as never });
});
afterEach(() => { work?.drop(); work = null; vi.clearAllMocks(); });

it('says who gets what, shows the price before a picture is paid, and pays only after the press', async () => {
  const told = await begun([file('a.jpg')]);
  expect(told).toMatch(/close views[\s\S]*Google[\s\S]*await imagine\(/u);
  await until('plans');
  expect([paint.mock.calls.length, of('plans')[0]!.plan.mostUsd, of('plans')[0]!.plan.gets.includes('Take the hand away'), fake.turns]).toEqual([0, 0.5, true, ['always']]);
  work!.agree(0.5);
  await until('done');
  expect([paint.mock.calls.length, of('spent').at(-1)?.usd, of('did')[0]!.keeps, of('did')[0]!.doubts, of('done')[0]!.how]).toEqual([1, 0.06, ['a.jpg'], [], 'finished']);
  expect(of('did')[0]!.lines.join(' ')).toMatch(/The hand is gone\..*An image model/u);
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
  expect([fake.sent.length - asked, of('done').at(-1)!.words]).toEqual([0, 'The photo has changed. Ask again.']);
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
  expect([photoPage('THE PAGE', true).includes('No image model'), photoPage('THE PAGE', false).includes('No image model')]).toEqual([false, true]);
  usePaidImageGenerationPreference.setState({ choice: false });
  fake.says = ["answer({say: 'Nothing here can draw that.', did: 'refuse'});"];
  expect(await begun([file('a.jpg')])).not.toContain('Google');
  await until('done');
  expect([paint.mock.calls.length, of('done')[0]!.how]).toEqual([0, 'gave up']);
});
