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
import { RecordedAskModelCard } from './RecordedAskModelCard';
import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { RECORDED_CHECK_COPY, RECORDED_SHEET_COPY, RECORDED_STEER_ASK_COPY } from './recordedSheetModel';
import { RecordedSteerAskCard } from './RecordedSteerAskCard';

afterEach(() => { cleanup(); state.calls = 0; state.hold = null; state.fail = false; });
Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });

function automation(undecided = 1) {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  return { ...parsed.automation, steps: parsed.automation.steps.map((step, index) => (index < undecided ? { ...step, status: 'needs-decision' as const } : step)) };
}
const body = () => document.body.textContent ?? '';
async function clickSend(n = 1, name = 'Send') {
  const send = await screen.findByRole('button', { name });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(state.calls).toBe(n));
  await screen.findByRole('button', { name });
}
const contexts = new Map();

it('ask send history: sent to A, then B refused: says nothing this time, earlier A, no longer matches', async () => {
  state.result = { status: 'gave-up', turns: 1, reason: 'invalid-response' };
  render(<RecordedAskModelCard automation={automation()} contexts={contexts} documentId="d1" onDecided={() => undefined} raster={null} />);
  await clickSend();
  expect(body()).toMatch(/Sent to CLI-A\..*save without sending again/u);
  chooseSelectOption(screen.getByRole('combobox'), /CLI-B/u);
  state.result = { status: 'refused', turns: 0, reason: 'consent-required' };
  await clickSend(2);
  expect(body()).toMatch(/Nothing was sent this time\. Earlier: Sent to CLI-A\./u);
  expect(body()).not.toMatch(/CLI-B\./u);
  expect(body()).toMatch(/no longer matches/u);
});

it('ask send history: step edit after a send: no longer matches', async () => {
  state.result = { status: 'gave-up', turns: 1, reason: 'invalid-response' };
  const view = render(<RecordedAskModelCard automation={automation(1)} contexts={contexts} documentId="d1" onDecided={() => undefined} raster={null} />);
  await clickSend();
  view.rerender(<RecordedAskModelCard automation={automation(2)} contexts={contexts} documentId="d1" onDecided={() => undefined} raster={null} />);
  await waitFor(() => expect(body()).toMatch(/no longer matches/u));
});

it('ask send history: a throw says unknown, not sent and not nothing', async () => {
  state.fail = true;
  render(<RecordedSteerAskCard automation={automation()} documentId="d1" onKeep={() => undefined} phrases={['make it pop']} />);
  await clickSend();
  await waitFor(() => expect(body()).toMatch(/not known/u));
  expect(body()).not.toMatch(/Nothing|Sent to/u);
});

it('ask send history: picture sent, then steps edited (picture re-rendered same digest, text differs): no longer matches; cached after: earlier line keeps the picture', async () => {
  state.result = { status: 'gave-up', turns: 1, reason: 'invalid-response' };
  const view = render(<RecordedAskModelCard automation={automation(1)} contexts={contexts} documentId="d1" onDecided={() => undefined} raster={{} as never} />);
  fireEvent.click(await screen.findByRole('checkbox'));
  await screen.findByRole('img');
  await clickSend();
  expect(body()).toMatch(/the text and the picture/u);
  fireEvent.click(screen.getByRole('checkbox'));
  state.result = { status: 'cached', turns: 0, cacheKey: 'k', answer: { answers: [] }, constraints: [] };
  await clickSend(2);
  expect(body()).toMatch(/Nothing was sent this time\. Earlier: Sent to CLI-A\. What went: the text and the picture/u);
  expect(body()).toMatch(/no longer matches/u);
  view.unmount();
});

it('ask send history: while a send is in flight, editing the phrases must not claim the text now shown is what is leaving', async () => {
  let release = () => undefined as void;
  state.hold = new Promise<void>((resolve) => { release = resolve; });
  state.result = { status: 'answered', turns: 1, chips: [] };
  const view = render(<RecordedSteerAskCard automation={automation()} documentId="d1" onKeep={() => undefined} phrases={['make it pop']} />);
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(state.calls).toBe(1));
  view.rerender(<RecordedSteerAskCard automation={automation()} documentId="d1" onKeep={() => undefined} phrases={['my secret other phrase']} />);
  expect(document.querySelector('pre')?.textContent).toMatch(/my secret other phrase/u);
  const during = body();
  release();
  await screen.findByRole('button', { name: 'Send' });
  expect(during).not.toMatch(/the text shown is leaving/u);
});

