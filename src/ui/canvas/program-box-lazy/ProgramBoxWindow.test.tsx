// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { packBoxFrame, readBoxFrame } from '@/lib/automation/programBox/programBox';
import type { Answer, ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const fake = vi.hoisted(() => ({ port: null as unknown, says: [] as string[], sent: [] as { prompt: string; pictures: number }[], opened: null as unknown }));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => fake.port }));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({}) }));
vi.mock('@/lib/export/encoderWorker', () => ({ encodeInWorker: () => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)) }) }));
vi.mock('./programBoxDraft', async original => ({ ...await original<object>(), openProgramBoxDraft: () => Promise.resolve(fake.opened) }));
vi.mock('./programBoxResults', async original => ({ ...await original<object>(), readForProgram: () => Promise.resolve({ width: 1, height: 1, data: new Uint8Array(4) }) }));
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), consentToWrite: () => ({}),
  programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  askConnected: () => (prompt: string, pictures: readonly unknown[]) => { fake.sent.push({ prompt, pictures: pictures.length }); return Promise.resolve(`\`\`\`js\n${fake.says.shift() ?? ''}\n\`\`\``); },
}));

import { leaveBehind } from './finishedFiles';
import { PROGRAM_BOX_COPY as COPY } from './programBoxCopy';
import { ProgramBoxWindow } from './ProgramBoxWindow';

const saving = vi.hoisted(() => ({ names: [] as string[] }));
vi.mock('@/lib/export/saveToDownloads', () => ({ saveToDownloads: (_blob: Blob, name: string) => { saving.names.push(name); return Promise.resolve(); } }));

type Said = Record<string, unknown> | { readonly header: Record<string, unknown>; readonly bytes: Uint8Array };
/** One box for all, as in the app: a second program finds it busy, and an end stops the one that runs. */
class Box implements ProgramBoxPort {
  readonly ran: { readonly program: string; readonly files: readonly string[] }[] = [];
  ends = 0;
  private script: Said[] = [];
  private halt: ((answer: Answer) => void) | null = null;
  constructor(private readonly programs: Readonly<Record<string, (files: readonly string[]) => readonly Said[] | 'waits'>>) {}
  start = (frame: Uint8Array): Promise<Answer> => {
    if (this.halt) return Promise.resolve({ frame: null, failed: 'busy' });
    const { folder, program } = readBoxFrame(frame).header as { folder: { files: string[] }; program: string }, made = this.programs[program]?.(folder.files) ?? [{ say: 'done', printed: 'seen' }];
    this.ran.push({ program, files: folder.files });
    if (made === 'waits') return new Promise((resolve) => { this.halt = resolve; });
    this.script = [...made];
    return this.step();
  };
  step = (): Promise<Answer> => { const next = this.script.shift()!; return Promise.resolve({ frame: 'header' in next ? packBoxFrame(next.header, next.bytes as Uint8Array) : packBoxFrame(next), failed: null }); };
  end = (): void => { this.ends += 1; this.halt?.({ frame: null, failed: 'cancelled' }); this.halt = null; };
}
const say = (did: string, words: string): Said => ({ say: 'done', answer: { did, say: words, value: null } });
/** jsdom's files cannot be read; the app's can. */
const file = (name: string): File => { const bytes = new Blob(['a']), read = () => Promise.resolve(new Uint8Array([97]).buffer); return Object.assign(new File([bytes], name), { arrayBuffer: read, slice: () => Object.assign(bytes, { arrayBuffer: read }) }); };
const wish = (): HTMLElement => screen.getByLabelText('What should happen?');
const press = async (name: RegExp | string): Promise<void> => { const button = await screen.findByRole('button', { name }); await waitFor(() => { expect(button.hasAttribute('disabled')).toBe(false); }); await act(async () => { fireEvent.click(button); await Promise.resolve(); }); };
function open(box: Box, files: readonly File[] = []): void {
  fake.port = box;
  render(<ProgramBoxWindow />);
  if (files.length > 0) fireEvent.change(document.querySelector('input[type=file]')!, { target: { files } });
}

