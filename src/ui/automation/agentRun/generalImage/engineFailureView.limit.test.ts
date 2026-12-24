// @vitest-environment jsdom
// The card a refused request ends in when the engine named a used-up plan or a tool too old for it, built with the
// panel's own retry rule and help, so a button that would do nothing cannot pass.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageEngineProblem } from '@/lib/automation/generalImage/engineProblem';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { getPlatformHost, installPlatformHost, type PlatformAccountsSection, type PlatformEngineSection } from '@/lib/platform/host/platformHost';
import { desktopEngineStart, DESKTOP_ENGINE_COPY } from './desktopEngineStart';
import { engineFailureFromProblem } from './engineFailureView';
import { EngineFailureCard } from './EngineProblemFixRow';
import { engineProblemFixTime } from './engineProblemFixCopy';
import { GeneralImageFailureCard } from './GeneralImageFailureCard';
import { generalImageConnection } from './generalImageConnection';
import { generalImageFailureHelp } from './generalImageFailureHelp';
import { generalImageRecoveryGuidance, generalImageRetryHelps } from './generalImageRecoveryContext';

vi.mock('@/ui/dialogs/accounts/DesktopAccountsDialog', () => ({ default: () => createElement('div', { 'data-testid': 'power' }) }));

const NOW = Date.UTC(2026, 11, 1, 15), MINUTE = 60_000;
const webHost = getPlatformHost();
beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { cleanup(); installPlatformHost(webHost); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
/** The card wakes every 30 seconds; one act per wake renders each of them, as a browser does. */
const pass = (ms: number) => { for (let left = ms; left > 0; left -= 30_000) act(() => { vi.advanceTimersByTime(30_000); }); };
/** The desktop app, which runs the engine itself. */
const desktop = () => {
  installPlatformHost({ ...webHost, accounts: {} as PlatformAccountsSection, engine: {} as PlatformEngineSection });
  vi.spyOn(desktopEngineStart, 'subscribe').mockReturnValue(() => undefined);
  vi.spyOn(desktopEngineStart, 'get').mockReturnValue({ state: 'running', pending: false, pairingFailed: false, stopping: false, stopFailed: false, setup: null });
  return vi.spyOn(desktopEngineStart, 'restart').mockResolvedValue(undefined);
};

interface Situation {
  /** The photo, words and choices are still those of the request that was refused. */
  readonly sameChoices?: boolean;
  readonly startRefused?: boolean;
  readonly draft?: boolean;
  readonly notice?: NonNullable<GeneralImageTaskView['notice']>['kind'];
  /** The engine that refused the request no longer answers this page: it was stopped or restarted. */
  readonly engineGone?: boolean;
  readonly onDevice?: boolean;
}

function refusedCard(problem: GeneralImageEngineProblem, { sameChoices = true, startRefused = false, draft = false, notice, engineGone = false, onDevice = false }: Situation = {}) {
  const selected = draft ? { id: 'draft', hardChecks: 'passed' } as unknown as GeneralImageCandidate : null;
  const view = {
    taskId: 'task-1', phase: draft ? 'partial' : 'failed', terminalReason: 'provider-unavailable', engineProblem: problem,
    modelRefusalCause: problem.kind === 'usage-limit' ? 'provider-quota' : null, notice: notice ? { kind: notice, text: 'x' } : null, transitionPending: false, steps: [],
    candidates: selected ? [selected] : [], selectedCandidateId: selected?.id ?? null,
  } as unknown as GeneralImageTaskView;
  const help = generalImageFailureHelp(view, { selected, canRetry: !engineGone && sameChoices && generalImageRetryHelps(view), canRetryExpired: false, canTryOnDevice: onDevice, lostWorkerConnection: engineGone });
  const calls = { onRetry: vi.fn(), onNewRequest: vi.fn(), onTryOnDevice: vi.fn(), onOpenEngineDoor: vi.fn() };
  render(createElement(GeneralImageFailureCard, {
    view, help, sentence: help?.sentence ?? 'A draft is ready.', disabled: false, retryDisabled: startRefused, retryDisclosure: 'Shares the request.', retryHold: null, retryBlockedReason: null,
    engineGone, canTryOnDevice: onDevice, checkHistory: notice === 'publication-uncertain' ? 'Look in History.' : undefined, ...calls,
  }));
  const primary = () => document.querySelector<HTMLButtonElement>('[data-engine-failure-primary]');
  return {
    ...calls, primary, view,
    card: () => document.querySelector('[data-engine-failure-card]')?.getAttribute('data-engine-failure-card') ?? null,
    action: () => primary()?.getAttribute('data-engine-failure-primary') ?? null,
    /** What a screen reader says after the button's name. */
    described: () => (primary()?.getAttribute('aria-describedby') ?? '').split(' ').map(id => document.getElementById(id)?.textContent ?? '').join(' '),
    click: () => { fireEvent.click(primary()!); },
  };
}

describe('the card for a used-up plan', () => {
  it('holds Send Again and says until when, then sends the same request on one click', () => {
    const until = NOW + 3 * MINUTE;
    const shown = refusedCard({ kind: 'usage-limit', tool: 'claude-cli', until });
    expect([shown.card(), shown.action()]).toEqual(['usage-limit', 'send-again']);
    expect(shown.described()).toContain('Shares the request.');
    expect(shown.described()).toContain(engineProblemFixTime(until, NOW));
    shown.click();
    pass(2.5 * MINUTE);
    shown.click();
    expect(shown.onRetry).not.toHaveBeenCalled();
    pass(0.5 * MINUTE);
    expect(shown.described()).not.toContain(engineProblemFixTime(until, NOW));
    shown.click();
    expect(shown.onRetry).toHaveBeenCalledTimes(1);
    expect(shown.onNewRequest).not.toHaveBeenCalled();
  });
  it.each([['while the plan is out', 47 * MINUTE], ['once it is back', -MINUTE]])('goes back to a request whose choices have changed, holding and sending nothing: %s', (_, ahead) => {
    const shown = refusedCard({ kind: 'usage-limit', tool: 'claude-cli', until: NOW + ahead }, { sameChoices: false, startRefused: true });
    expect(document.querySelector('[data-engine-failure-wait]')).toBeNull();
    expect(document.body.textContent).not.toContain('Shares the request.');
    shown.click();
    expect(shown.onNewRequest).toHaveBeenCalledTimes(1);
    expect(shown.onRetry).not.toHaveBeenCalled();
  });
  it.each([['no time', {}], ['a time too far off to plan around', { until: NOW + 9 * 24 * 60 * MINUTE }]])('opens Power on the desktop when the plan named %s, also while Start is refused', async (_, time) => {
    desktop();
    const shown = refusedCard({ kind: 'usage-limit', tool: 'claude-cli', ...time }, { startRefused: true });
    expect(document.querySelector('[data-engine-failure-secondary]')).toBeNull();
    shown.click();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByTestId('power')).not.toBeNull();
    expect(shown.onOpenEngineDoor).not.toHaveBeenCalled();
    expect(shown.onRetry).not.toHaveBeenCalled();
  });
  it('in a browser says where another model is chosen and offers only what works there', () => {
    expect(refusedCard({ kind: 'usage-limit', tool: 'claude-cli' }).primary()).toBeNull();
    expect(document.querySelector('[data-engine-failure-note]')).not.toBeNull();
    cleanup();
    const shown = refusedCard({ kind: 'usage-limit', tool: 'claude-cli' }, { onDevice: true });
    shown.click();
    expect(shown.onTryOnDevice).toHaveBeenCalledTimes(1);
  });
  it.each(['worker-changed', 'retirement-failed', 'publication-uncertain'] as const)('leaves a %s notice and its own button in front', notice => {
    const shown = refusedCard({ kind: 'usage-limit', tool: 'claude-cli', until: NOW + 60 * MINUTE }, { notice });
    expect(shown.card()).toBeNull();
    expect(document.querySelector('[data-general-image-failure-action]')?.getAttribute('data-general-image-failure-action')).toBe(notice === 'publication-uncertain' ? 'new-request' : 'pair-again');
    if (notice === 'publication-uncertain') expect(document.body.textContent).toContain('Look in History.');
  });
  it('never sends from a quiet second button without the words beside it, nor while Start is refused', () => {
    desktop();
    const onSendAgain = vi.fn();
    const held = (startRefused: boolean) => createElement(EngineFailureCard, { failure: { kind: 'usage-limit' }, mark: null, consent: 'Shares the request.', startRefused, onSendAgain });
    const { rerender } = render(held(true));
    const second = () => document.querySelector<HTMLButtonElement>('[data-engine-failure-secondary="send-again"]')!;
    expect(document.getElementById(second().getAttribute('aria-describedby') ?? '')?.textContent).toBe('Shares the request.');
    fireEvent.click(second());
    expect(onSendAgain).not.toHaveBeenCalled();
    rerender(held(false));
    fireEvent.click(second());
    expect(onSendAgain).toHaveBeenCalledTimes(1);
  });
  it('leaves a draft the person can keep in front', () => {
    expect(refusedCard({ kind: 'usage-limit', tool: 'claude-cli', until: NOW + MINUTE }, { draft: true }).card()).toBeNull();
  });
});