it('ask send history: sheet: after a steer ask was sent, clearing and retyping the guide must not say nothing has been sent yet', async () => {
  state.result = { status: 'answered', turns: 1, chips: [] };
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture');
  render(<RecordedAutomationSheet contexts={contexts} documentId="d1" initialSteps={parsed.automation.steps} onClose={() => undefined} raster={null} />);
  const guide = screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder);
  fireEvent.change(guide, { target: { value: 'Boost colour on the whole photo' } });
  fireEvent.click(await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.open }));
  await clickSend(1, RECORDED_STEER_ASK_COPY.sendLabel);
  expect(body()).toMatch(/Sent to CLI-A\./u);
  fireEvent.change(guide, { target: { value: '' } });
  fireEvent.change(guide, { target: { value: 'Make it pop a lot' } });
  await screen.findByRole('button', { name: RECORDED_STEER_ASK_COPY.sendLabel });
  // rec-askone: the places card opened beside it truly has sent nothing; the guide card must not say so.
  expect(screen.getByRole('heading', { name: RECORDED_STEER_ASK_COPY.title }).closest('section')?.textContent ?? '').not.toMatch(/Nothing has been sent yet/u);
});

function sheetAutomationSteps(undecided: number) {
  return automation(undecided).steps;
}

it('ask send history: after a decide send left, the card switching from decide to check still says it was sent', async () => {
  state.result = { status: 'gave-up', turns: 1, reason: 'invalid-response' };
  render(<RecordedAutomationSheet contexts={contexts} documentId="d1" initialSteps={sheetAutomationSteps(1)} onClose={() => undefined} raster={null} />);
  await clickSend();
  expect(body()).toMatch(/Sent to CLI-A\./u);
  const where = screen.getByRole('combobox', { name: 'Where: Brighten the product' });
  act(() => { where.focus(); });
  fireEvent.keyDown(where, { key: 'Enter' });
  fireEvent.click(screen.getAllByRole('option')[1]!);
  // rec-sheetflow F7: one card stays mounted across decide → check (no second card, no link to open one).
  await screen.findByRole('heading', { name: RECORDED_CHECK_COPY.title });
  expect(screen.queryByRole('button', { name: RECORDED_CHECK_COPY.open })).toBeNull();
  expect(body()).not.toMatch(/Nothing has been sent yet/u);
  expect(body()).toMatch(/Sent to CLI-A\./u);
});

it('ask send history: while a send is in flight the guide, steps and name of what is sent are locked, with a reason', async () => {
  let release = () => undefined as void;
  state.hold = new Promise<void>((resolve) => { release = resolve; });
  state.result = { status: 'gave-up', turns: 1, reason: 'invalid-response' };
  render(<RecordedAutomationSheet contexts={contexts} documentId="d1" initialSteps={sheetAutomationSteps(1)} onClose={() => undefined} raster={null} />);
  const send = await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(state.calls).toBe(1));
  const guide = screen.getByPlaceholderText(RECORDED_SHEET_COPY.guidePlaceholder) as HTMLTextAreaElement;
  await waitFor(() => expect(guide.disabled).toBe(true));
  expect(screen.getByRole('combobox', { name: 'Where: Brighten the product' }).getAttribute('aria-disabled')).toBe('true');
  expect((screen.getByRole('button', { name: RECORDED_SHEET_COPY.deleteStep + ': Brighten the product' }) as HTMLButtonElement).disabled).toBe(true);
  expect(body()).toContain(RECORDED_SHEET_COPY.lockedWhileSending);
  release();
  await screen.findByRole('button', { name: 'Send' });
  await waitFor(() => expect(guide.disabled).toBe(false));
});
