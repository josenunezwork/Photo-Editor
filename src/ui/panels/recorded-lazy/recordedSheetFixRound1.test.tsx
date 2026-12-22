// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { RECORDED_REPLAY_DRAFT_COPY } from '@/lib/automation/recorded/useRecordedReplayDraft';

const calls: { compile: unknown[]; pack: unknown[]; mint: unknown[] } = { compile: [], pack: [], mint: [] };
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [{ id: 'claude', kind: 'cli', label: 'CLI', billing: 'own-account', availability: 'offered' }],
}));
vi.mock('@/lib/automation/recorded/recordedContextPacket', async (original) => ({
  ...(await original<object>()),
  packRecordedCompileRequestV1: async (_steps: unknown, _contexts: unknown, options: unknown) => { calls.pack.push(options); return { ok: true, packet: {} }; },
  recordedCompilePromptV1: () => 'PROMPT',
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: (input: unknown) => { calls.mint.push(input); return {}; },
  mintRecordedSteerGrantV1: () => ({}),
  askModelToUnderstandSteerV1: async (input: unknown) => { calls.compile.push(input); return { status: 'gave-up', turns: 1 }; },
  compileUndecidedStepsWithModelV1: async (input: unknown) => { calls.compile.push(input); return { status: 'gave-up', turns: 1, reason: 'no-answer' }; },
}));
vi.mock('@/lib/automation/recorded/recordedAnnotatedImage', async (original) => ({
  ...(await original<object>()),
  renderRecordedAnnotatedImageV1: async () => ({
    jpeg: new Uint8Array([0xff, 0xd8, 1, 2]), pixelDigest: 'pix', bytesDigest: 'bytes', width: 2, height: 2, quality: 70,
    crop: { x0: 0, y0: 0, x1: 1, y1: 1 }, legend: [], legendText: 'LEGEND',
  }),
}));
import { RecordedAskModelCard } from './RecordedAskModelCard';
import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { RecordedSteerAskCard } from './RecordedSteerAskCard';
import { RecordedTryOnPhotos } from './RecordedTryOnPhotos';
import { RECORDED_SHEET_COPY } from './recordedSheetModel';

// No footer Close button: the header X (and Escape) is the one way out, through the same discard step.
const HEADER_CLOSE = /^Close .* dialog$/u;

beforeEach(() => {
  calls.compile.length = 0; calls.pack.length = 0; calls.mint.length = 0;
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:picture');
  globalThis.URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

function automation() {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  return { ...parsed.automation, steps: parsed.automation.steps.map((step, index) => (index === 0 ? { ...step, status: 'needs-decision' as const } : step)) };
}

const NOTHING_SENT = /Nothing has been sent yet/u;

it('fix 1: the Ask card says nothing was sent only before a send; after one it says it was sent', async () => {
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} raster={null} />);
  const send = await screen.findByRole('button', { name: 'Send' });
  expect(document.body.textContent).toMatch(NOTHING_SENT);
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(calls.compile).toHaveLength(1));
  await screen.findByRole('button', { name: 'Send' });
  expect(document.body.textContent).not.toMatch(NOTHING_SENT);
  expect(document.body.textContent).toMatch(/Sent to CLI\./u);
});

it('fix 1: the steer Ask card says nothing was sent only before a send', async () => {
  render(<RecordedSteerAskCard automation={automation()} documentId="d1" onKeep={() => undefined} phrases={['make it pop']} />);
  const send = await screen.findByRole('button', { name: 'Send' });
  expect(document.body.textContent).toMatch(NOTHING_SENT);
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(calls.compile).toHaveLength(1));
  await screen.findByRole('button', { name: 'Send' });
  expect(document.body.textContent).not.toMatch(NOTHING_SENT);
  expect(document.body.textContent).toMatch(/Sent to CLI\./u);
});

function decidedSteps() {
  return automation().steps.map((step) => ({ ...step, status: 'decided' as const }));
}

it('note: a cancelled Save to File does not count as saved, so Close still asks', async () => {
  const picker = vi.fn(async () => { throw new DOMException('cancelled', 'AbortError'); });
  (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = picker;
  let closed = 0;
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={decidedSteps()} onClose={() => { closed += 1; }} raster={null} />);
  fireEvent.click(screen.getByRole('button', { name: RECORDED_SHEET_COPY.saveToFile }));
  await waitFor(() => expect(picker).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(document.body.textContent).not.toMatch(new RegExp(RECORDED_SHEET_COPY.fileSaved, 'u'));
  fireEvent.click(screen.getByRole('button', { name: HEADER_CLOSE }));
  expect(screen.getByText(RECORDED_SHEET_COPY.discardQuestion)).toBeTruthy();
  expect(closed).toBe(0);
  delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
});

it('note: a written Save to File counts as saved', async () => {
  const written: string[] = [];
  const picker = vi.fn(async () => ({ createWritable: async () => ({ write: async (text: string) => { written.push(text); }, close: async () => undefined }) }));
  (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = picker;
  let closed = 0;
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={decidedSteps()} onClose={() => { closed += 1; }} raster={null} />);
  fireEvent.click(screen.getByRole('button', { name: RECORDED_SHEET_COPY.saveToFile }));
  await waitFor(() => expect(document.body.textContent).toMatch(new RegExp(RECORDED_SHEET_COPY.fileSaved, 'u')));
  expect(written).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: HEADER_CLOSE }));
  expect(closed).toBe(1);
  delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
});

it('note: the Automation saved line clears once the automation changes after saving', async () => {
  window.localStorage.clear();
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={decidedSteps()} onClose={() => undefined} raster={null} />);
  fireEvent.click(screen.getByRole('button', { name: RECORDED_SHEET_COPY.save }));
  await waitFor(() => expect(document.body.textContent).toMatch(/Automation saved/u));
  const nameField = screen.getByDisplayValue(RECORDED_SHEET_COPY.defaultName);
  fireEvent.change(nameField, { target: { value: 'Renamed' } });
  await waitFor(() => expect(document.body.textContent).not.toMatch(/Automation saved/u));
});

it('note: Try on photos never hangs: a photo that never opens is reported unreadable and the card finishes', async () => {
  const decode = vi.fn(() => new Promise<never>(() => undefined));
  render(<RecordedTryOnPhotos automation={automation()} decode={decode} decodeTimeoutMs={20} />);
  const input = screen.getByLabelText(RECORDED_REPLAY_DRAFT_COPY.pick) as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([new Uint8Array(1)], 'a.png', { type: 'image/png' })] } });
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/could not be read/u));
  expect(document.body.textContent).not.toMatch(/Trying on/u);
});
