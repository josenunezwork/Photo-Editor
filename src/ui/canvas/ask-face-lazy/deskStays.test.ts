// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ModelAsk, Pixels } from '@/lib/automation/askChain/types';
import { finds, H, photo, runHere, W } from '@/lib/automation/askDesk/linesHere.harness';
import type { AskFaceEvent, AskRoadRun, AskSends } from '@/lib/automation/askFace/askFace';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProgramBoxJob } from '@/lib/automation/programBox/programBoxRun';
import { createBlankDocument, createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

const fake = vi.hoisted(() => ({ open: null as unknown, steps: [] as ModelAsk[], says: [] as string[], plain: 0 }));
type LayerResult = Extract<ProgramBoxResult, { readonly kind: 'layer' }>;
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => ({}) }));
vi.mock('@/lib/automation/programBox/programBoxRun', () => ({ runProgramInBox: async (_port: unknown, { folder, pack, program, readFile }: ProgramBoxJob) => {
  const kept: ProgramBoxResult[] = [], ran = await runHere(program, folder.files, (name) => readFile(name), (one) => { kept.push(one); });
  return { ...ran, results: await Promise.all(kept.map((one) => pack?.(one) ?? one)) };
} }));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {}, engine: { status: () => Promise.resolve({ ok: true, value: { state: 'ready' } }), setup: () => Promise.resolve({ ok: true, value: { pictures: { chosen: 'none' } } }) }, models: { status: () => Promise.resolve({ ok: true, value: { available: [] } }) } }) }; });
vi.mock('@/ui/canvas/cutout-finder/subjectObjectFinder', () => ({ isSubjectObjectModelOnDevice: () => Promise.resolve(true) }));
/** Whoever leads says what the test wrote down; whoever looks finds nothing. */
vi.mock('@/lib/automation/generalImage/chainClient', () => ({
  chainCan: () => Promise.resolve({ ask: true, paint: false, say: '', asks: 3 }),
  engineAsk: (one: ModelAsk) => { const isStep = one.for === 'desk' && one.words.startsWith('## What is asked'); if (isStep) fake.steps.push(one); const text = isStep ? fake.says.shift() : '{"asked": [{"see": "x", "ok": true}], "faults": []}'; return text === undefined ? Promise.reject(new Error('It broke.')) : Promise.resolve({ usd: 0, ms: 1, text }); },
}));
vi.mock('@/lib/automation/program/writeProgram', async (original) => ({
  ...await original<object>(), programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  consentToWrite: () => ({}), askConnected: () => () => { fake.plain += 1; return Promise.reject(new Error('Nobody writes.')); },
}));
vi.mock('@/lib/export/encoderWorker', () => ({ encodeInWorker: () => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)) }) }));
vi.mock('./foundAhead', () => ({ beginAhead: () => Promise.resolve(), photoAhead: () => Promise.resolve(null), thingsIn: () => Promise.resolve(finds()) }));
vi.mock('./photoPorts', async (original) => ({ ...await original<object>(), readOpenPhoto: () => Promise.resolve(fake.open) }));
/** Keep lays it on the photo and makes one step of it, as the real one does. */
vi.mock('@/ui/canvas/program-box-lazy/programBoxDraft', async (original) => ({ ...await original<object>(), openProgramBoxDraft: (_actions: unknown, document: Document, [layer]: readonly LayerResult[]) => Promise.resolve({ document, after: document, show: () => undefined, drop: () => undefined, keep: () => { change(over(fake.open as Pixels, layer!)); return null; } }) }));

import { forgetStays, keepStay, stayUnder } from './deskStays';
import { programRoad } from './programRoad';

