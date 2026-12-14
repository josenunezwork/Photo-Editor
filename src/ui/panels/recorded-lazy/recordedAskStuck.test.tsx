// @vitest-environment jsdom
// rec-askstuck (audit findings 2, 3 and 10): the Ask cards never stay stuck. Stop waiting ends a send whose model
// never answers, a double click sends once, a packing failure says so, the sent line is announced, and focus stays in
// the card when Stop waiting goes away. Every model here is a fake; nothing is sent anywhere.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedAskAiV1 } from '@/lib/automation/recorded/recordedModelCompile';
import { RECORDED_ASK_SEND_COPY } from '@/ui/panels/recorded-lazy/recordedSheetModel';

type Mode = 'hang' | 'hang-until-abort' | 'throw' | 'real';
const state = {
  mode: 'hang' as Mode,
  packRejects: false,
  calls: [] as Array<{ kind: 'compile' | 'steer'; resolve: (value: unknown) => void }>,
  ai: null as RecordedAskAiV1 | null,
};
const CLAUDE = { id: 'claude', kind: 'cli', label: 'Claude Code', billing: 'own-account', availability: 'offered' } as const;

vi.mock('@/ui/panels/recorded-lazy/useRecordedAskSources', () => ({
  useRecordedAskSourcesV1: () => ({ sources: [CLAUDE], ai: state.ai }),
}));
vi.mock('@/lib/automation/recorded/recordedContextPacket', async (original) => {
  const real = await original<typeof import('@/lib/automation/recorded/recordedContextPacket')>();
  return {
    ...real,
    packRecordedCompileRequestV1: async (...args: Parameters<typeof real.packRecordedCompileRequestV1>) => {
      if (state.packRejects) throw new Error('No hashing on this page.');
      return real.packRecordedCompileRequestV1(...args);
    },
  };
});
vi.mock('@/lib/automation/recorded/recordedModelCompile', async (original) => {
  const real = await original<typeof import('@/lib/automation/recorded/recordedModelCompile')>();
  const fake = (kind: 'compile' | 'steer') => (input: { signal?: AbortSignal }) => {
    if (state.mode === 'throw') return Promise.reject(new Error('unexpected bridge failure'));
    return new Promise((resolve) => {
      state.calls.push({ kind, resolve });
      if (state.mode === 'hang-until-abort') {
        input.signal?.addEventListener('abort', () => resolve({ status: 'gave-up', turns: 1, reason: 'cancelled' }));
      }
    });
  };
  return {
    ...real,
    compileUndecidedStepsWithModelV1: ((input: Parameters<typeof real.compileUndecidedStepsWithModelV1>[0]) =>
      state.mode === 'real' ? real.compileUndecidedStepsWithModelV1(input) : fake('compile')(input)) as typeof real.compileUndecidedStepsWithModelV1,
    askModelToUnderstandSteerV1: ((input: Parameters<typeof real.askModelToUnderstandSteerV1>[0]) =>
      state.mode === 'real' ? real.askModelToUnderstandSteerV1(input) : fake('steer')(input)) as typeof real.askModelToUnderstandSteerV1,
  };
});

import { RecordedAskModelCard } from '@/ui/panels/recorded-lazy/RecordedAskModelCard';
import { RecordedSteerAskCard } from '@/ui/panels/recorded-lazy/RecordedSteerAskCard';

beforeEach(() => {
  // Grants are minted only inside a live click; the test's clicks stand in for the person's.
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive: true } });
});
afterEach(() => {
  cleanup();
  state.mode = 'hang';
  state.packRejects = false;
  state.calls.length = 0;
  state.ai = null;
});

function automation() {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture invalid');
  return {
    ...parsed.automation,
    steps: parsed.automation.steps.map((step, index) => (index === 0 ? { ...step, status: 'needs-decision' as const } : step)),
  };
}

/** A model whose reply never comes back, even after it is told to stop. */
function hangingAi() {
  const runs: string[] = [];
  const cancels: string[] = [];
  const ai: RecordedAskAiV1 = {
    run: (request) => { runs.push(request.runId); return new Promise(() => undefined); },
    cancel: async (request) => { cancels.push(request.runId); return { ok: true, value: null }; },
  };
  return { ai, runs, cancels };
}

async function readySend() {
  const send = await screen.findByRole('button', { name: RECORDED_ASK_SEND_COPY.send });
  await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
  return send as HTMLButtonElement;
}

it('finding 2: Stop waiting ends a decide send whose model never answers, unlocks the sheet and still stops the run', async () => {
  state.mode = 'real';
  const fake = hangingAi();
  state.ai = fake.ai;
  const sending: boolean[] = [];
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} onSendingChange={(value) => sending.push(value)} />);
  fireEvent.click(await readySend());
  await waitFor(() => expect(fake.runs).toHaveLength(1));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel })); });
  await waitFor(() => expect(screen.queryByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel })).toBeNull(), { timeout: 500 });
  expect(sending).toEqual([true, false]);
  expect(fake.cancels).toEqual(fake.runs);
  expect(screen.getByRole('button', { name: RECORDED_ASK_SEND_COPY.send })).toBeTruthy();
});

