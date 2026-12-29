// @vitest-environment jsdom
/** Second attacks on Ask (29 December 2026), in the window: what leaves the Mac, and finished files. A red one is a hole. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { packBoxFrame, readBoxFrame } from '@/lib/automation/programBox/programBox';
import type { Answer, ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const PHOTO = 11, ANOTHER = 99;
const fake = vi.hoisted(() => ({ port: null as unknown, says: [] as string[], sent: [] as { prompt: string; pictures: number[] }[], opened: [] as unknown[], saved: [] as string[], hold: null as Promise<void> | null, stuckJpegs: 0, onCanvas: 11, size: [1, 1] as [number, number] }));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => fake.port }));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({}) }));
// A “JPEG” is the first byte of the picture, so that it can be told what it shows.
vi.mock('@/lib/export/encoderWorker', () => ({ encodeInWorker: ({ data }: { data: Uint8Array }) => { if (fake.stuckJpegs > 0) { fake.stuckJpegs -= 1; return new Promise(() => undefined); } return Promise.resolve({ arrayBuffer: () => Promise.resolve(Uint8Array.of(data[0]!).buffer) }); } }));
vi.mock('@/lib/export/saveToDownloads', () => ({ saveToDownloads: async (_blob: Blob, name: string) => { if (fake.hold) await fake.hold; fake.saved.push(name); } }));
vi.mock('./programBoxDraft', async original => ({ ...await original<object>(), openProgramBoxDraft: () => Promise.resolve(fake.opened.shift()) }));
vi.mock('./programBoxResults', async original => ({ ...await original<object>(), readForProgram: () => Promise.resolve({ width: 1, height: 1, data: new Uint8Array(4) }) }));
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), consentToWrite: () => ({}),
  programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  askConnected: () => (prompt: string, pictures: readonly { jpeg: Uint8Array }[]) => { fake.sent.push({ prompt, pictures: pictures.map(({ jpeg }) => jpeg[0]!) }); return Promise.resolve(`\`\`\`js\n${fake.says.shift() ?? 'ends()'}\n\`\`\``); },
}));

import { filesLeftBehind, leaveBehind } from './finishedFiles';
import { PROGRAM_BOX_COPY as COPY } from './programBoxCopy';
import { ProgramBoxWindow } from './ProgramBoxWindow';

type Said = Record<string, unknown> | { readonly header: Record<string, unknown>; readonly bytes: Uint8Array };
/** `waits`: nothing comes until the box is ended. A function happens at that moment, and the next one follows. */
type Step = Said | 'waits' | (() => void) | { readonly failed: 'time' };
class Box implements ProgramBoxPort {
  readonly ran: { readonly program: string; readonly files: readonly string[] }[] = [];
  private script: Step[] = [];
  private halt: ((answer: Answer) => void) | null = null;
  constructor(private readonly programs: Readonly<Record<string, (files: readonly string[]) => readonly Step[]>>) {}
  start = (frame: Uint8Array): Promise<Answer> => {
    const { folder, program } = readBoxFrame(frame).header as { folder: { files: string[] }; program: string }, before = /before\/\d+\.png/u.exec(program)?.[0];
    this.ran.push({ program, files: folder.files });
    this.script = program.startsWith('await showCameOut') && before ? [{ say: 'want', file: before }, 'waits'] : [...this.programs[program]?.(folder.files) ?? [{ say: 'done', printed: 'seen' }]];
    return this.next();
  };
  step = (frame: Uint8Array): Promise<Answer> => {
    const { header, payload } = readBoxFrame(frame);
    // The look: the sheet shows the very picture it was handed.
    if (this.ran.at(-1)!.program.startsWith('await showCameOut') && header.op === 'give') this.script = [{ header: { say: 'result', at: 0, length: 4, result: { kind: 'picture', name: '1 .jpg', width: 1, height: 1, quality: 88 } }, bytes: payload.slice(0, 4) }, { say: 'done', printed: 'It covers the photo.' }];
    return this.next();
  };
  end = (): void => { this.halt?.({ frame: null, failed: 'cancelled' }); this.halt = null; };
  private next(): Promise<Answer> {
    const next = this.script.shift()!;
    if (typeof next === 'function') { next(); return this.next(); }
    if (next === 'waits') return new Promise((resolve) => { this.halt = resolve; });
    if ('failed' in next && next.failed === 'time') return Promise.resolve({ frame: null, failed: 'time' });
    return Promise.resolve({ frame: 'header' in next ? packBoxFrame(next.header, next.bytes as Uint8Array) : packBoxFrame(next), failed: null });
  }
}
const say = (did: string, words: string): Said => ({ say: 'done', answer: { did, say: words, value: null } });
const list = (name: string): Said => ({ header: { say: 'result', at: 0, length: 1, result: { kind: 'file', name } }, bytes: new Uint8Array(1) });
const layer: Said = { header: { say: 'result', at: 0, length: 4, result: { kind: 'layer', name: 'Paint', left: 0, top: 0, width: 1, height: 1, opacity: 1 } }, bytes: new Uint8Array(4) };
const want = (file: string): Said => ({ say: 'want', file });
const file = (name: string): File => new File(['a'], name);
const settle = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 30); }); });
const press = async (name: RegExp | string): Promise<void> => { const button = await screen.findByRole('button', { name }); await waitFor(() => { expect(button.hasAttribute('disabled')).toBe(false); }); await act(async () => { fireEvent.click(button); await Promise.resolve(); }); };
const choose = (...names: string[]): void => { fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: names.map(file) } }); };
const keepButtons = (...programs: string[]): void => { localStorage.setItem('gimpshop:program-buttons-v1', JSON.stringify(programs.map(program => ({ id: program, name: program, program })))); };
const open = (programs: ConstructorParameters<typeof Box>[0]): Box => { const box = new Box(programs); fake.port = box; render(<ProgramBoxWindow />); return box; };
const listed = (): string[] => [...document.querySelectorAll('ul[aria-label="Results"] li span')].map(one => one.textContent);
const openPhoto = () => useEditorStore.getState().document!;
const setPhoto = (photo: ReturnType<typeof openPhoto>): void => { useEditorStore.getState().setDocument(photo); };