const over = (under: Pixels, { bytes }: LayerResult): Pixels => ({ ...under, data: under.data.map((one, n) => (bytes[n - n % 4 + 3] ? bytes[n]! : one)) });
/** What each state of the photo looks like, by the name of its layer. */
const shown = new Map<string, Pixels>();
const lies = (): void => { fake.open = shown.get(useEditorStore.getState().document!.layers[0]!.name); };
/** One real step in History, after which the photo looks like this. */
function change(to: Pixels): void {
  const { commitDocumentChange, document } = useEditorStore.getState(), name = `state ${String(shown.size)}`;
  shown.set(name, to);
  commitDocumentChange('Ask', document!, { ...document!, layers: document!.layers.map((one) => ({ ...one, name })) });
  lies();
}
const undo = (): void => { useEditorStore.getState().undo(); lies(); }, redo = (): void => { useEditorStore.getState().redo(); lies(); };
const events: AskFaceEvent[] = [], runs: AskRoadRun[] = [];
const last = (): string => events.flatMap((one) => (one.kind === 'done' ? [`${one.how}${'words' in one && one.words ? `: ${one.words}` : ''}`] : [])).at(-1) ?? '';
const ended = (): number => events.filter(({ kind }) => kind === 'done').length;
/** One program that is called done, as whoever leads writes it. */
const does = (program: string, say = 'It is done.'): string => `{"tool": "run", "done": "${say}"}\n\`\`\`js\n${program}\n\`\`\``;
/** A new wish, from the card to its end; what the card and the text before it say. */
async function wish(words: string, ...says: string[]): Promise<{ readonly run: AskRoadRun; readonly card: string; readonly text: string }> {
  fake.says = says;
  const road = programRoad({} as never), sends = await road.sends(null, new AbortController().signal) as AskSends, one = { words, files: null, pictures: true }, before = ended(), card = sends.full(true), text = sends.text(one), run = road.begin(one, (event) => { events.push(event); });
  runs.push(run);
  await vi.waitFor(() => { expect(ended()).toBeGreaterThan(before); }, { timeout: 8000 });
  return { run, card, text };
}
async function more(run: AskRoadRun, words: string, ...says: string[]): Promise<void> { fake.says = says; const before = ended(); run.still(words, 0); await vi.waitFor(() => { expect(ended()).toBeGreaterThan(before); }, { timeout: 8000 }); }
const at = (x: number, y = 120): number[] => [...(fake.open as Pixels).data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
const isGreen = ([r, g, b]: readonly number[]): boolean => g! > r! + 25 && g! > b! + 10;
const RED = [170, 50, 40], BEFORE = 'Before this the owner asked for', GREEN = "return found[1].color('#2f8b46');", FIRST = 'Make the left one #2f8b46';

beforeEach(() => {
  Object.assign(fake, { open: photo(), steps: [], says: [], plain: 0 });
  events.length = 0;
  const layer = createRasterLayer({ name: 'state 0', width: W, height: H });
  shown.clear(); shown.set(layer.name, fake.open as Pixels);
  useEditorStore.getState().setDocument(createDocument({ name: 'a.jpg', width: W, height: H, layers: [layer], activeLayerId: layer.id }));
  useEditorStore.setState({ resourceBridge: { captureCompositeSample: () => ({ width: W, height: H, data: (fake.open as Pixels).data }) } as never });
});
afterEach(() => { for (const run of runs.splice(0)) run.drop(); forgetStays(); useEditorStore.getState().setDocument(null); });

it('after Keep the next wish goes on from the line that stands, and the card and the text before it say so', async () => {
  const first = await wish(FIRST, does(GREEN));
  expect([last(), first.text.includes(BEFORE), first.card.includes('as your last wish left it')]).toEqual(['finished', false, false]);
  expect(await first.run.keep([], () => undefined)).toBeNull();
  const green = at(100), second = await wish('a bit darker', does("return kept('result').light(-0.5);"));
  expect([last(), fake.steps.length, fake.plain]).toEqual(['finished', 2, 0]);
  expect(second.card).toContain('it also gets what you asked for before, the program that made it, and the photo as it was without it');
  expect(second.text).toContain(`${BEFORE}: “${FIRST}” That is done, and the photo you see has it. It was made with: \`${GREEN}\``);
  expect(fake.steps[1]!.words).toContain(`${BEFORE}: “${FIRST}”`);
  expect(await second.run.keep([], () => undefined)).toBeNull();
  // Darker is the green one alone.
  expect([isGreen(at(100)), at(100)[1]! < green[1]!, at(220), at(20)]).toEqual([true, true, RED, [200, 200, 196]]);
});
it('Undo goes back to the line that stood then, and before the first wish to none', async () => {
  const first = await wish(FIRST, does(GREEN));
  await first.run.keep([], () => undefined);
  const green = at(100), second = await wish('and the other one too', does("return found[2].color('#2f8b46');"));
  await second.run.keep([], () => undefined);
  expect([isGreen(at(100)), isGreen(at(220))]).toEqual([true, true]);
  undo();
  const again = await wish('a bit darker', does("return kept('result').light(-0.5);"));
  expect([again.text.includes(FIRST), again.text.includes('and the other one too')]).toEqual([true, false]);
  await again.run.keep([], () => undefined);
  expect([at(100)[1]! < green[1]!, at(220)]).toEqual([true, RED]);
  // Redo brings the later one back in the same way.
  undo(); redo();
  expect((await wish('brighter again', does("return kept('result').light(0.2);"))).text).toContain('and then: “a bit darker”');
  undo(); undo();
  expect((await wish('Make the left one #2f8b46 again', does(GREEN))).text).not.toContain(BEFORE);
});
it('a change by hand ends it, and Undo of that brings it back; a photo that is not as it was gets a fresh desk without a word', async () => {
  const first = await wish(FIRST, does(GREEN));
  await first.run.keep([], () => undefined);
  const kept = fake.open as Pixels;
  change({ ...kept, data: kept.data.map((one, n) => (n < 4000 && n % 4 !== 3 ? 90 : one)) });
  expect((await wish('Make the right one #2f8b46', does("return found[2].color('#2f8b46');"))).text).not.toContain(BEFORE);
  expect(fake.steps.at(-1)!.words).not.toContain(BEFORE);
  undo();
  expect((await wish('Make the right one #2f8b46', does("return found[2].color('#2f8b46');"))).text).toContain(BEFORE);
  // The same step is on top, and yet the picture is another one: nothing of before is said.
  fake.open = { ...kept, data: kept.data.map((one, n) => (n < 4000 && n % 4 !== 3 ? 90 : one)) };
  await wish('Make the right one #2f8b46', does("return found[2].color('#2f8b46');"));
  expect([fake.steps.at(-1)!.words.includes(BEFORE), last()]).toEqual([false, 'finished']);
});
it('another photo in front, or none, ends it for good; a cropped photo has a step of its own', async () => {
  const first = await wish(FIRST, does(GREEN)), { document } = useEditorStore.getState();
  await first.run.keep([], () => undefined);
  const own = useEditorStore.getState().document!, step = useEditorStore.getState().history.undoStack.at(-1);
  expect(stayUnder(step, own.id)).not.toBeNull();
  expect([stayUnder(step, 'another'), stayUnder({}, own.id), stayUnder(undefined, own.id)]).toEqual([null, null, null]);
  useEditorStore.setState({ document: { ...createBlankDocument(20, 20), name: 'b.jpg' } });
  useEditorStore.setState({ document: own });
  expect([stayUnder(step, own.id), document!.id === own.id]).toEqual([null, true]);
});
it('before Keep, too, the next sentence goes on from what they see; one that comes to nothing leaves it as it was', async () => {
  const { run } = await wish(FIRST, does(GREEN));
  await more(run, 'and the other one too', does("return found[2].color('#2f8b46');"));
  expect(fake.steps[1]!.words).toMatch(new RegExp(`${BEFORE}: “${FIRST}”[^]*The owner's words: and the other one too`, 'u'));
  await more(run, 'a bit darker', '{"tool": "refuse", "why": "No."}', '{"tool": "refuse", "why": "No."}', '{"tool": "refuse", "why": "No."}');
  await more(run, 'the left one darker', does("return kept('result').find(1).light(-0.5);"));
  await run.keep([], () => undefined);
  expect([isGreen(at(100)), isGreen(at(220)), at(100)[1]! < at(220)[1]!]).toEqual([true, true, true]);
});
it('writes nothing of it to the disk, and a window that has just been opened knows nothing', async () => {
  const wrote = vi.spyOn(Storage.prototype, 'setItem');
  const first = await wish(FIRST, does(GREEN));
  await first.run.keep([], () => undefined);
  const step = useEditorStore.getState().history.undoStack.at(-1), { id } = useEditorStore.getState().document!;
  expect([stayUnder(step, id) !== null, wrote.mock.calls.filter(([, value]) => value.includes('found[1]')).length]).toEqual([true, 0]);
  vi.resetModules();
  const anew = await import('./deskStays');
  expect(anew.stayUnder(step, id)).toBeNull();
  wrote.mockRestore();
});
it('holds the last three at most, and none that is too large by itself', () => {
  const steps = Array.from({ length: 5 }, () => ({})), { id } = useEditorStore.getState().document!, stay = (bytes: number): never => ({ bytes } as never);
  for (const step of steps.slice(0, 4)) keepStay(step, id, stay(1000));
  expect(steps.slice(0, 4).map((step) => stayUnder(step, id) !== null)).toEqual([false, true, true, true]);
  keepStay(steps[4], id, stay(600 * 1024 * 1024));
  expect(steps.map((step) => stayUnder(step, id) !== null)).toEqual([false, false, false, false, false]);
});
