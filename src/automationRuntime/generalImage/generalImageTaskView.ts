import { GENERAL_IMAGE_LIMITS, type GeneralImageRequirement, type GeneralImageTaskView } from '@/lib/automation/generalImage/types';

export function initialGeneralImageTaskView(): GeneralImageTaskView {
  return {
    partialPreview: null,
    imageEditDispatch: null,
    taskId: null,
    assignmentId: null,
    step: 0,
    criteriaRevisions: Object.freeze([]),
    requirements: [],
    steps: [],
    source: null,
    canContinue: false,
    canProceed: false,
    transitionPending: false,
    phase: 'idle',
    goal: '',
    journal: [],
    candidates: [],
    selectedCandidateId: null,
    incumbentCandidateId: null,
    attempts: [],
    noProgressStreak: 0,
    pace: 'until-accepted',
    holdRequested: false,
    holdPoint: null,
    pendingDirection: null,
    activeRequest: null,
    startedAt: null,
    deadlineAt: null,
    tasks: [],
    notice: null,
    activeRequirementIds: [],
    intentRevision: 0,
    question: null,
    summary: '',
    unmet: [],
    terminalReason: null,
    modelRefusalCause: null,
    delivery: null,
    experiments: 0,
    modelCalls: 0,
    imageCostMicros: 0,
    imageHeldMicros: 0,
    imageUnconfirmedMicros: 0,
    unconfirmedHolds: Object.freeze([]),
    stopSettlement: null,
    modelCostMicros: 0,
    modelAllowanceMicros: 0,
    modelReceipts: [],
    observations: [],
    inspections: 0,
    error: null,
  };
}

export function snapshotGeneralImageTaskView(view: GeneralImageTaskView): GeneralImageTaskView {
  return Object.freeze({
    ...view,
    journal: Object.freeze([...view.journal]),
    ...(view.paidRescueTrace === undefined ? {} : { paidRescueTrace: Object.freeze([...view.paidRescueTrace]) }),
    ...(view.methods === undefined
      ? {}
      : {
          methods: Object.freeze(
            view.methods.map(method =>
              Object.freeze({
                ...method,
                ...(method.latestTrial
                  ? {
                      latestTrial: Object.freeze({
                        ...method.latestTrial,
                        requirementIds: Object.freeze([...method.latestTrial.requirementIds]),
                      }),
                    }
                  : {}),
              }),
            ),
          ),
        }),
    modelReceipts: Object.freeze(
      view.modelReceipts.map(receipt =>
        Object.freeze({ ...receipt, usage: receipt.usage === null ? null : Object.freeze({ ...receipt.usage }) }),
      ),
    ),
    candidates: Object.freeze([...view.candidates]),
    attempts: Object.freeze(
      view.attempts.map(attempt =>
        Object.freeze({
          ...attempt,
          requirementIds: Object.freeze([...attempt.requirementIds]),
          ...(attempt.approvedReferenceDigests === undefined
            ? {}
            : { approvedReferenceDigests: Object.freeze([...attempt.approvedReferenceDigests]) }),
        }),
      ),
    ),
    ...(view.sentApprovedReferenceDigests === undefined
      ? {}
      : { sentApprovedReferenceDigests: Object.freeze([...view.sentApprovedReferenceDigests]) }),
    observations: Object.freeze(
      view.observations.map(observation =>
        Object.freeze(
          'report' in observation
            ? {
                sequence: observation.sequence,
                ...(observation.candidateId ? { candidateId: observation.candidateId } : {}),
                report: Object.freeze({
                  summary: observation.report.summary,
                  measurements: Object.freeze({ ...observation.report.measurements }),
                }),
              }
            : {
                sequence: observation.sequence,
                ...(observation.candidateId ? { candidateId: observation.candidateId } : {}),
                diagnostic: Object.freeze({ ...observation.diagnostic }),
              },
        ),
      ),
    ),
    question:
      view.question === null
        ? null
        : Object.freeze({
            text: view.question.text,
            options: Object.freeze([...view.question.options]),
            ...(view.question.needsArea ? { needsArea: true } : {}),
            ...(view.question.canAuthorizeWholePhoto ? { canAuthorizeWholePhoto: true } : {}),
            ...(view.question.detail ? { detail: view.question.detail } : {}),
          }),
    ...(view.wholePhotoAuthorized === undefined ? {} : { wholePhotoAuthorized: view.wholePhotoAuthorized }),
    unmet: Object.freeze([...view.unmet]),
    requirements: Object.freeze(view.requirements.map(requirement => Object.freeze({ ...requirement }))),
    steps: Object.freeze(
      view.steps.map(step => Object.freeze({ ...step, requirementIds: Object.freeze([...step.requirementIds]) })),
    ),
    partialPreview: view.partialPreview
      ? Object.freeze({ ...view.partialPreview, pixels: Object.freeze({ ...view.partialPreview.pixels }) })
      : null,
    imageEditDispatch: view.imageEditDispatch
      ? Object.freeze({ ...view.imageEditDispatch, rect: Object.freeze({ ...view.imageEditDispatch.rect }) })
      : null,
    ...(view.unconfirmedHolds === undefined ? {} : { unconfirmedHolds: Object.freeze([...view.unconfirmedHolds]) }),
    ...(view.regionPreviews === undefined ? {} : { regionPreviews: Object.freeze([...view.regionPreviews]) }),
  });
}

export function newGeneralImageTaskId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `general-image-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function defaultGeneralImageRequirement(goal: string): GeneralImageRequirement {
  return Object.freeze({
    id: 'req-1',
    text: goal.slice(0, GENERAL_IMAGE_LIMITS.maxRequirementCharacters),
    status: 'open',
    step: null,
    basis: null,
  });
}
