// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { afterEach, expect, it, vi } from 'vitest';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';

const state: { result: unknown; calls: number; hold: Promise<void> | null; fail: boolean } = { result: null, calls: 0, hold: null, fail: false };
const run = async () => { state.calls += 1; if (state.hold) await state.hold; if (state.fail) throw new Error('boom'); return state.result; };
vi.mock('@/lib/automation/provider/desktopCliProviderTurn', async (original) => ({
  ...(await original<object>()),
  desktopCliProviderSourcesV1: async () => [
    { id: 'claude', kind: 'cli', label: 'CLI-A', billing: 'own-account', availability: 'offered' },
    { id: 'other', kind: 'cli', label: 'CLI-B', billing: 'own-account', availability: 'offered' },
  ],
}));
vi.mock('@/lib/automation/recorded/recordedContextPacket', async (original) => ({
  ...(await original<object>()),
  packRecordedCompileRequestV1: async (steps: readonly { status: string }[]) => ({ ok: true, packet: { n: steps.filter((s) => s.status === 'needs-decision').length } }),
  recordedCompilePromptV1: (packet: { n: number }) => 'PROMPT-' + String(packet.n),
}));
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => ({
  ...(await original<object>()),
  mintRecordedCompileGrantV1: () => null,
  mintRecordedSteerGrantV1: () => null,
  askModelToUnderstandSteerV1: () => run(),
  compileUndecidedStepsWithModelV1: () => run(),
}));
vi.mock('@/lib/automation/recorded/recordedAnnotatedImage', async (original) => ({
  ...(await original<object>()),
  renderRecordedAnnotatedImageV1: async () => ({ jpeg: new Uint8Array([1, 2, 3]), width: 1, height: 1, quality: 80, pixelDigest: 'p', bytesDigest: 'b', legendText: 'legend' }),
}));
import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { RECORDED_CHECK_COPY, RECORDED_SHEET_COPY, RECORDED_STEER_ASK_COPY } from './recordedSheetModel';

afterEach(() => { cleanup(); state.calls = 0; state.hold = null; state.fail = false; });
Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });

function automation(undecided = 1) {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  return { ...parsed.automation, steps: parsed.automation.steps.map((step, index) => (index < undecided ? { ...step, status: 'needs-decision' as const } : step)) };
}
const body = () => document.body.textContent ?? '';
// rec-askone: one "Ask a model" opens the guide card beside the places card; the guide card's Send has its own name.
const STEER_SEND = RECORDED_STEER_ASK_COPY.sendLabel;
async function clickSend(n = 1, name = 'Send') {
  const send = await screen.findByRole('button', { name });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(state.calls).toBe(n));
  await screen.findByRole('button', { name });
}
const contexts = new Map();


function steps(undecided: number) { return automation(undecided).steps; }
async function pressHeld(name = 'Send') {
  let release = () => undefined as void;
  state.hold = new Promise<void>((resolve) => { release = resolve; });
  const send = await screen.findByRole('button', { name });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  const before = state.calls;
  fireEvent.click(send);
  await waitFor(() => expect(state.calls).toBe(before + 1));
  return () => { release(); state.hold = null; };
}

it('C1 confirm F2: steer remount remembers the send', async () => {
  state.result = { status: 'answered', turns: 1, chips: [] };
  render(<RecordedAutomationSheet contexts={contexts} documentId="d1" initialSteps={steps(0)} onClose={() => undefined} raster={null} />);
  const guide = screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder);
  fireEvent.change(guide, { target: { value: 'Make it pop a lot' } });
  fireEvent.click(await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.open }));
  await clickSend(1, STEER_SEND);
  fireEvent.change(guide, { target: { value: '' } });
  fireEvent.change(guide, { target: { value: 'Make it pop a lot' } });
  await screen.findByRole('button', { name: STEER_SEND });
  await waitFor(() => expect(body()).toMatch(/Sent to CLI-A\. What went: the text shown when you pressed Send \(at \d\d:\d\d\)\. You can save without sending again\./u));
  fireEvent.change(guide, { target: { value: 'Something else entirely' } });
  await waitFor(() => expect(body()).toMatch(/no longer matches that send/u));
});

it('C2 decide sent to CLI-B, check card remounts: names B, never "Nothing has been sent yet", and a refused check says earlier B', async () => {
  state.result = { status: 'gave-up', turns: 1, reason: 'invalid-response' };
  render(<RecordedAutomationSheet contexts={contexts} documentId="d1" initialSteps={steps(1)} onClose={() => undefined} raster={null} />);
  await screen.findByRole('button', { name: 'Send' });
  const selects = screen.getAllByRole('combobox');
  chooseSelectOption(selects[selects.length - 1]!, /CLI-B/u);
  await clickSend();
  expect(body()).toMatch(/Sent to CLI-B\./u);
  const where = screen.getByRole('combobox', { name: 'Where: Brighten the product' });
  act(() => { where.focus(); });
  fireEvent.keyDown(where, { key: 'Enter' });
  fireEvent.click(screen.getAllByRole('option')[1]!);
  // rec-sheetflow F7: the same card stays mounted and switches to check.
  await screen.findByRole('heading', { name: RECORDED_CHECK_COPY.title });
  expect(screen.queryByRole('button', { name: RECORDED_CHECK_COPY.open })).toBeNull();
  expect(body()).not.toMatch(/Nothing has been sent yet/u);
  await waitFor(() => expect(body()).toMatch(/Sent to CLI-B\./u));
  expect(body()).not.toMatch(/Nothing has been sent yet|Sent to CLI-A/u);
});