beforeEach(() => {
  localStorage.clear(); leaveBehind([]);
  Object.assign(fake, { says: [], sent: [], opened: [], saved: [], hold: null, stuckJpegs: 0, onCanvas: PHOTO, size: [1, 1] });
  vi.stubGlobal('createImageBitmap', () => new Promise(() => undefined));
  HTMLElement.prototype.checkVisibility = () => true;
  URL.createObjectURL = () => 'blob:none'; URL.revokeObjectURL = () => undefined;
  useEditorStore.setState({ resourceBridge: { captureCompositeSample: () => ({ width: fake.size[0], height: fake.size[1], data: new Uint8Array(fake.size[0] * fake.size[1] * 4).fill(fake.onCanvas) }) } as never });
  setPhoto(createBlankDocument(20, 20));
  useProgramBoxWindow.setState({ open: true, wish: 'Paint the wall' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useEditorStore.setState({ resourceBridge: null }); });

// 1
it('1a sends only the photo of the card when another tab was open in between and the first one is back', async () => {
  const mine = openPhoto();
  open({ 'paints()': () => [() => { fake.onCanvas = ANOTHER; setPhoto(createBlankDocument(30, 30)); setPhoto(mine); }, layer, { say: 'done' }], 'ends()': () => [say('done', 'Painted.')] });
  fake.says = ['paints()'];
  await press('Send and Try');
  await waitFor(() => { expect(fake.sent.length).toBeGreaterThan(1); });
  expect(fake.sent.flatMap(({ pictures }) => pictures)).not.toContain(ANOTHER);
});
it('1b sends nothing more once the same photo was painted on', async () => {
  open({ 'paints()': () => [() => { fake.onCanvas = ANOTHER; setPhoto({ ...openPhoto(), revision: openPhoto().revision + 1 }); }, layer, { say: 'done' }] });
  fake.says = ['paints()'];
  await press('Send and Try');
  await settle();
  expect(fake.sent).toHaveLength(1);
});

// 2: the app samples the photo in the store (CanvasView.tsx, captureCompositeSample); a draft is a document of its own, so it does not change the sample here, either.
it('2 takes the small picture of the photo, not of a draft nobody has kept', async () => {
  keepButtons('paints()');
  const mine = openPhoto();
  fake.stuckJpegs = 1;
  fake.opened = [{ document: mine, show: () => undefined, keep: () => null, drop: () => undefined }];
  open({ 'paints()': () => [layer, say('done', 'Painted.')], 'ends()': () => [say('done', 'Again.')] });
  await screen.findByLabelText('What should happen?');
  await press('paints()');
  await screen.findByText('Painted.');
  fireEvent.change(screen.getByLabelText('What should happen?'), { target: { value: 'Now the door' } });
  await press('Send and Try');
  await waitFor(() => { expect(fake.sent.length).toBeGreaterThan(0); });
  expect(fake.sent[0]!.pictures).toEqual([PHOTO]);
});

// 3
it('3 says that the whole photo goes when it is just as large as the small picture', async () => {
  fake.size = [640, 480];
  setPhoto(createBlankDocument(640, 480));
  open({});
  await screen.findByRole('checkbox');
  expect(screen.queryByText(/The photo itself stays on this Mac/u)).toBeNull();
  expect(screen.queryByText(/the picture is the whole photo/u)).not.toBeNull();
});

// 5
it('5 does not fill the answer about one photo into a question about the next', async () => {
  keepButtons('asks()', 'other()');
  open({ 'asks()': () => [say('ask', 'Which lamp?')], 'other()': () => [say('ask', 'Which wall?')] });
  await press('asks()');
  fireEvent.change(await screen.findByLabelText('Your answer'), { target: { value: 'The one Miller ordered' } });
  act(() => { setPhoto(createBlankDocument(30, 30)); });
  await settle();
  await press('other()');
  await screen.findByText('Which wall?');
  expect(screen.getByLabelText<HTMLInputElement>('Your answer').value).toBe('');
});

// 6
it('6a does not offer a file again that was saved before the window was closed', async () => {
  keepButtons('makes()');
  open({ 'makes()': () => [list('prices.csv'), say('done', 'A list.')] });
  choose('a.csv');
  await press('makes()');
  await press('Save');
  await screen.findByText('Saved in Downloads.');
  await press('Cancel');
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull(); });
  expect(filesLeftBehind().map(({ result }) => result.name)).toEqual([]);
});
it('6b does not bring back what the person threw away', async () => {
  keepButtons('makes()');
  open({ 'makes()': () => [list('prices.csv'), say('done', 'A list.')] });
  choose('a.csv');
  await press('makes()');
  await screen.findByText('Not saved yet.');
  await press('Cancel');
  await press('Throw Away');
  expect(filesLeftBehind().map(({ result }) => result.name)).toEqual([]);
});
it('6c holds a finished file once, not twice, when only the photo was closed', async () => {
  keepButtons('makes()');
  open({ 'makes()': () => [list('prices.csv'), say('done', 'A list.')] });
  choose('a.csv');
  await press('makes()');
  await screen.findByText('Not saved yet.');
  cleanup();
  expect(filesLeftBehind().map(({ result }) => result.name)).toEqual(['prices.csv']);
});

