// @vitest-environment jsdom
/** Attacks of lane askattack (29 December 2026): a person's work in the Ask window, with another photo, a full disk or a closed window in between. Red until mended. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { packBoxFrame, readBoxFrame } from '@/lib/automation/programBox/programBox';
import type { Answer, ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const fake = vi.hoisted(() => ({ port: null as unknown, says: [] as string[], sent: [] as string[], opened: null as unknown, asked: 0, saved: [] as string[], full: new Set<string>() }));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => fake.port }));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({}) }));
vi.mock('@/lib/export/encoderWorker', () => ({ encodeInWorker: () => Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)) }) }));
vi.mock('@/lib/export/saveToDownloads', () => ({ saveToDownloads: (_blob: Blob, name: string) => { if (fake.full.has(name)) return Promise.reject(new Error(`“${name}” could not be written to Downloads.`)); fake.saved.push(name); return Promise.resolve(); } }));
vi.mock('./programBoxDraft', async original => ({ ...await original<object>(), openProgramBoxDraft: () => { fake.asked += 1; return Promise.resolve(fake.opened); } }));
vi.mock('./programBoxResults', async original => ({ ...await original<object>(), readForProgram: () => Promise.resolve({ width: 1, height: 1, data: new Uint8Array(4) }) }));
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), consentToWrite: () => ({}),
  programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  askConnected: () => (prompt: string) => { fake.sent.push(prompt); return Promise.resolve(`\`\`\`js\n${fake.says.shift() ?? ''}\n\`\`\``); },
}));

import { ProgramBoxWindow } from './ProgramBoxWindow';

type Said = Record<string, unknown> | { readonly header: Record<string, unknown>; readonly bytes: Uint8Array };
class Box implements ProgramBoxPort {
  private script: Said[] = [];
  constructor(private readonly programs: Readonly<Record<string, readonly Said[]>>) {}
  start = (frame: Uint8Array): Promise<Answer> => { this.script = [...this.programs[(readBoxFrame(frame).header as { program: string }).program] ?? [{ say: 'done', printed: 'seen' }]]; return this.step(); };
  step = (): Promise<Answer> => { const next = this.script.shift()!; return Promise.resolve({ frame: 'header' in next ? packBoxFrame(next.header as object, next.bytes as Uint8Array) : packBoxFrame(next), failed: null }); };
  end = (): void => undefined;
}
const say = (did: string, words: string): Said => ({ say: 'done', answer: { did, say: words, value: null } });
const list = (name: string): Said => ({ header: { say: 'result', at: 0, length: 1, result: { kind: 'file', name } }, bytes: new Uint8Array(1) });
const layer: Said = { header: { say: 'result', at: 0, length: 4, result: { kind: 'layer', name: 'Paid', left: 0, top: 0, width: 1, height: 1, opacity: 1 } }, bytes: new Uint8Array(4) };
const file = (name: string): File => new File(['a'], name);
const settle = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 10); }); });
const press = async (name: RegExp | string): Promise<void> => { const button = await screen.findByRole('button', { name }); await waitFor(() => { expect(button.hasAttribute('disabled')).toBe(false); }); await act(async () => { fireEvent.click(button); await Promise.resolve(); }); };
const choose = (...names: string[]): void => { fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: names.map(file) } }); };
const keepButton = (program: string): void => { localStorage.setItem('gimpshop:program-buttons-v1', JSON.stringify([{ id: program, name: program, program }])); };
const open = (box: Box): void => { fake.port = box; render(<ProgramBoxWindow />); };
const isOpen = (): boolean => screen.queryByLabelText('What should happen?') !== null;

beforeEach(() => {
  localStorage.clear();
  Object.assign(fake, { says: [], sent: [], opened: null, asked: 0, saved: [], full: new Set() });
  vi.stubGlobal('createImageBitmap', () => new Promise(() => undefined));
  HTMLElement.prototype.checkVisibility = () => true;
  URL.createObjectURL = () => 'blob:none'; URL.revokeObjectURL = () => undefined;
  useEditorStore.getState().setDocument(createBlankDocument(20, 20));
  useProgramBoxWindow.setState({ open: true, wish: 'Mark the odd one' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// “Which one?” “The left lamp.” Then another photo, the same words: the left lamp goes along, and the program looks for it there.
it('does not send an answer about these files along with a wish about other files', async () => {
  open(new Box({ 'asks()': [say('ask', 'Which column?')], 'marks()': [say('done', 'Marked.')] }));
  choose('a.csv', 'b.csv');
  fake.says = ['asks()', 'marks()', 'marks()'];
  await press('Send and Try');
  fireEvent.change(await screen.findByLabelText('Your answer'), { target: { value: 'The price of the oak box' } });
  await press('Send Answer and Try');
  await screen.findByText('Marked.');
  choose('other.csv');
  await press('Send and Try');
  await waitFor(() => { expect(fake.sent).toHaveLength(3); });
  expect(fake.sent[2]).not.toContain('The price of the oak box');
});

const draftOf = (): object => ({ document: useEditorStore.getState().document, show: () => undefined, keep: () => null, drop: () => undefined });

it('does not send an answer about one open photo along with the same wish about the next', async () => {
  open(new Box({ 'asks()': [say('ask', 'Which lamp?')], 'marks()': [layer, say('done', 'Marked.')] }));
  fake.says = ['asks()', 'marks()', 'marks()']; fake.opened = draftOf();
  await press('Send and Try');
  fireEvent.change(await screen.findByLabelText('Your answer'), { target: { value: 'The left one' } });
  await press('Send Answer and Try');
  await screen.findByText('Marked.');
  act(() => { useEditorStore.getState().setDocument(createBlankDocument(30, 30)); });
  await settle();
  await press('Send and Try');
  await waitFor(() => { expect(fake.sent).toHaveLength(3); });
  expect(fake.sent[2]).not.toContain('The left one');
});

it('does not go on asking about the photo before when another one is open', async () => {
  open(new Box({ 'asks()': [say('ask', 'Which lamp?')] }));
  fake.says = ['asks()'];
  await press('Send and Try');
  await screen.findByLabelText('Your answer');
  act(() => { useEditorStore.getState().setDocument(createBlankDocument(30, 30)); });
  await settle();
  expect(screen.queryByLabelText('Your answer')).toBeNull();
});

it('does not save the first files a second time when the disk was full at the third', async () => {
  keepButton('makes()');
  open(new Box({ 'makes()': [list('1.csv'), list('2.csv'), list('3.csv'), list('4.csv'), say('done', 'Four lists.')] }));
  choose('a.csv');
  await press('makes()');
  fake.full.add('3.csv');
  await press('Save All');
  await screen.findByText(/3\.csv” could not be written/u);
  fake.full.clear();
  await press('Save All');
  await screen.findByText(/Saved in Downloads/u);
  expect(fake.saved).toEqual(['1.csv', '2.csv', '3.csv', '4.csv']);
});

it('does not throw files away without a word when the new layer is kept', async () => {
  keepButton('makes()');
  open(new Box({ 'makes()': [layer, list('prices.csv'), say('done', 'A new layer and a list.')] }));
  fake.opened = draftOf();
  await press('makes()');
  await screen.findByText('Not saved yet.');
  await press('Keep');
  await settle();
  expect(isOpen() || fake.saved.includes('prices.csv')).toBe(true);
});

it('does not throw files away without a word when the window is closed', async () => {
  keepButton('makes()');
  open(new Box({ 'makes()': [list('1.csv'), list('2.csv'), say('done', 'Two lists.')] }));
  choose('a.csv');
  await press('makes()');
  await screen.findByText('Not saved yet.');
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await settle();
  expect(isOpen() || screen.queryByRole('alertdialog') !== null || fake.saved.length === 2).toBe(true);
});

it('puts nothing on the open photo when a program was handed files', async () => {
  keepButton('makes()');
  open(new Box({ 'makes()': [layer, say('done', 'Your list is sorted.')] }));
  choose('a.csv');
  await press('makes()');
  await settle();
  expect(fake.asked).toBe(0);
});