it('finding 2: Stop waiting ends a steering send whose model never answers', async () => {
  state.mode = 'real';
  const fake = hangingAi();
  state.ai = fake.ai;
  const sending: boolean[] = [];
  render(<RecordedSteerAskCard automation={automation()} documentId="d1" onKeep={() => undefined} onSendingChange={(value) => sending.push(value)} phrases={['Make it pop']} />);
  fireEvent.click(await readySend());
  await waitFor(() => expect(fake.runs).toHaveLength(1));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel })); });
  await waitFor(() => expect(screen.queryByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel })).toBeNull(), { timeout: 500 });
  expect(sending).toEqual([true, false]);
  expect(fake.cancels).toEqual(fake.runs);
});

it('finding 3: a double click on the decide card sends once, and Send works again after it settles', async () => {
  const sending: boolean[] = [];
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} onSendingChange={(value) => sending.push(value)} />);
  const send = await readySend();
  act(() => { fireEvent.click(send); fireEvent.click(send); });
  expect(state.calls).toHaveLength(1);
  await act(async () => { state.calls[0]!.resolve({ status: 'gave-up', turns: 1, reason: 'invalid-response' }); });
  await waitFor(() => expect(sending).toEqual([true, false]));
  fireEvent.click(await readySend());
  expect(state.calls).toHaveLength(2);
});

it('finding 3: a double click on the steering card sends once', async () => {
  render(<RecordedSteerAskCard automation={automation()} documentId="d1" onKeep={() => undefined} phrases={['Make it pop']} />);
  const send = await readySend();
  act(() => { fireEvent.click(send); fireEvent.click(send); });
  expect(state.calls).toHaveLength(1);
});

it('finding 10a: a packing failure says the steps cannot be packed instead of leaving Send off with no reason', async () => {
  state.packRejects = true;
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} />);
  expect(await screen.findByText(RECORDED_ASK_SEND_COPY.packRefused)).toBeTruthy();
  expect((screen.getByRole('button', { name: RECORDED_ASK_SEND_COPY.send }) as HTMLButtonElement).disabled).toBe(true);
});

it('finding 10b: a send that fails without a result is announced in a live region', async () => {
  state.mode = 'throw';
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} />);
  fireEvent.click(await readySend());
  const note = await screen.findByText(/It is not known whether this reached/u);
  expect(note.closest('[role="status"]')).not.toBeNull();
});

it('finding 10c: pressing Stop waiting puts focus back on Send in both cards', async () => {
  state.mode = 'hang-until-abort';
  for (const card of [
    <RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" key="decide" onDecided={() => undefined} />,
    <RecordedSteerAskCard automation={automation()} documentId="d1" key="steer" onKeep={() => undefined} phrases={['Make it pop']} />,
  ]) {
    render(card);
    fireEvent.click(await readySend());
    const stop = await screen.findByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel });
    stop.focus();
    await act(async () => { fireEvent.click(stop); });
    await waitFor(() => expect(screen.queryByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: RECORDED_ASK_SEND_COPY.send }));
    cleanup();
  }
});

it('finding 10c: when the answer arrives while Stop waiting has focus, focus moves to Send, not the page', async () => {
  render(<RecordedAskModelCard automation={automation()} contexts={new Map()} documentId="d1" onDecided={() => undefined} />);
  fireEvent.click(await readySend());
  const stop = await screen.findByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel });
  stop.focus();
  await act(async () => { state.calls[0]!.resolve({ status: 'gave-up', turns: 1, reason: 'invalid-response' }); });
  await waitFor(() => expect(screen.queryByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel })).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole('button', { name: RECORDED_ASK_SEND_COPY.send }));
});

it('finding 2: the cards\' adapter gives up on a run the model never answers after its deadline plus the grace, and stops it', async () => {
  const { settlingAskAiV1, ASK_CLIENT_DEADLINE_GRACE_MS_V1 } = await import('@/ui/panels/recorded-lazy/RecordedSteerAskCard');
  vi.useFakeTimers();
  try {
    const fake = hangingAi();
    const ai = settlingAskAiV1(fake.ai);
    let reply: unknown = null;
    void ai.run({ runId: '3'.repeat(32), id: 'claude', prompt: 'p', timeoutMs: 1000 }).then((value) => { reply = value; });
    await vi.advanceTimersByTimeAsync(1000 + ASK_CLIENT_DEADLINE_GRACE_MS_V1 - 1);
    expect(reply).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(reply).toEqual({ ok: false, code: 'timeout' });
    expect(fake.cancels).toEqual(fake.runs);
  } finally {
    vi.useRealTimers();
  }
});
