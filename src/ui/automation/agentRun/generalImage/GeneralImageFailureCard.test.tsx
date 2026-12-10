// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskTerminalReason, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import * as exportFiles from '@/lib/export/encode';
import { GeneralImageFailureCard } from './GeneralImageFailureCard';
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
  return screen.getByRole('region', { name: COPY.title });
}

const MODEL_NAMES = /\b(gpt|gemini|claude|openai|anthropic|hydrogen|nano banana|sol|neon|carbon|opus|sonnet)\b/iu;
/** A list of causes: "a, b or c" / "a, b and c". */
const CAUSE_LIST = /,[^.;]*\b(or|and)\b/u;
const reasons = Object.keys(GENERAL_IMAGE_FAILURE_CAUSE_COPY) as GeneralImageTaskTerminalReason[];

describe('a stopped request reads one headline, the reassurance where it is true, and one primary action', () => {
  it.each([...reasons, null] as const)('for the closed reason %s', reason => {
    const region = renderStopped(makeView({ terminalReason: reason }));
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
    expect(region.className).toContain('border-border');
    cleanup();
    region = renderStopped(makeView({ terminalReason: 'source-changed' }));
    expect(region.className).toContain('bg-warn-surface');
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
