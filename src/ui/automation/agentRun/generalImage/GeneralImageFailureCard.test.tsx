// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskTerminalReason, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import * as exportFiles from '@/lib/export/encode';
import { GeneralImageFailureCard } from './GeneralImageFailureCard';
import { ENGINE_FAILURE_COPY } from './engineProblemFixCopy';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as COPY } from './generalImageFailureCardCopy';
import { generalImageAttentionSentence, generalImageFailureHelp } from './generalImageFailureHelp';
import { GENERAL_IMAGE_FAILURE_CAUSE_COPY, GENERAL_IMAGE_RECOVERY_COPY as RECOVERY_COPY } from './generalImageRecoveryCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function makeView(overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView {
  return {
    taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: false, canProceed: false,
    transitionPending: false, phase: 'failed', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null,
    activeRequest: null, startedAt: 1_000, deadlineAt: 61_000, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0,
    goal: 'Remove the sticker', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null,
    attempts: [], noProgressStreak: 0, question: null, summary: 'RAW_MODEL_SUMMARY', unmet: [], experiments: 0, inspections: 0,
    modelCalls: 1, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000, modelReceipts: [],
    error: 'RAW_PROVIDER_TRACE: gpt-9 internal 500', ...overrides,
  };
}

const view = makeView({ phase: 'partial' });

function card() {
  return render(<GeneralImageFailureCard view={view} sentence="I couldn’t complete every part of the edit." help={null} disabled={false}
    retryDisabled={false} retryDisclosure={null} retryHold={null} retryBlockedReason={null}
    onRetry={vi.fn()} onTryOnDevice={vi.fn()} onNewRequest={vi.fn()} onKeepAndFinish={vi.fn()} />);
}

/** Renders the card the way the panel does: the help's sentence, else the closed attention sentence. */
function renderStopped(stopped: GeneralImageTaskView, canRetry = true) {
  const help = generalImageFailureHelp(stopped, { selected: null, canRetry, canRetryExpired: false, canTryOnDevice: true });
  render(<GeneralImageFailureCard view={stopped} sentence={help?.sentence ?? generalImageAttentionSentence(stopped, null)} help={help} disabled={false}
    retryDisabled={false} retryDisclosure={null} retryHold={null} retryBlockedReason={null}
    onRetry={vi.fn()} onTryOnDevice={vi.fn()} onNewRequest={vi.fn()} />);
  // An engine failure is the one engine card; every other stop keeps the request panel's own card.
  return screen.queryByRole('region', { name: COPY.title }) ?? screen.getByRole('region', { name: ENGINE_FAILURE_COPY.title });
}

const MODEL_NAMES = /\b(gpt|gemini|claude|openai|anthropic|hydrogen|nano banana|sol|neon|carbon|opus|sonnet)\b/iu;
/** A list of causes: "a, b or c" / "a, b and c". */
const CAUSE_LIST = /,[^.;]*\b(or|and)\b/u;
const reasons = Object.keys(GENERAL_IMAGE_FAILURE_CAUSE_COPY) as GeneralImageTaskTerminalReason[];