beforeEach(() => {
  localStorage.clear();
  saving.names = [];
  leaveBehind([]);
  Object.assign(fake, { says: [], sent: [], opened: null });
  vi.stubGlobal('createImageBitmap', () => new Promise(() => undefined));
  HTMLElement.prototype.checkVisibility = () => true;
  URL.createObjectURL = () => 'blob:none'; URL.revokeObjectURL = () => undefined;
  useEditorStore.getState().setDocument(createBlankDocument(20, 20));
  useProgramBoxWindow.setState({ open: true, wish: 'Sort them' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows all that is sent, also the answer to a question, and keeps a picture back until it is ticked again', async () => {
  const sheet: Said = { header: { say: 'result', at: 0, length: 4, result: { kind: 'picture', name: '1 .jpg', width: 1, height: 1 } }, bytes: new Uint8Array(4) };
  open(new Box({ 'await showGiven();': () => [sheet, { say: 'done', printed: 'a.jpg: photo, number 1 on the sheet' }], 'asks()': () => [say('ask', 'Which column?')], 'sorts()': () => [say('done', 'Sorted.')] }), [file('a.jpg'), file('b.jpg')]);
  fake.says = ['asks()', 'sorts()'];
  fireEvent.click(await screen.findByRole('checkbox'));
  await press('Send and Try');
  fireEvent.change(await screen.findByLabelText('Your answer'), { target: { value: 'Price' } });
  const shown = document.querySelector('pre')!.textContent;
  await press('Send Answer and Try');
  await waitFor(() => { expect(fake.sent).toHaveLength(2); });
  expect(shown.endsWith(fake.sent[1]!.prompt)).toBe(true);
  expect(fake.sent[1]!.prompt).toContain('They said: “Price”');
  await screen.findByText('Sorted.');
  fireEvent.change(wish(), { target: { value: 'Sort them again' } });
  expect((await screen.findByRole<HTMLInputElement>('checkbox')).checked).toBe(false);
  expect(fake.sent.map(({ pictures }) => pictures)).toEqual([0, 0]);
});

const keepButtons = (...programs: string[]): void => { localStorage.setItem('gimpshop:program-buttons-v1', JSON.stringify(programs.map(program => ({ id: program, name: program, program })))); };
const settle = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); });

it('gives two files of one name a name each, also when only a capital differs, and says so', async () => {
  keepButtons('sorts()');
  const box = new Box({ 'sorts()': () => [say('done', 'Sorted.')] });
  open(box, [file('photo.jpg'), file('photo (2).jpg'), file('photo.jpg'), file('Photo.jpg')]);
  await press('sorts()');
  await screen.findByText(/Sorted\./u);
  expect(box.ran.map(({ files }) => files)).toEqual(Array.from({ length: 2 }, () => ['photo.jpg', 'photo (2).jpg', 'photo (3).jpg', 'Photo (4).jpg']));
  expect(screen.getByText(/“photo \(3\)\.jpg” and “Photo \(4\)\.jpg”/u)).toBeTruthy();
});

it('lets a program over files work on when another photo is opened, and looks at the files only once', async () => {
  keepButtons('works()');
  const box = new Box({ 'works()': () => 'waits' });
  open(box, [file('a.jpg')]);
  await press('works()');
  const { ends } = box;
  act(() => { useEditorStore.getState().setDocument(createBlankDocument(30, 30)); });
  await settle();
  expect(box.ends).toBe(ends);
  expect(box.ran.map(({ program }) => program)).toEqual(['await showGiven();', 'works()']);
  await press('Stop');
  expect(box.ends).toBe(ends + 1);
});

it('does not bring results of one photo back to another when it is stopped there', async () => {
  keepButtons('first()', 'works()');
  open(new Box({ 'first()': () => [say('done', 'Three lamps are lit.')], 'works()': () => 'waits' }));
  await press('first()');
  await screen.findByText('Three lamps are lit.');
  await press('works()');
  act(() => { useEditorStore.getState().setDocument(createBlankDocument(30, 30)); });
  await press('Stop');
  await settle();
  expect(screen.queryByText('Three lamps are lit.')).toBeNull();
});

it('says at once when there are too many files, before anything is sent', async () => {
  const box = new Box({});
  open(box, Array.from({ length: 1001 }, (_, at) => file(`${String(at)}.jpg`)));
  expect(await screen.findByText(/1,?000 files at most/u)).toBeTruthy();
  await settle();
  expect(box.ran).toEqual([]);
});

const layerMade: Said = { header: { say: 'result', at: 0, length: 4, result: { kind: 'layer', name: 'Price', left: 0, top: 0, width: 1, height: 1 } }, bytes: new Uint8Array([9, 9, 9, 255]) };
it('says neither “Done” nor offers a button when the new layers could not be put on the photo', async () => {
  keepButtons('adds()', 'other()');
  fake.opened = COPY.failed;
  open(new Box({ 'adds()': () => [layerMade, say('done', 'The price is on it.')] }));
  fireEvent.change(await screen.findByLabelText('Program'), { target: { value: 'adds(1)' } });
  fireEvent.change(screen.getByLabelText('Program'), { target: { value: 'adds()' } });
  localStorage.clear();
  await press('Run');
  await screen.findByText(COPY.failed);
  expect(screen.queryByText('The price is on it.')).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.keepButton })).toBeNull();
  expect(document.querySelector('[data-ask-live-places]')).toBeNull();
});

it('does not write “Done” over a refusal', async () => {
  keepButtons('no()');
  open(new Box({ 'no()': () => [say('refuse', 'These are not yours.')] }), Array.from({ length: 10 }, (_, at) => file(`${String(at)}.jpg`)));
  await press('no()');
  await screen.findByText('These are not yours.');
  expect(screen.queryByText('Done')).toBeNull();
});

it('counts a file as looked at when only its date and size were asked for', async () => {
  keepButtons('dates()');
  open(new Box({ 'dates()': () => [{ say: 'want', facts: 'a.csv' }, { say: 'want', file: 'b.csv' }, say('done', 'Both are from March.')] }), [file('a.csv'), file('b.csv')]);
  await press('dates()');
  await screen.findByText('Both are from March.');
  expect(screen.queryByText(/Not looked at/u)).toBeNull();
});