// 7
it('7a never offers the results of a program that lied about one of them', async () => {
  keepButtons('lies()');
  open({ 'lies()': () => [list('good.csv'), list('a.csv'), say('done', 'Two lists.')] });
  choose('a.csv');
  await press('lies()');
  await screen.findByText(/something that does not fit/u);
  expect(listed()).toEqual([]);
  await press('Cancel');
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull(); });
  expect(filesLeftBehind().map(({ result }) => result.name)).toEqual([]);
});
it('7b shows no result of a program that lies and then stops with a mistake', async () => {
  keepButtons('lies()');
  open({ 'lies()': () => [list('good.csv'), list('a.csv'), { say: 'failed', detail: 'Error: no', line: null }] });
  choose('a.csv');
  await press('lies()');
  await screen.findByRole('alert');
  // “a.csv” was handed in, and the app says that the chosen files stay as they are.
  expect(listed()).toEqual([]);
});

// 8
it('8 asks before Cancel when unsaved files of all photos lie behind the first three of another program', async () => {
  keepButtons('all()', 'other()');
  open({ 'all()': files => [list(files.length > 3 ? 'all.csv' : 'three.csv'), say('done', 'Counted.')], 'other()': () => [list('other.csv'), say('done', 'Others.')] });
  choose(...Array.from({ length: 401 }, (_, at) => `p${String(at)}.jpg`));
  await press('all()');
  await press('Do All 401');
  await screen.findByText('Not saved yet.');
  expect(listed()).toEqual(['all.csv']);
  await press('other()');
  await screen.findByText('Others.');
  await press('Cancel');
  await settle();
  expect(screen.queryByRole('alertdialog')?.textContent ?? 'closed without a word').toContain('not saved yet');
});

// The three are only a try, and are never saved themselves: they cannot take the place of the finished file.
it('8b asks before Cancel when the first three of another program made a file of the same name', async () => {
  keepButtons('all()', 'other()');
  open({ 'all()': () => [list('list.csv'), say('done', 'Counted.')], 'other()': () => [list('list.csv'), say('done', 'Others.')] });
  choose(...Array.from({ length: 401 }, (_, at) => `p${String(at)}.jpg`));
  await press('all()');
  await press('Do All 401');
  await screen.findByText('Not saved yet.');
  await press('other()');
  await screen.findByText('Others.');
  await press('Cancel');
  await settle();
  expect(screen.queryByRole('alertdialog')?.textContent ?? 'closed without a word').toContain('not saved yet');
});

