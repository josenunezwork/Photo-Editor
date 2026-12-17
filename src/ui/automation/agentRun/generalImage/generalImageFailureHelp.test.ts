import { describe, expect, it } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_OPERATION_COPY } from '@/lib/automation/generalImage/operationPlanCopy';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { PERSPECTIVE_STRAIGHTEN_COPY } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { SCENE_STAGING_COPY } from '@/lib/automation/generalImage/sceneStagingRequest';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_FAILURE_HELP_COPY, generalImageAttentionSentence, generalImageFailureHelp, generalImageWholePhotoBlock } from './generalImageFailureHelp';
import { GENERAL_IMAGE_FAILURE_CAUSE_COPY, GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN, GENERAL_IMAGE_RECOVERY_COPY as RECOVERY_COPY } from './generalImageRecoveryCopy';

function makeView(overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView {
  return {
    taskId: 'task-1',
    assignmentId: 'assignment-1',
    step: 1,
    requirements: [],
    steps: [],
    source: null,
    canContinue: false,
    canProceed: false,
    transitionPending: false,
    phase: 'failed',
    pace: 'until-accepted',
    holdRequested: false,
    holdPoint: null,
    pendingDirection: null,
    activeRequest: null,
    startedAt: 1_000,
    deadlineAt: 61_000,
    tasks: [],
    notice: null,
    activeRequirementIds: [],
    intentRevision: 0,
    goal: 'Warm the portrait',
    journal: [],
    observations: [],
    candidates: [],
    selectedCandidateId: null,
    incumbentCandidateId: null,
    attempts: [],
    noProgressStreak: 0,
    question: null,
    summary: 'RAW_MODEL_SUMMARY_SENTINEL',
    unmet: ['RAW_UNMET_SENTINEL'],
    experiments: 0,
    inspections: 0,
    modelCalls: 1,
    imageCostMicros: 0,
    modelCostMicros: 0,
    modelAllowanceMicros: 1_500_000,
    modelReceipts: [],
    error: 'RAW_PROVIDER_TRACE: OpenAI 500 upstream failure',
    ...overrides,
  };
}

describe('generalImageFailureHelp', () => {
  it.each([PERSPECTIVE_STRAIGHTEN_COPY.scope, PERSPECTIVE_STRAIGHTEN_COPY.unavailable, PERSPECTIVE_STRAIGHTEN_COPY.fullViewScope,
    PERSPECTIVE_STRAIGHTEN_COPY.fullViewChoice, PERSPECTIVE_STRAIGHTEN_COPY.fullViewTooLarge,
    PERSPECTIVE_STRAIGHTEN_COPY.unsupportedCombination])('shows a closed perspective refusal', summary => {
    const view = makeView({ phase: 'unsupported', terminalReason: 'planner-unsupported', summary });
    expect(generalImageAttentionSentence(view, null)).toBe(summary);
    expect(generalImageFailureHelp(view, { selected: null, canRetry: false, canRetryExpired: false, canTryOnDevice: false }))
      .toMatchObject({ sentence: summary, action: 'change-request' });
  });
  it('says the photo was left alone when the person declined the whole-photo send', () => {
    const view = makeView({ phase: 'unsupported', summary: PIXEL_LOCK_COPY.wholePhotoHoldLeftNote });
    expect(generalImageAttentionSentence(view, null)).toBe(PIXEL_LOCK_COPY.wholePhotoHoldLeftNote);
  });
  it('says a whole-photo call was not possible, and how to allow it, when a limit alone kept it from being offered', () => {
    const view = makeView({ phase: 'unsupported', terminalReason: 'planner-unsupported', summary: 'model words' });
    const help = (wholePhotoBlocked: ReturnType<typeof generalImageWholePhotoBlock>, withoutImageService = false) =>
      generalImageFailureHelp(view, { selected: null, canRetry: false, canRetryExpired: false, canTryOnDevice: false, withoutImageService, wholePhotoBlocked })?.sentence;
    // The engine allows $0.50 per image; the service needs $1.50 for a whole photo.
    const engine = generalImageWholePhotoBlock({ maxCostMicrosPerCall: 500_000 }, 1_500_000, 500_000);
    expect(engine).toEqual({ kind: 'engine-limit', neededMicros: 1_500_000, limitMicros: 500_000 });
    expect(help(engine)).toBe(PIXEL_LOCK_COPY.wholePhotoEngineLimit('$1.50', '$0.50'));
    // The engine allows $1.50; this request's image limit is $0.50.
    const limit = generalImageWholePhotoBlock({ maxCostMicrosPerCall: 1_500_000 }, 1_500_000, 500_000);
    expect(limit).toEqual({ kind: 'image-limit', neededMicros: 1_500_000, limitMicros: 500_000 });
    expect(help(limit)).toBe(PIXEL_LOCK_COPY.wholePhotoImageLimit('$1.50', '$0.50'));
    // Nothing in the way, no service, or the service off: the general lines stay.
    expect(generalImageWholePhotoBlock({ maxCostMicrosPerCall: 1_500_000 }, 1_500_000, 2_000_000)).toBeNull();
    expect(generalImageWholePhotoBlock(null, null, 2_000_000)).toBeNull();
    expect(generalImageWholePhotoBlock({ maxCostMicrosPerCall: 500_000 }, 1_500_000, 0)).toBeNull();
    expect(help(null)).toBe(RESULT_COPY.unsupported);
    expect(help(engine, true)).toBe(RESULT_COPY.unsupportedWithoutImageService);
  });
  it('shows the measured glass limit and offers to change the request', () => {
    const view = makeView({ phase: 'unsupported', terminalReason: 'glass-pane-limit' });
    expect(generalImageAttentionSentence(view, null)).toBe(GENERAL_IMAGE_OPERATION_COPY.multipleGlassPanes);
    expect(generalImageFailureHelp(view, { selected: null, canRetry: true, canRetryExpired: false, canTryOnDevice: true }))
      .toMatchObject({ sentence: GENERAL_IMAGE_OPERATION_COPY.multipleGlassPanes, action: 'change-request' });
  });
  it('maps refused or unsupported requests to one plain sentence and Change the Request without raw provider text', () => {
    const unsupported = generalImageFailureHelp(
      makeView({ phase: 'unsupported', error: 'RAW_OPENAI_SAFETY_SYSTEM_REJECT' }),
      { selected: null, canRetry: false, canRetryExpired: false, canTryOnDevice: true },
    );
    expect(unsupported).toEqual({
      sentence: RESULT_COPY.unsupported,
      action: 'change-request',
      actionLabel: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['change-request'],
    });
    expect(unsupported?.sentence).not.toContain('RAW_');

    const tooLarge = generalImageFailureHelp(
      makeView({ phase: 'partial', modelRefusalCause: 'request-too-large', error: '413 payload_too_large' }),
      { selected: null, canRetry: false, canRetryExpired: false, canTryOnDevice: true },
    );
    expect(tooLarge?.action).toBe('change-request');
    expect(tooLarge?.sentence).not.toContain('413');
    expect(tooLarge?.sentence).not.toContain('RAW_');
  });

  it('states a refused scene request in its own words and never offers a retry that would be refused again', () => {
    const view = makeView({ phase: 'unsupported', terminalReason: 'planner-unsupported', summary: SCENE_STAGING_COPY.unsupported });
    for (const withoutImageService of [true, false]) {
      expect(generalImageFailureHelp(view, { selected: null, canRetry: true, canRetryExpired: true, canTryOnDevice: true, withoutImageService })).toEqual({
        sentence: SCENE_STAGING_COPY.unsupported,
        action: 'change-request',
        actionLabel: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['change-request'],
      });
    }
    expect(generalImageAttentionSentence(view, null)).toBe(SCENE_STAGING_COPY.unsupported);
  });

  it('explains a planner refusal made without an image service with closed copy, never the planner text', () => {
    const view = makeView({ phase: 'unsupported', terminalReason: 'planner-unsupported', summary: 'RAW_PLANNER_REASON needs generative synthesis' });
    const base = { selected: null, canRetry: false, canRetryExpired: false, canTryOnDevice: true } as const;
    const off = generalImageFailureHelp(view, { ...base, withoutImageService: true });
    expect(off).toEqual({
      sentence: RESULT_COPY.unsupportedWithoutImageService,
      action: 'change-request',
      actionLabel: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['change-request'],
    });
    expect(off?.sentence).not.toContain('RAW_');
    // With an image service in the run, the refusal is not explained by its absence.
    expect(generalImageFailureHelp(view, { ...base, withoutImageService: false })?.sentence).toBe(RESULT_COPY.unsupported);
    expect(generalImageFailureHelp(view, base)?.sentence).toBe(RESULT_COPY.unsupported);
    // Other refusals keep their own closed sentences.
    expect(generalImageFailureHelp(makeView({ phase: 'unsupported', terminalReason: 'glass-pane-limit' }), { ...base, withoutImageService: true })?.sentence)
      .toBe(GENERAL_IMAGE_OPERATION_COPY.multipleGlassPanes);
    expect(generalImageFailureHelp(makeView({ phase: 'unsupported', terminalReason: 'planner-unsupported', summary: PERSPECTIVE_STRAIGHTEN_COPY.scope }), { ...base, withoutImageService: true })?.sentence)
      .toBe(PERSPECTIVE_STRAIGHTEN_COPY.scope);
    expect(generalImageFailureHelp(makeView({ phase: 'unsupported', terminalReason: 'internal' }), { ...base, withoutImageService: true })?.sentence)
      .toBe(RESULT_COPY.unsupported);
  });

  it('maps timed-out and transient failed requests to one plain sentence and Try Again when repeatable', () => {
    const timedOut = generalImageFailureHelp(
      makeView({ phase: 'expired', error: 'Deadline exceeded 180000ms' }),
      { selected: null, canRetry: false, canRetryExpired: true, canTryOnDevice: true },
    );
    expect(timedOut).toEqual({
      sentence: RESULT_COPY.timeExpired,
      action: 'try-again',
      actionLabel: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['try-again'],
    });

    const transient = generalImageFailureHelp(
      makeView({ phase: 'failed', terminalReason: 'provider-unavailable', error: '503 upstream gateway timeout' }),
      { selected: null, canRetry: true, canRetryExpired: false, canTryOnDevice: true },
    );
    expect(transient).toEqual({
      sentence: GENERAL_IMAGE_FAILURE_CAUSE_COPY['provider-unavailable'],
      action: 'try-again',
      actionLabel: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['try-again'],
    });

    const unknownStop = generalImageFailureHelp(
      makeView({ phase: 'failed', terminalReason: null }),
      { selected: null, canRetry: true, canRetryExpired: false, canTryOnDevice: false },
    );
    expect(unknownStop?.sentence).toBe(GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN);
    expect(unknownStop?.action).toBe('try-again');
  });

  it('maps spending-stopped or unauthenticated engine failures to Try on Device when Ask on-device is available', () => {
    const allowance = generalImageFailureHelp(
      makeView({ phase: 'failed', terminalReason: 'model-allowance', error: 'budget exceeded $1.50' }),
      { selected: null, canRetry: false, canRetryExpired: false, canTryOnDevice: true },
    );
    expect(allowance).toEqual({
      sentence: RESULT_COPY.spendingStopped,
      action: 'try-on-device',
      actionLabel: GENERAL_IMAGE_FAILURE_HELP_COPY.actions['try-on-device'],
    });

    const withoutDevice = generalImageFailureHelp(
      makeView({ phase: 'failed', terminalReason: 'model-allowance' }),
      { selected: null, canRetry: false, canRetryExpired: false, canTryOnDevice: false },
    );
    expect(withoutDevice?.action).toBe('change-request');
  });

  it('returns null whenever a keepable candidate exists or the task is still running', () => {
    const keepable = { id: 'c1', hardChecks: 'passed' } as GeneralImageCandidate;
    expect(generalImageFailureHelp(makeView({ phase: 'ready', candidates: [keepable], selectedCandidateId: 'c1' }), {
      selected: keepable,
      canRetry: false,
      canRetryExpired: false,
      canTryOnDevice: true,
    })).toBeNull();
    expect(generalImageFailureHelp(makeView({ phase: 'experimenting' }), {
      selected: null,
      canRetry: false,
      canRetryExpired: false,
      canTryOnDevice: true,
    })).toBeNull();
  });

  it('maps closed task notices to closed recovery sentences without reading notice text', () => {
    expect(generalImageAttentionSentence(
      makeView({ phase: 'stopped', notice: { kind: 'continuation-refused', text: 'RAW_NOTICE_TEXT' } }),
      null,
    )).toBe(RECOVERY_COPY.guidance.continuationRefused);
    expect(generalImageAttentionSentence(
      makeView({ phase: 'ready', notice: { kind: 'continuation-refused', text: 'RAW_NOTICE_TEXT' } }),
      null,
    )).toBe(RECOVERY_COPY.guidance.freshTask);
    expect(generalImageAttentionSentence(
      makeView({ phase: 'stopped', notice: { kind: 'retirement-failed', text: 'RAW_NOTICE_TEXT' } }),
      null,
    )).toBe(RECOVERY_COPY.guidance.retirementFailed);
  });
});

it('asks for a changed request after deterministic image input failure even when the old request is repeatable', () => {
  const view = makeView({ imageServiceFailure: 'token-count-rejected', terminalReason: 'provider-unavailable' });
  expect(generalImageFailureHelp(view, { selected: null, canRetry: true, canRetryExpired: false, canTryOnDevice: false })?.action).toBe('change-request');
});

it('explains a changed source with the recapture action instead of a generic internal failure', () => {
  expect(generalImageAttentionSentence(makeView({ terminalReason: 'source-changed' }), null)).toBe(GENERAL_IMAGE_FAILURE_CAUSE_COPY['source-changed']);
});
