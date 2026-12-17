// @vitest-environment jsdom
// rec-askstuck (audit findings 2, 3 and 10): the Ask cards never stay stuck. Stop waiting ends a send whose model
// never answers, a double click sends once, a packing failure says so, the sent line is announced, and focus stays in
// the card when Stop waiting goes away. Every model here is a fake; nothing is sent anywhere.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { RecordedAskAiV1 } from '@/lib/automation/recorded/recordedModelCompile';
import { RECORDED_ASK_SEND_COPY } from '@/ui/panels/recorded-lazy/recordedSheetModel';

type Mode = 'hang' | 'hang-until-abort' | 'throw' | 'real';
const state = {
  mode: 'hang' as Mode,
  packRejects: false,
  packHold: null as Promise<void> | null,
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
      if (state.packHold) await state.packHold;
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
  state.packHold = null;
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

// Fix round 1 (review of rec-askstuck).
function eventAi() {
  const events: string[] = [];
  const ai: RecordedAskAiV1 = {
    run: (request) => { events.push('run:' + request.runId); return new Promise(() => undefined); },
    cancel: async (request) => { events.push('cancel:' + request.runId); return { ok: true, value: null }; },
  };
  return { ai, events };
}

it('review 1: the cards\' adapter starts the real run before a same-tick cancel reaches it', async () => {
  const { settlingAskAiV1 } = await import('@/ui/panels/recorded-lazy/RecordedSteerAskCard');
  const fake = eventAi();
  const ai = settlingAskAiV1(fake.ai);
  const runId = '4'.repeat(32);
  const pending = ai.run({ runId, id: 'claude', prompt: 'p', timeoutMs: 60_000 });
  await ai.cancel({ runId });
  expect(await pending).toEqual({ ok: false, code: 'cancelled' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(fake.events).toEqual(['run:' + runId, 'cancel:' + runId]);
});

it('review 1: closing the steering card in the same tick as Send cancels the run it started', async () => {
  state.mode = 'real';
  const fake = eventAi();
  state.ai = fake.ai;
  const view = render(<RecordedSteerAskCard automation={automation()} documentId="d1" onKeep={() => undefined} phrases={['Make it pop']} />);
  const send = await readySend();
  act(() => { fireEvent.click(send); view.unmount(); });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const runs = fake.events.filter((event) => event.startsWith('run:'));
  for (const run of runs) {
    const runId = run.slice(4);
    expect(fake.events.indexOf('cancel:' + runId)).toBeGreaterThan(fake.events.indexOf(run));
  }
});

it('review 3: the cards\' adapter refuses a second run with the same id and keeps the first cancellable', async () => {
  const { settlingAskAiV1 } = await import('@/ui/panels/recorded-lazy/RecordedSteerAskCard');
  const active = new Set<string>();
  const ai = settlingAskAiV1({
    run: (request) => {
      if (active.has(request.runId)) return Promise.resolve({ ok: false as const, code: 'exists' as const });
      active.add(request.runId);
      return new Promise(() => undefined);
    },
    cancel: async () => ({ ok: true, value: null }),
  });
  const runId = '6'.repeat(32);
  const first = ai.run({ runId, id: 'claude', prompt: 'first', timeoutMs: 60_000 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(await ai.run({ runId, id: 'claude', prompt: 'second', timeoutMs: 60_000 })).toEqual({ ok: false, code: 'exists' });
  await ai.cancel({ runId });
  const outcome = await Promise.race([first, new Promise((resolve) => setTimeout(() => resolve('stuck'), 100))]);
  expect(outcome).toEqual({ ok: false, code: 'cancelled' });
});

it('review 5: the cards\' adapter never ends a healthy turn at once for a timeout that is not a usable number', async () => {
  const { settlingAskAiV1 } = await import('@/ui/panels/recorded-lazy/RecordedSteerAskCard');
  const ai = settlingAskAiV1({
    run: async () => { await new Promise((resolve) => setTimeout(resolve, 15)); return { ok: true as const, value: { text: '{}' } }; },
    cancel: async () => ({ ok: true as const, value: null }),
  });
  for (const [index, timeoutMs] of [Number.NaN, Number.POSITIVE_INFINITY, 1e12].entries()) {
    expect(await ai.run({ runId: String(index).repeat(32), id: 'claude', prompt: 'p', timeoutMs })).toEqual({ ok: true, value: { text: '{}' } });
  }
});

it('review 4: an answer that re-packs the steps while Stop waiting has focus never leaves focus on a disabled Send', async () => {
  state.mode = 'real';
  let answer: ((text: string) => void) | null = null;
  state.ai = {
    run: () => new Promise((resolve) => { answer = (text) => resolve({ ok: true, value: { text } }); }),
    cancel: async () => ({ ok: true, value: null }),
  };
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture invalid');
  const first = parsed.automation.steps[0]!;
  const two = {
    ...parsed.automation,
    steps: [{ ...first, status: 'needs-decision' as const }, { ...first, id: 'brighten-2', say: 'Brighten again', status: 'needs-decision' as const }],
  };
  function Harness() {
    const [current, setCurrent] = useState<RecordedAutomationV1>(two);
    return <RecordedAskModelCard automation={current} contexts={new Map()} documentId="d1" onDecided={(update) => setCurrent((value) => ({ ...value, steps: update(value.steps) }))} />;
  }
  render(<Harness />);
  fireEvent.click(await readySend());
  const stop = await screen.findByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel });
  await waitFor(() => expect(answer).not.toBeNull());
  stop.focus();
  let releasePack: () => void = () => undefined;
  state.packHold = new Promise<void>((resolve) => { releasePack = resolve; });
  await act(async () => { answer!('{"answers":[{"stepId":"s1","choice":0}]}'); });
  await waitFor(() => expect(screen.queryByRole('button', { name: RECORDED_ASK_SEND_COPY.cancel })).toBeNull());
  const active = document.activeElement;
  releasePack();
  expect(active).not.toBe(document.body);
  expect(active instanceof HTMLButtonElement && active.disabled).toBe(false);
});
