// @vitest-environment jsdom
// The card a refused request ends in when the engine named a used-up plan or a tool too old for it, built with the
// panel's own retry rule and help, so a button that would do nothing cannot pass.
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { engineFailureFromProblem } from './engineFailureView';
import { GeneralImageFailureCard } from './GeneralImageFailureCard';
import { generalImageFailureHelp } from './generalImageFailureHelp';
import { generalImageRetryHelps } from './generalImageRecoveryContext';

const NOW = Date.UTC(2026, 11, 1, 15), MINUTE = 60_000;
beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
/** The card wakes every 30 seconds; one act per wake renders each of them, as a browser does. */
const pass = (ms: number) => { for (let left = ms; left > 0; left -= 30_000) act(() => { vi.advanceTimersByTime(30_000); }); };

interface Situation {
  /** The photo, words and choices are still those of the request that was refused. */
  readonly sameChoices?: boolean;
  readonly startRefused?: boolean;
  readonly draft?: boolean;
}

function refusedCard(problem: GeneralImageEngineProblem, { sameChoices = true, startRefused = false, draft = false }: Situation = {}) {
  const selected = draft ? { id: 'draft', hardChecks: 'passed' } as unknown as GeneralImageCandidate : null;
  const view = {
    taskId: 'task-1', phase: draft ? 'partial' : 'failed', terminalReason: 'provider-unavailable', engineProblem: problem,
    modelRefusalCause: problem.kind === 'usage-limit' ? 'provider-quota' : null, notice: null, transitionPending: false, steps: [],
    candidates: selected ? [selected] : [], selectedCandidateId: selected?.id ?? null,
  } as unknown as GeneralImageTaskView;
  const help = generalImageFailureHelp(view, { selected, canRetry: sameChoices && generalImageRetryHelps(view), canRetryExpired: false, canTryOnDevice: false });
  const calls = { onRetry: vi.fn(), onNewRequest: vi.fn(), onTryOnDevice: vi.fn(), onOpenEngineDoor: vi.fn() };
  render(createElement(GeneralImageFailureCard, {
    view, help, sentence: help?.sentence ?? 'A draft is ready.', disabled: false, retryDisabled: startRefused, retryDisclosure: 'Shares the request.', retryHold: null, retryBlockedReason: null, ...calls,
  }));
  const primary = () => document.querySelector<HTMLButtonElement>('[data-engine-failure-primary]');
  return {
    ...calls, primary,
    card: () => document.querySelector('[data-engine-failure-card]')?.getAttribute('data-engine-failure-card') ?? null,
    action: () => primary()?.getAttribute('data-engine-failure-primary') ?? null,
    click: () => { fireEvent.click(primary()!); },
  };
}

describe('the card for a used-up plan', () => {
  it('holds Send Again until the plan is back, then sends the same request on one click', () => {
    const shown = refusedCard({ kind: 'usage-limit', tool: 'claude-cli', until: NOW + 3 * MINUTE });
    expect([shown.card(), shown.action()]).toEqual(['usage-limit', 'send-again']);
    expect(document.querySelector('[data-engine-failure-wait]')).not.toBeNull();
    shown.click();
    pass(2.5 * MINUTE);
    shown.click();
    expect(shown.onRetry).not.toHaveBeenCalled();
    pass(0.5 * MINUTE);
    expect(document.querySelector('[data-engine-failure-wait]')).toBeNull();
    shown.click();
    expect(shown.onRetry).toHaveBeenCalledTimes(1);
    expect(shown.onNewRequest).not.toHaveBeenCalled();
  });
  it('opens the engine panel when the plan named no time, also while Start is refused', () => {
    const shown = refusedCard({ kind: 'usage-limit', tool: 'claude-cli' }, { startRefused: true });
    expect([shown.card(), shown.action()]).toEqual(['usage-limit', 'engine']);
    shown.click();
    expect(shown.onOpenEngineDoor).toHaveBeenCalledTimes(1);
    expect(shown.onRetry).not.toHaveBeenCalled();
  });
  it('goes back to the request, sending nothing, when its choices have changed since', () => {
    const shown = refusedCard({ kind: 'usage-limit', tool: 'claude-cli', until: NOW - MINUTE }, { sameChoices: false });
    expect(document.body.textContent).not.toContain('Shares the request.');
    shown.click();
    expect(shown.onNewRequest).toHaveBeenCalledTimes(1);
    expect(shown.onRetry).not.toHaveBeenCalled();
  });
  it('leaves a draft the person can keep in front', () => {
    expect(refusedCard({ kind: 'usage-limit', tool: 'claude-cli', until: NOW + MINUTE }, { draft: true }).card()).toBeNull();
  });
});

it('tells a Claude CLI too old for the engine from a version the engine is not set to accept', () => {
  expect(engineFailureFromProblem({ kind: 'cli-not-accepted', tool: 'agy-cli' }).kind).toBe('not-accepted');
  const shown = refusedCard({ kind: 'cli-not-accepted', tool: 'claude-cli' }, { startRefused: true });
  expect([shown.card(), shown.action()]).toEqual(['outdated', 'fix-in-engine']);
  shown.click();
  expect(shown.onOpenEngineDoor).toHaveBeenCalledTimes(1);
});
