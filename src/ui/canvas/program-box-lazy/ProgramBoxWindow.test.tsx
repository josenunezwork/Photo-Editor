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

import { ProgramBoxWindow } from './ProgramBoxWindow';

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
const file = (name: string): File => new File(['a'], name);
const wish = (): HTMLElement => screen.getByLabelText('What should happen?');
const press = async (name: RegExp | string): Promise<void> => { const button = await screen.findByRole('button', { name }); await waitFor(() => { expect(button.hasAttribute('disabled')).toBe(false); }); await act(async () => { fireEvent.click(button); await Promise.resolve(); }); };
function open(box: Box, files: readonly File[] = []): void {
  fake.port = box;
  render(<ProgramBoxWindow />);
  if (files.length > 0) fireEvent.change(document.querySelector('input[type=file]')!, { target: { files } });
}

beforeEach(() => {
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