describe('a stopped request reads one headline, the reassurance where it is true, and one primary action', () => {
  it.each([...reasons, null] as const)('for the closed reason %s', reason => {
    const region = renderStopped(makeView({ terminalReason: reason }));
    if (reason === 'expired') {
      // Ran out of time is an engine failure: its own sentence, the reassurance and Try Again.
      expect(region.getAttribute('data-engine-failure-card')).toBe('timed-out');
      expect(region.textContent).toContain(ENGINE_FAILURE_COPY.timedOut);
      expect(region.textContent).toContain(ENGINE_FAILURE_COPY.unchanged);
      expect(region.querySelector('[data-engine-failure-primary]')?.textContent).toBe('Try Again');
      return;
    }
    const headlines = region.querySelectorAll('[data-general-image-attention="true"]');
    expect(headlines).toHaveLength(1);
    const first = headlines[0]!.textContent ?? '';
    expect(first).not.toMatch(/internal/iu);
    expect(first).not.toMatch(MODEL_NAMES);
    expect(first).not.toMatch(CAUSE_LIST);
    expect(first).not.toContain('RAW_');
    // Nothing was kept and no candidate exists, so the photo is untouched, except when the person changed it underneath.
    const reassurance = region.querySelector('[data-general-image-failure-reassurance="true"]');
    if (reason === 'source-changed') expect(reassurance).toBeNull();
    else expect(reassurance?.textContent).toBe(RECOVERY_COPY.reassurance.unchanged);
    const primary = [...region.querySelectorAll('button')].filter(button => button.className.includes('bg-ask-action'));
    expect(primary).toHaveLength(1);
    expect(primary[0]!.className).toMatch(/\bmin-h-7\b/u);
    expect(primary[0]!.className).toContain('[@media(pointer:coarse)]:min-h-11');
    expect(primary[0]!.closest('details')).toBeNull();
  });

  it('says the draft is still here instead when one is showing, and promises nothing after kept steps or a doubtful Keep', () => {
    const draft = { id: 'c-1', hardChecks: 'failed', review: 'rejected' } as unknown as GeneralImageCandidate;
    let region = renderStopped(makeView({ phase: 'partial', modelRefusalCause: 'provider-unavailable', candidates: [draft], selectedCandidateId: 'c-1' }));
    expect(region.querySelector('[data-general-image-failure-reassurance="true"]')?.textContent).toBe(RECOVERY_COPY.reassurance.draft);
    cleanup();
    region = renderStopped(makeView({ terminalReason: 'internal', candidates: [draft], selectedCandidateId: 'c-1' }));
    expect(region.querySelector('[data-general-image-failure-reassurance="true"]')).toBeNull();
    cleanup();
    region = renderStopped(makeView({ terminalReason: 'provider-unavailable', steps: [{} as GeneralImageTaskView['steps'][number]] }));
    expect(region.querySelector('[data-general-image-failure-reassurance="true"]')).toBeNull();
  });

  it('says one plain sentence for an internal end, never a refusal cause or ledger state left from an earlier stop', () => {
    // A request that ended partial on a refused turn, then failed its Keep check: the Keep failure is internal.
    for (const stale of [{ modelRefusalCause: 'provider-quota' }, { modelRefusalCause: 'turn-deadline' }, { ledgerState: 'unreadable' }] as const) {
      const said = renderStopped(makeView({ terminalReason: 'internal', ...stale })).querySelector('[data-general-image-attention]')?.textContent;
      expect(said).toBe(GENERAL_IMAGE_FAILURE_CAUSE_COPY.internal);
      cleanup();
    }
  });

  it('keeps the neutral bordered surface through ordinary spend, and the warning surface only when the photo is in question', () => {
    renderStopped(makeView({ terminalReason: 'provider-unavailable', modelCostMicros: 12_000, imageCostMicros: 40_000 }));
    let region = screen.getByRole('region', { name: COPY.title });
    expect(region.className).not.toMatch(/warn|danger/u);
    expect(region.className).toContain('bg-panel-raised');
    expect(region.className).not.toContain('border-border');
    cleanup();
    region = renderStopped(makeView({ terminalReason: 'source-changed' }));
    expect(region.className).toContain('bg-warn-surface');
  });
});