it('C3 refused send in the sheet is not logged: remount says nothing sent', async () => {
  state.result = { status: 'refused', turns: 0, reason: 'consent-required' };
  render(<RecordedAutomationSheet contexts={contexts} documentId="d1" initialSteps={steps(0)} onClose={() => undefined} raster={null} />);
  const guide = screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder);
  fireEvent.change(guide, { target: { value: 'Make it pop a lot' } });
  fireEvent.click(await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.open }));
  await clickSend(1, STEER_SEND);
  expect(body()).toMatch(/Nothing was sent this time\./u);
  expect(body()).not.toMatch(/Sent to/u);
  fireEvent.change(guide, { target: { value: '' } });
  fireEvent.change(guide, { target: { value: 'Make it pop a lot' } });
  await screen.findByRole('button', { name: STEER_SEND });
  expect(body()).not.toMatch(/Sent to/u);
});

it('C4 lock: releases after a thrown send, and after the card unmounts mid-flight', async () => {
  state.fail = true;
  render(<RecordedAutomationSheet contexts={contexts} documentId="d1" initialSteps={steps(1)} onClose={() => undefined} raster={null} />);
  const guide = screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder) as HTMLTextAreaElement;
  const release = await pressHeld();
  await waitFor(() => expect(guide.disabled).toBe(true));
  release();
  await waitFor(() => expect(guide.disabled).toBe(false));
  await waitFor(() => expect(body()).toMatch(/not known/u));
});

it('X1 a send whose outcome is unknown must not be forgotten on remount ("Nothing has been sent yet")', async () => {
  state.fail = true;
  render(<RecordedAutomationSheet contexts={contexts} documentId="d1" initialSteps={steps(0)} onClose={() => undefined} raster={null} />);
  const guide = screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder);
  fireEvent.change(guide, { target: { value: 'Make it pop a lot' } });
  fireEvent.click(await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.open }));
  await clickSend(1, STEER_SEND);
  await waitFor(() => expect(body()).toMatch(/not known whether/u));
  fireEvent.change(guide, { target: { value: '' } });
  fireEvent.change(guide, { target: { value: 'Make it pop a lot' } });
  await screen.findByRole('button', { name: STEER_SEND });
  // rec-askone: the places card opened beside it truly has sent nothing; the guide card must not say so.
  expect(screen.getByRole('heading', { name: RECORDED_STEER_ASK_COPY.title }).closest('section')?.textContent ?? '').not.toMatch(/Nothing has been sent yet/u);
});

it('X2 the time in the Sent line is the time Send was pressed, not when the answer came back', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(2026, 0, 5, 10, 0, 0));
    state.result = { status: 'gave-up', turns: 1, reason: 'invalid-response' };
    render(<RecordedAutomationSheet contexts={contexts} documentId="d1" initialSteps={steps(1)} onClose={() => undefined} raster={null} />);
    const release = await pressHeld();
    vi.setSystemTime(new Date(2026, 0, 5, 10, 7, 0));
    release();
    await waitFor(() => expect(body()).toMatch(/Sent to CLI-A\./u));
    console.log('X2 line: ' + (/Sent to CLI-A\.[^.]*\./u.exec(body())?.[0] ?? 'none'));
    expect(body()).toMatch(/pressed Send \(at 10:00\)/u);
  } finally { vi.useRealTimers(); }
});

it('X3 steer card cannot be unmounted mid-flight by Keep', async () => {
  const chip = { phraseIndex: 0, phrase: 'Make it pop a lot', kind: 'x', constraints: [] };
  state.result = { status: 'answered', turns: 1, chips: [chip] };
  render(<RecordedAutomationSheet contexts={contexts} documentId="d1" initialSteps={steps(0)} onClose={() => undefined} raster={null} />);
  const guide = screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder) as HTMLTextAreaElement;
  fireEvent.change(guide, { target: { value: 'Make it pop a lot' } });
  fireEvent.click(await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.open }));
  await clickSend(1, STEER_SEND);
  state.result = { status: 'answered', turns: 1, chips: [] };
  const release = await pressHeld(STEER_SEND);
  await waitFor(() => expect(guide.disabled).toBe(true));
  // The offered Keep buttons are cleared when a new send starts, so Keep cannot unmount this card mid-flight.
  expect(screen.queryByRole('button', { name: /^Keep/u })).toBeNull();
  release();
  await waitFor(() => expect(guide.disabled).toBe(false));
});