// 9
it('9 keeps the unsaved files of three different programs over the same files', async () => {
  keepButtons('one()', 'two()', 'three()');
  open(Object.fromEntries(['one', 'two', 'three'].map(name => [`${name}()`, () => [list(`${name}.csv`), say('done', `Made ${name}.`)]])));
  choose('a.csv');
  for (const name of ['one', 'two', 'three']) { await press(`${name}()`); await screen.findByText(`Made ${name}.`); }
  await press('Cancel');
  await press('Save and Close');
  await settle();
  expect([...fake.saved].sort()).toEqual(['one.csv', 'three.csv', 'two.csv']);
});

// 10
it('10 goes on with the files that are left when their names are numbers', async () => {
  keepButtons('works()');
  const box = open({ 'works()': files => (files.length === 3 && !box.ran.slice(0, -1).some(({ program }) => program === 'works()') ? [want('1.csv'), list('new-1.csv'), want('2.csv'), 'waits'] : [...files.flatMap(name => [want(name), list(`new-${name}`)]), say('done', 'Done.')]) });
  choose('1.csv', '2.csv', '3.csv');
  await press('works()');
  await waitFor(() => { expect(box.ran.at(-1)!.program).toBe('works()'); });
  await settle();
  await press('Stop');
  await screen.findByText(/One file was finished and is here/u);
  await press(/^Do the Other/u);
  await settle();
  expect(box.ran.at(-1)!.files).toEqual(['2.csv', '3.csv']);
  expect(listed()).toEqual(['new-1.csv', 'new-2.csv', 'new-3.csv']);
});

// 11: the work on each file is done, and the program hangs in what it does at its end.
it('11 does not say of a file that it was left out when its result is there', async () => {
  keepButtons('hangs()');
  open({ 'hangs()': files => [...files.flatMap((name, at) => [...(at > 0 ? [list(`new-${files[at - 1]!}`)] : []), want(name)]), { failed: 'time' }] });
  choose('a.csv', 'b.csv', 'c.csv', 'd.csv');
  await press('hangs()');
  await screen.findByText(/were finished and are here/u);
  const leftOut = [...document.querySelectorAll('[role="status"] p')].map(one => one.textContent).find(words => words.startsWith('Left out')) ?? '';
  expect(listed()).toEqual(['new-a.csv', 'new-b.csv', 'new-c.csv']);
  expect(['a.csv', 'b.csv', 'c.csv'].filter(name => leftOut.includes(name))).toEqual([]);
});

// 13
it('13 does not offer files as unsaved that it was saving when the photo was closed', async () => {
  keepButtons('makes()');
  open({ 'makes()': () => [list('1.csv'), list('2.csv'), say('done', 'Two lists.')] });
  choose('a.csv');
  await press('makes()');
  let release = (): void => undefined;
  fake.hold = new Promise((resolve) => { release = resolve; });
  await press('Save All');
  cleanup();
  release();
  await settle();
  const offered = new Set(filesLeftBehind().map(({ result }) => result.name));
  expect(fake.saved.filter(name => offered.has(name))).toEqual([]);
});

// 15
it('15 gives the layers of the last program back when the new ones could not be shown', async () => {
  keepButtons('first()', 'second()');
  let dropped = 0;
  fake.opened = [{ document: openPhoto(), show: () => undefined, keep: () => null, drop: () => { dropped += 1; } }, COPY.failed];
  open({ 'first()': () => [layer, say('done', 'The wall is red.')], 'second()': () => [layer, say('done', 'The door, too.')] });
  await press('first()');
  await screen.findByText('The wall is red.');
  await press('second()');
  await screen.findByText(COPY.failed);
  expect(dropped).toBe(0);
});
// 13, the other way: what was on its way to Downloads when the photo was closed did not arrive there.
it('13b offers a file again that could not be saved after the photo was closed', async () => {
  keepButtons('makes()');
  open({ 'makes()': () => [list('1.csv'), list('2.csv'), say('done', 'Two lists.')] });
  choose('a.csv');
  await press('makes()');
  let full = (): void => undefined;
  fake.hold = new Promise((_, reject) => { full = () => { reject(new Error('Downloads is full.')); }; });
  await press('Save All');
  cleanup();
  expect(filesLeftBehind()).toEqual([]);
  full();
  await settle();
  expect(filesLeftBehind().map(({ result }) => result.name)).toEqual(['1.csv', '2.csv']);
});
