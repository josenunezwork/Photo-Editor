import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as ROUTING } from '@/automationRuntime/generalImage/generalImageModelRoutingCopy';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImageFailureHelp } from './generalImageFailureHelp';
import { generalImageFailureCause, generalImageFailureReassurance, generalImageRecoveryGuidance } from './generalImageRecoveryContext';
import { GENERAL_IMAGE_FAILURE_CAUSE_COPY, GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN, GENERAL_IMAGE_RECOVERY_COPY as COPY } from './generalImageRecoveryCopy';

describe('rate-limit and quota advice', () => {
  it('tells a busy service to wait, and never mentions a quota', () => {
    expect(COPY.guidance.modelRefusal['provider-rate-limited']).toMatch(/Try Again/u);
    expect(COPY.guidance.modelRefusalFresh['provider-rate-limited']).toMatch(/New Request/u);
    for (const text of [COPY.guidance.modelRefusal['provider-rate-limited'], COPY.guidance.modelRefusalFresh['provider-rate-limited'], ROUTING.refusal['provider-rate-limited']]) {
      expect(text).toMatch(/busy|wait/iu);
      expect(text).not.toMatch(/quota/iu);
    }
  });
  it('tells a used-up quota how to carry on now, and never promises Try Again', () => {
    const text = COPY.guidance.modelRefusal['provider-quota'];
    expect(text).toMatch(/restart the engine with a different model/iu);
    expect(text).toMatch(/quota resets/u);
    expect(text).not.toContain('Try Again');
    expect(ROUTING.refusal['provider-quota']).toMatch(/quota/u);
    expect(Object.keys(COPY.guidance.modelRefusalFresh)).not.toContain('provider-quota');
  });
});

describe('catch-all failures', () => {
  const CAUSE_LIST = /,[^.;]*\b(or|and)\b/u;
  const view = (overrides: Partial<GeneralImageTaskView>) => ({ taskId: 'task-1', phase: 'failed', notice: null, transitionPending: false, steps: [], candidates: [],
    unmet: [], requirements: [], modelCalls: 1, modelCostMicros: 0, modelAllowanceMicros: 1_500_000, canProceed: false, canContinue: false,
    holdRequested: false, ...overrides }) as unknown as GeneralImageTaskView;
  it('each says what happened and carries one way forward', () => {
    expect(COPY.safeError).toMatch(/\b(try|start)\b/iu);
    for (const terminalReason of ['internal', null] as const) {
      const stopped = view({ terminalReason });
      expect(generalImageFailureCause(stopped)).toBeTruthy();
      expect(generalImageFailureHelp(stopped, { selected: null, canRetry: true, canRetryExpired: false, canTryOnDevice: false })?.actionLabel).toBeTruthy();
      expect(generalImageRecoveryGuidance(stopped, true)).toBeTruthy();
      expect(generalImageFailureReassurance(stopped)).toBe(COPY.reassurance.unchanged);
    }
  });
  it('never lists more than one cause in what happened, and never says internal', () => {
    for (const text of [COPY.safeError, GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN, ...Object.values(GENERAL_IMAGE_FAILURE_CAUSE_COPY)]) {
      // The first sentence says what happened; a later one may offer a choice of next steps.
      const happened = text.split(/(?<=\.)\s/u)[0]!;
      expect(happened).not.toMatch(CAUSE_LIST);
      expect(text).not.toMatch(/internal/iu);
    }
  });
});

describe('unusable plan fallback', () => {
  it('says what happened in one plain line and what to do next, beside its Try Again action', () => {
    const text = GENERAL_IMAGE_FAILURE_CAUSE_COPY['invalid-proposal']!;
    // One sentence (the cause-copy rule): what happened, then the next step after a semicolon.
    const [happened, next] = text.split('; ');
    expect(happened).toMatch(/couldn’t be used/u);
    expect(next).toBe('try again or reword the request.');
    expect(text.match(/[.!?](\s|$)/gu)).toHaveLength(1);
    expect(text).not.toMatch(/JSON|schema|proposal|agy|parse/iu);
    const view = { taskId: 'task-1', phase: 'failed', terminalReason: 'invalid-proposal', notice: null, transitionPending: false, steps: [], candidates: [],
      unmet: [], requirements: [], modelCalls: 2, modelCostMicros: 0, modelAllowanceMicros: 1_500_000, canProceed: false, canContinue: false,
      holdRequested: false } as unknown as GeneralImageTaskView;
    const help = generalImageFailureHelp(view, { selected: null, canRetry: true, canRetryExpired: false, canTryOnDevice: false });
    expect(help).toMatchObject({ sentence: text, action: 'try-again', actionLabel: 'Try Again' });
  });
});