describe('the card for a tool too old for the engine', () => {
  const tooOld: GeneralImageEngineProblem = { kind: 'cli-not-accepted', tool: 'claude-cli' };
  it('gives the tool’s own update command to copy, then checks for the restarted engine instead of opening the engine panel', async () => {
    const discover = vi.spyOn(generalImageConnection, 'discover').mockResolvedValue(undefined), writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { clipboard: { writeText } }));
    expect(engineFailureFromProblem({ kind: 'cli-not-accepted', tool: 'agy-cli' }).kind).toBe('not-accepted');
    const shown = refusedCard(tooOld, { startRefused: true });
    expect([shown.card(), shown.action()]).toEqual(['outdated', 'check-again']);
    expect(document.body.textContent).not.toContain('Shares the request.');
    expect(document.querySelector('[data-engine-failure-note] code')?.textContent).toBe('claude update');
    fireEvent.click(document.querySelector('[data-engine-problem-fix-action="copy-command"]')!);
    expect(writeText).toHaveBeenCalledWith('claude update');
    shown.click();
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(discover).toHaveBeenCalledTimes(1);
    expect(shown.onOpenEngineDoor).not.toHaveBeenCalled();
    // The same engine still answers, so the check says what is left to do rather than nothing.
    expect(document.querySelector('[data-engine-failure-checked]')).not.toBeNull();
  });
  it('adds no advice in Details about a Try Again the card has not got', () => {
    expect(generalImageRecoveryGuidance(refusedCard(tooOld).view, true)).toBeNull();
    expect(generalImageRecoveryGuidance(refusedCard({ kind: 'offline' }).view, true)).not.toBeNull();
  });
  it('restarts the engine from the card where the desktop app runs it', () => {
    const restart = desktop();
    refusedCard(tooOld);
    fireEvent.click(screen.getByRole('button', { name: DESKTOP_ENGINE_COPY.restart }));
    expect(restart).toHaveBeenCalledTimes(1);
  });
});

it.each([
  ['a used-up plan', { kind: 'usage-limit', tool: 'claude-cli', until: NOW + 60 * MINUTE }, undefined],
  ['a tool too old', { kind: 'cli-not-accepted', tool: 'claude-cli' }, undefined],
  ['a tool too old, before the request began,', { kind: 'cli-not-accepted', tool: 'claude-cli' }, 'worker-unavailable'],
] as const)('gives way to pairing again once the engine that named %s is gone', (_, problem, notice) => {
  expect(refusedCard(problem, { notice }).card()).not.toBeNull();
  cleanup();
  expect(refusedCard(problem, { notice, engineGone: true }).card()).toBeNull();
  expect(document.querySelector('[data-general-image-failure-action="pair-again"]')).not.toBeNull();
});