describe('the mark of the kind of stop sits beside the headline', () => {
  it('draws the engine problem\'s own mark beside the engine card\'s one sentence and its one primary action', () => {
    const region = renderStopped(makeView({ terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-unavailable', engineProblem: { kind: 'sandbox-down' } }));
    const marks = region.querySelectorAll('[data-engine-state-mark]');
    expect(marks).toHaveLength(1);
    const mark = marks[0]!;
    expect(mark.getAttribute('data-engine-state-mark')).toBe('sandbox');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.getAttribute('class')).toContain('text-secondary');
    const headline = within(region).getByRole('status');
    expect(headline.textContent).toBe(ENGINE_FAILURE_COPY.sandbox);
    expect(headline.parentElement!.className).toContain('grid-cols-[20px_1fr]');
    expect(region.querySelectorAll('[data-engine-failure-primary]')).toHaveLength(1);
    expect(region.querySelector('[data-engine-failure-primary]')!.textContent).toBe('Fix in Image Engine…');
  });

  it.each([
    [{ terminalReason: 'provider-unavailable', engineProblem: { kind: 'cli-signed-out' } }, 'signed-out'],
    [{ terminalReason: 'provider-unavailable', engineProblem: { kind: 'usage-limit' } }, 'usage-limit'],
    [{ terminalReason: 'provider-unavailable', engineProblem: { kind: 'offline' } }, 'offline'],
    [{ terminalReason: 'expired' }, 'timed-out'],
    [{ terminalReason: 'internal', engineProblem: { kind: 'offline' } }, 'unknown'],
  ] as const)('for %j it is %s', (overrides, kind) => {
    expect(renderStopped(makeView(overrides)).querySelector('[data-engine-state-mark]')?.getAttribute('data-engine-state-mark')).toBe(kind);
  });

  it('never offers Try Again for a usage limit; with no known reset the engine door is the one way forward', () => {
    const unknown = renderStopped(makeView({ terminalReason: 'provider-unavailable', engineProblem: { kind: 'usage-limit' } }));
    expect(unknown.textContent).toContain(ENGINE_FAILURE_COPY.limitUnknown);
    expect(within(unknown).queryByRole('button', { name: 'Try Again' })).toBeNull();
    expect(unknown.querySelector('[data-engine-failure-primary]')!.textContent).toBe('Image Engine…');
  });

  it('keeps the tone attribute, takes the warning colour only on the warning surface, and is never red', () => {
    const sentenceOnly = (stopped: GeneralImageTaskView) => render(<GeneralImageFailureCard part="sentence" view={stopped} sentence="It stopped." help={null} disabled={false}
      retryDisabled={false} retryDisclosure={null} retryHold={null} retryBlockedReason={null} onRetry={vi.fn()} onTryOnDevice={vi.fn()} onNewRequest={vi.fn()} />)
      .container.querySelector<HTMLElement>('[data-general-image-failure-sentence="true"]')!;
    const warn = sentenceOnly(makeView({ terminalReason: 'source-changed' }));
    expect(warn.getAttribute('data-general-image-failure-tone')).toBe('warn');
    expect(warn.querySelector('[data-engine-state-mark]')!.getAttribute('class')).toContain('text-warn');
    cleanup();
    const calm = sentenceOnly(makeView({ terminalReason: 'provider-unavailable' }));
    expect(calm.getAttribute('data-general-image-failure-tone')).not.toBe('warn');
    expect(calm.querySelector('[data-engine-state-mark]')!.getAttribute('class')).toContain('text-secondary');
    expect(calm.innerHTML).not.toMatch(/danger/u);
  });

  it('shows no mark in the actions half, and ends the card on its action row with the support disclosure at the far end', () => {
    const { container } = render(<GeneralImageFailureCard part="actions" view={view} sentence="It stopped." help={null} disabled={false}
      retryDisabled={false} retryDisclosure={null} retryHold={null} retryBlockedReason={null} onRetry={vi.fn()} onTryOnDevice={vi.fn()} onNewRequest={vi.fn()} />);
    expect(container.querySelector('[data-engine-state-mark]')).toBeNull();
    cleanup();
    const region = renderStopped(makeView({ terminalReason: 'provider-unavailable' }));
    const row = region.lastElementChild!;
    expect(row.getAttribute('data-general-image-failure-actions')).toBe('true');
    const disclosure = row.querySelector('[data-general-image-diagnostic-disclosure="true"]')!;
    expect(disclosure.parentElement).toBe(row);
    expect(row.lastElementChild).toBe(disclosure);
    expect(disclosure.className).toContain('ml-auto');
    expect(row.querySelector('[data-general-image-failure-action]')).not.toBeNull();
  });
});

it('never offers Download Diagnostic as a next step: it waits in a closed disclosure', () => {
  const save = vi.spyOn(exportFiles, 'saveTextFile').mockImplementation(() => {});
  card();
  const recovery = screen.getByRole('region', { name: COPY.title });
  expect(within(recovery).getByRole('status').closest('details')).toBeNull();
  for (const label of [COPY.keepAndHeal, COPY.keepAndClone]) expect(within(recovery).getByRole('button', { name: label }).closest('details')).toBeNull();
  const disclosure = recovery.querySelector<HTMLDetailsElement>('[data-general-image-diagnostic-disclosure="true"]')!;
  expect(disclosure.open).toBe(false);
  fireEvent.click(disclosure.querySelector('summary')!);
  expect(disclosure.open).toBe(true);
  const download = within(disclosure).getByRole('button', { name: COPY.download });
  fireEvent.click(download);
  expect(save).toHaveBeenCalledTimes(1);
});

it.each([['try-again', 'retry'], ['try-on-device', 'onDevice'], ['new-request', 'spark']] as const)('leads the %s action with its %s glyph and keeps the label as the accessible name', (action, glyph) => {
  const help = { action, actionLabel: `Label ${action}`, sentence: 'It stopped.' } as unknown as NonNullable<ReturnType<typeof generalImageFailureHelp>>;
  render(<GeneralImageFailureCard view={view} sentence="It stopped." help={help} disabled={false}
    retryDisabled={false} retryDisclosure={null} retryHold={null} retryBlockedReason={null} onRetry={vi.fn()} onTryOnDevice={vi.fn()} onNewRequest={vi.fn()} />);
  const button = screen.getByRole('button', { name: help.actionLabel });
  expect(button.hasAttribute('data-general-image-failure-action')).toBe(true);
  expect(button.querySelector(`[data-ask-glyph="${glyph}"]`)).not.toBeNull();
});

describe('an engine failure is one card with one thing to press', () => {
  function renderEngine(stopped: GeneralImageTaskView, handlers: Partial<Record<'onRetry' | 'onTryOnDevice' | 'onNewRequest' | 'onOpenEngineDoor', () => void>> = {}) {
    const help = generalImageFailureHelp(stopped, { selected: null, canRetry: true, canRetryExpired: false, canTryOnDevice: true });
    const part = (which: 'sentence' | 'actions') => <GeneralImageFailureCard part={which} view={stopped} sentence={help?.sentence ?? ''} help={help} disabled={false}
      retryDisabled={false} retryDisclosure={null} retryHold={null} retryBlockedReason={null} canTryOnDevice
      onRetry={handlers.onRetry ?? vi.fn()} onTryOnDevice={handlers.onTryOnDevice ?? vi.fn()} onNewRequest={handlers.onNewRequest ?? vi.fn()} onOpenEngineDoor={handlers.onOpenEngineDoor} />;
    return render(<>{part('sentence')}{part('actions')}</>);
  }
  const limited = (until: number) => makeView({ terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-quota', engineProblem: { kind: 'usage-limit', tool: 'claude-cli', until } });

  it('does not call Send Again when the reset time passes, only on a click', () => {
    vi.useFakeTimers();
    try {
      const now = Date.now();
      const onRetry = vi.fn();
      renderEngine(limited(now + 47 * 60_000), { onRetry });
      const send = screen.getByRole('button', { name: 'Send Again' });
      expect(send.getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByText('Back in 47 min')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Try Again' })).toBeNull();
      fireEvent.click(send);
      expect(onRetry).not.toHaveBeenCalled();
      // The card wakes on the clock's 30-second marks; each wake schedules the next once React has committed.
      for (let tick = 0; tick < 100; tick += 1) act(() => { vi.advanceTimersByTime(30_000); });
      expect(screen.getByText(ENGINE_FAILURE_COPY.back)).toBeTruthy();
      expect(onRetry).not.toHaveBeenCalled();
      const ready = screen.getByRole('button', { name: 'Send Again' });
      expect(ready.getAttribute('aria-disabled')).toBeNull();
      fireEvent.click(ready);
      expect(onRetry).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers Do it on this device as the quiet second action of a usage limit', () => {
    const onTryOnDevice = vi.fn();
    renderEngine(limited(Date.now() + 60 * 60_000), { onTryOnDevice });
    fireEvent.click(screen.getByRole('button', { name: 'Do it on this device' }));
    expect(onTryOnDevice).toHaveBeenCalledTimes(1);
  });

  it('sends a sign-in problem to the engine door and never shows a command', () => {
    const onOpenEngineDoor = vi.fn();
    renderEngine(makeView({ terminalReason: 'provider-unavailable', modelRefusalCause: 'provider-auth', engineProblem: { kind: 'cli-signed-out', tool: 'claude-cli' } }), { onOpenEngineDoor });
    const card = screen.getByRole('region', { name: ENGINE_FAILURE_COPY.title });
    expect(card.textContent).toContain(ENGINE_FAILURE_COPY.signedOut);
    expect(card.textContent).toContain(ENGINE_FAILURE_COPY.unchanged);
    expect(card.textContent).not.toMatch(/terminal|claude/iu);
    expect(card.querySelectorAll('[data-engine-failure-primary]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Fix in Image Engine…' }));
    expect(onOpenEngineDoor).toHaveBeenCalledTimes(1);
    expect(card.querySelector('details')?.open).toBe(false);
  });

  it('asks to reword a request the model declined', () => {
    const onNewRequest = vi.fn();
    renderEngine(makeView({ terminalReason: 'provider-unavailable', engineProblem: { kind: 'provider-refused' } }), { onNewRequest });
    expect(screen.getByText(ENGINE_FAILURE_COPY.refused)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reword It' }));
    expect(onNewRequest).toHaveBeenCalledTimes(1);
  });
});
