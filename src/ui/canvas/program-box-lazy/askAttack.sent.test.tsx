// @vitest-environment jsdom
/** Attacks of lane askattack (29 December 2026): what leaves this Mac, against what the card over the button showed. Red until mended. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { packBoxFrame, readBoxFrame } from '@/lib/automation/programBox/programBox';
import type { Answer, ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const fake = vi.hoisted(() => ({ port: null as unknown, says: [] as string[], sent: [] as number[][] }));
vi.mock('@/lib/automation/program/programBoxPort', () => ({ programBoxPort: () => fake.port }));
vi.mock('@/lib/platform/host/platformHost', async (original) => { const own = await original<{ getPlatformHost: () => object }>(); return { ...own, getPlatformHost: () => ({ ...own.getPlatformHost(), ai: {} }) }; });
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({}) }));
// A “JPEG” here is the first byte of the picture, so that it can be told which photo it shows.
vi.mock('@/lib/export/encoderWorker', () => ({ encodeInWorker: ({ data }: { data: Uint8Array }) => Promise.resolve({ arrayBuffer: () => Promise.resolve(Uint8Array.of(data[0]!).buffer) }) }));
vi.mock('./programBoxDraft', async original => ({ ...await original<object>(), openProgramBoxDraft: () => Promise.resolve('The photo has changed. Run the program again.') }));
vi.mock('@/lib/automation/program/writeProgram', async original => ({
  ...await original<object>(), consentToWrite: () => ({}),
  programWriters: () => Promise.resolve([{ id: 'claude', label: 'Claude Code', kind: 'cli', billing: 'own-account', availability: 'offered' }]),
  askConnected: () => (_prompt: string, pictures: readonly { jpeg: Uint8Array }[]) => { fake.sent.push(pictures.map(({ jpeg }) => jpeg[0]!)); return Promise.resolve(`\`\`\`js\n${fake.says.shift() ?? 'ends()'}\n\`\`\``); },
}));

import { ProgramBoxWindow } from './ProgramBoxWindow';

const SHOWN_ON_THE_CARD = 11, ANOTHER_PHOTO = 99;
/** Which photo is on the canvas: its composite is all of one value. */
let onCanvas = SHOWN_ON_THE_CARD;
const answers = (header: object, bytes?: Uint8Array): Promise<Answer> => Promise.resolve({ frame: packBoxFrame(header, bytes), failed: null });

/** Does what the real box does with the three programs of this test; `during` happens while the first one works. */
const boxThat = (during: () => void): ProgramBoxPort => {
  let program = '', step = 0;
  const next = (given: Uint8Array): Promise<Answer> => {
    step += 1;
    if (program.startsWith('await showCameOut')) {
      const before = /before\/\d+\.png/u.exec(program)?.[0];
      if (step === 1) return answers({ say: 'want', file: before });
      return step === 2 ? answers({ say: 'result', at: 0, length: 4, result: { kind: 'picture', name: '1 .jpg', width: 1, height: 1, quality: 88 } }, given.slice(0, 4)) : answers({ say: 'done', printed: 'It covers the photo.' });
    }
    if (program !== 'paints()') return answers({ say: 'done', answer: { did: 'done', say: 'Painted.' } });
    if (step === 1) { during(); return answers({ say: 'result', at: 0, length: 4, result: { kind: 'layer', name: 'Paint', left: 0, top: 0, width: 1, height: 1, opacity: 1 } }, new Uint8Array(4)); }
    // Without “answer”: it only wants to look, as PAGE.md allows.
    return answers({ say: 'done' });
  };
  return { start: (frame) => { ({ program } = readBoxFrame(frame).header as { program: string }); step = 0; return next(new Uint8Array(4)); }, step: frame => next(readBoxFrame(frame).payload), end: () => undefined };
};
const press = async (name: string): Promise<void> => { const button = await screen.findByRole('button', { name }); await waitFor(() => { expect(button.hasAttribute('disabled')).toBe(false); }); await act(async () => { fireEvent.click(button); await Promise.resolve(); }); };

beforeEach(() => {
  Object.assign(fake, { says: [], sent: [] }); onCanvas = SHOWN_ON_THE_CARD;
  HTMLElement.prototype.checkVisibility = () => true;
  URL.createObjectURL = () => 'blob:none'; URL.revokeObjectURL = () => undefined;
  useEditorStore.setState({ resourceBridge: { captureCompositeSample: () => ({ width: 1, height: 1, data: new Uint8Array(4).fill(onCanvas) }) } as never });
  useEditorStore.getState().setDocument(createBlankDocument(20, 20));
  useProgramBoxWindow.setState({ open: true, wish: 'Paint the wall' });
});
afterEach(() => { cleanup(); useEditorStore.setState({ resourceBridge: null }); });

it('looks at the photo of the card when nothing happens in between (this one holds)', async () => {
  fake.port = boxThat(() => undefined); fake.says = ['paints()'];
  render(<ProgramBoxWindow />);
  await press('Send and Try');
  await waitFor(() => { expect(fake.sent).toHaveLength(2); });
  expect(fake.sent).toEqual([[SHOWN_ON_THE_CARD], [SHOWN_ON_THE_CARD, SHOWN_ON_THE_CARD]]);
});

// The person sends photo A, and turns to photo B while the program works. The app takes its small picture of “the open photo” only then.
it('never sends a picture of another photo that was opened while the program worked', async () => {
  fake.says = ['paints()'];
  fake.port = boxThat(() => { onCanvas = ANOTHER_PHOTO; useEditorStore.getState().setDocument(createBlankDocument(30, 30)); });
  render(<ProgramBoxWindow />);
  await press('Send and Try');
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
  expect(fake.sent.flat()).not.toContain(ANOTHER_PHOTO);
});