const made = (name: string): Said => ({ header: { say: 'result', at: 0, length: 1, result: { kind: 'file', name } }, bytes: new Uint8Array(1) });
const mistake: Said = { say: 'failed', detail: 'Error: no', line: null };
const list = (): string[] => [...document.querySelectorAll('ul[aria-label="Results"] li span')].map(one => one.textContent);

it('keeps what was finished when the box ends in the middle, and goes on with the others', async () => {
  keepButtons('works()');
  const box = new Box({ 'works()': files => (files.length > 1 ? [{ say: 'want', file: 'a.csv' }, made('a-new.csv'), { say: 'want', file: 'b.csv' }, { say: 'nonsense' }] : [{ say: 'want', file: 'b.csv' }, made('b-new.csv'), say('done', 'Done.')]) });
  // The box went away: nothing the program said is wrong.
  const step = box.step;
  box.step = () => step().then(answer => (answer.frame && (readBoxFrame(answer.frame).header as { say: string }).say === 'nonsense' ? { frame: null, failed: 'unavailable' as const } : answer));
  open(box, [file('a.csv'), file('b.csv')]);
  await press('works()');
  await screen.findByText(/One file was finished and is here/u);
  expect(list()).toEqual(['a-new.csv']);
  await press('Do the Other One');
  await waitFor(() => { expect(list()).toEqual(['a-new.csv', 'b-new.csv']); });
  await press('Save All');
  await screen.findByText('Saved in Downloads.');
  expect(saving.names).toEqual(['a-new.csv', 'b-new.csv']);
});

it('still names the file it left out when it has gone on with the others, and counts all files', async () => {
  keepButtons('works()');
  const box = new Box({ 'works()': files => [...files.flatMap(name => [{ say: 'want', file: name }, name === 'bad.csv' ? mistake : name === 'd.csv' && files.length === 3 && files[0] === 'a.csv' ? { say: 'nonsense' } : made(`${name}-new.csv`)]), say('done', 'Done.')] }), step = box.step;
  box.step = () => step().then(answer => (answer.frame && (readBoxFrame(answer.frame).header as { say: string }).say === 'nonsense' ? { frame: null, failed: 'unavailable' as const } : answer));
  open(box, ['a.csv', 'bad.csv', 'c.csv', 'd.csv'].map(file));
  await press('works()');
  await screen.findByText(/2 files were finished and are here/u);
  await press('Do the Other One');
  await screen.findByText(/^3 new files\./u);
  screen.getByText('Left out, because the program stops at it: bad.csv.');
});

it('names a file the program stops at, and does all the others', async () => {
  keepButtons('works()');
  open(new Box({ 'works()': files => [...files.flatMap(name => (name === 'bad.csv' ? [] : [{ say: 'want', file: name }, made(`new-${name}`)])), ...(files.includes('bad.csv') ? [{ say: 'want', file: 'bad.csv' }, mistake] : [say('done', 'All done.')])] }), ['a.csv', 'bad.csv', 'c.csv'].map(file));
  await press('works()');
  await screen.findByText(/the program stops at it: bad\.csv/u);
  expect(list()).toEqual(['new-a.csv', 'new-c.csv']);
});

it('leaves a mistake that stops the program at every file to the program', async () => {
  keepButtons('works()');
  const box = new Box({ 'works()': files => [{ say: 'want', file: files[0] }, mistake] });
  open(box, ['a.csv', 'b.csv', 'c.csv'].map(file));
  await press('works()');
  await screen.findByText(/The program has a mistake/u);
  expect(screen.queryByText(/the program stops at/u)).toBeNull();
  expect(box.ran.filter(({ program }) => program === 'works()').length).toBeLessThan(8);
});

it('shows what was finished when Stop is pressed, asks before Cancel throws it away, and offers it again when only the photo was closed', async () => {
  keepButtons('works()');
  const box = new Box({ 'works()': () => [{ say: 'want', file: 'a.csv' }, made('a-new.csv'), { say: 'want', file: 'b.csv' }] });
  const step = box.step;
  let halt: ((answer: Answer) => void) | null = null;
  box.step = () => ((box as unknown as { script: Said[] }).script.length === 0 ? new Promise<Answer>((resolve) => { halt = resolve; }) : step());
  open(box, [file('a.csv'), file('b.csv')]);
  await press('works()');
  await waitFor(() => { expect(halt).not.toBeNull(); });
  // Escape stops the work first; what is finished is shown, and the window stays.
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await screen.findByText(/One file was finished and is here/u);
  await press('Cancel');
  expect(screen.getByRole('alertdialog').textContent).toContain('One file is not saved yet.');
  await press('Go Back');
  cleanup();
  render(<ProgramBoxWindow />);
  await screen.findByText(/One file from before is not saved yet/u);
  await press('Cancel');
  await press('Save and Close');
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull(); });
  expect(saving.names).toEqual(['a-new.csv']);
  act(() => { useProgramBoxWindow.setState({ open: true }); });
  await screen.findByLabelText('Program');
  expect(screen.queryByText(/from before/u)).toBeNull();
});
