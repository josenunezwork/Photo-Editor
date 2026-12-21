import { ENGINE_CONNECTION_COPY, REPLAY_ENGINE_WORKER_ID } from './generalImageConnectionCopy';
import { generalImageMoney, generalImageMoney as generalImageModelMoney } from './generalImageMoney';
export { generalImageMoney as generalImageModelMoney } from './generalImageMoney';
import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { GeneralImageActiveRequest, GeneralImageAttempt, GeneralImageModelReceipt, GeneralImagePace, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageLiveStage } from './generalImageStageTiming';

export const GENERAL_IMAGE_SETUP_COPY = Object.freeze({
  setup: 'Request Setup',
  stepConnect: 'Connect the Engine',
  stepRequest: 'Your Request',
  stepShare: 'Sharing',
  /** The one sentence before Start; every fact in it is stated in full under **What Is Shared**. */
  sharingSummary: (recipient: string | null) => `Start sends your request and the photo’s name and size to ${recipient ?? 'the engine’s model'}, with model charges up to your spending limit. The photo and previews of it stay on this computer unless you turn on a choice below.`,
  whatIsShared: 'What Is Shared',
  engineNotRunning: 'The engine is not running.',
  engineNotRunningDesktop: 'The image engine isn’t running.',
  engineStartDesktop: 'Restart GIMPshop to start it.',
  engineConnecting: 'Connecting to the engine…',
  engineReconnecting: 'Reconnecting to the engine…',
  engineDisconnected: 'The engine connection was lost.',
  engineReconnect: 'Reconnect',
  /** Rendered with the command set as code between the two parts. */
  engineStart: Object.freeze({ before: 'Start it with ', command: 'npm run engine', after: '. The link it prints opens Ask connected.' }),
  engineRestart: Object.freeze({ before: 'If it’s stopped, run ', full: 'After stopping it, run ', after: ' in Terminal, then reconnect.' }),
  advancedAddress: 'Advanced',
  changeRequest: 'Change Request',
  requestQuote: (request: string) => `“${request.trim()}”`,
  editArea: (choice: string) => `Edit Area: ${choice}`,
  limits: 'Limits',
  limitsSummary: (amount: string, pace: string) => `${amount} spending limit · ${pace}`,
  setupMeaning: 'These choices were fixed at Start and cannot change for this request.',
  goal: 'What Should Change',
  pairing: 'Image Engine Address',
  pairingAddress: 'Image Engine address',
  pairingMeaning: 'Printed by the engine when it starts. Connecting does not share images.',
  checkWorker: 'Connect',
  checkingWorker: 'Checking…',
  workerReady: 'Engine connected.',
  workerUnavailable: 'The engine is not connected.',
  photoAndAssets: 'Photo and Assets',
  useCurrentPhoto: 'Use Current Photo',
  addReference: 'Add Reference',
  addMask: 'Add Mask',
  /** Folds Add Reference, Add Mask and the edit area once Ask's request and the photo are both in. */
  moreOptions: 'More options',
  currentPhotoMeaning: 'Select to capture the current composite.',
  selectionChoice: 'Use current selection',
  selectionEditable: 'Edit inside it',
  selectionProtected: 'Protect it',
  selectionIgnore: 'Use whole image',
  selectionUnavailable: 'No current selection',
  selectionMeaning: 'The selection is captured with the photo before the request starts.',
  selectionRecapture: 'Capture the current photo again to apply this selection choice.',
  regionStarters: 'Region-aware starters',
  selectiveLight: 'Selectively light the subject',
  protectBackground: 'Protect the background',
  textBehindSubject: 'Place text behind the subject',
  reframeSubject: 'Reframe around the subject',
  allMatchingObjects: 'Select all matching objects',
  maskMeaning: 'Transparent mask pixels stay protected. Nontransparent pixels may change.',
  remove: 'Remove',
  sharing: 'Sharing and Allowance',
  noSharing: 'No image bytes leave this device before Start.',
  modelSharing: 'Start sends your prompt and image names/dimensions to the displayed model provider. Model charges may apply: up to 24 model calls per request, 192 across a request and its follow-ups. Generated code may return to the same provider for debugging with visual evidence sharing off. Full images go to the local engine for computation.',
  previews: 'Share previews of your photo with the model provider',
  previewsMeaning: 'Approved previews, close-ups, computed maps and local findings go to the displayed provider after Start. Shared maps can increase model usage within your spending limit.',
  imageServices: 'Allow optional image services',
  imageServicesMeaning: 'An enabled service may receive the approved source, an accepted working result or the result selected for repair, with the original request’s mask and prompt. When supported, the whole captured original may also accompany a working result or a result needing revision as a read-only reference to that same service. The original mask still limits final edits. All image requests count against this request’s image-service limit; references can add image-service input usage. The limit is an upper estimate, not an invoice. An empty reply from the service may retry once within your image-service limit.',
  imageServiceConsent: 'Let the image service edit this photo',
  imageServiceConsentMeaning: (service: string) => `The image service (${service}) may receive your whole photo or a crop.`,
  imageServiceUnavailable: 'The image service is unavailable. The engine can still use local editing tools.',
  maximumCost: 'Image-service reservation limit',
  raiseLimitTo: (minimum: string) => `Raise Limit to ${minimum}`,
  maximumModelCost: 'Spending limit (USD)',
  modelCostMeaning: 'Shared by planning, review and repair across this request and its follow-ups. Amounts set aside are upper estimates; your provider determines the final charge.',
  modelAllowance: (amount: string) => `Spending limit: ${amount}`,
  routing: (routine: string, repair: string, critic: string, expert: string, repairLimit: number, concurrency: number) => `Familiar planning: ${routine}. Method development and repair: ${repair}. Routine review: ${critic}. One-off image-service results, first method examples and uncertain review: ${expert}. Up to ${countNoun(repairLimit, 'repair call')} per request; ${countNoun(concurrency, 'independent model request')} can run at once.`,
  routingReservations: (routine: string, repair: string, critic: string, expert: string) => `Each familiar planning request reserves up to ${routine}; method development or repair ${repair}; routine review ${critic}; one-off image-service result, first method example or uncertain review ${expert}.`,
  showSetup: 'Show Setup',
  hideSetup: 'Hide Setup',
  summary: 'Request setup',
  noPhoto: 'No photo selected',
  visualEvidenceOn: 'Sharing previews of your photo is on.',
  visualEvidenceOff: 'Sharing previews of your photo is off.',
  imageServicesOn: 'Optional image services are allowed.',
  imageServicesOff: 'Optional image services are off.',
  heldBeforePlanner: 'Held before planning the next step.',
  heldBeforeCritic: 'Held before model review of the selected result.',
  heldBeforeImageEdit: 'Held before an image-service request.',
});

/** Expected time before this device has timed a request on the route: a prior, worded as usual rather than measured. */
export const GENERAL_IMAGE_ESTIMATE_COPY = Object.freeze({
  removalPrior: 'usually a few minutes',
  paidEditPrior: 'usually a minute or two',
  overdue: 'taking longer than usual',
  overdueImproving: 'taking longer than usual, still improving',
});

export const GENERAL_IMAGE_PROGRESS_COPY = Object.freeze({
  progress: 'Request Progress',
  stage: Object.freeze({
    preparing: 'Reading your photo',
    retiring: 'Closing the earlier request',
    planning: 'Planning the steps',
    findingArea: 'Finding area',
    draftingLocally: 'Drafting on this device',
    waitingForService: 'Waiting for the image service',
    checking: 'Checking the draft against your request',
    saving: 'Saving to your document',
    paused: 'Paused',
  } satisfies Record<GeneralImageLiveStage, string>),
  /** The step rail: the canvas pill carries the one running clock; the rail shows finished steps' times and, past 10 s, the quiet seconds of the one call now running, which restart with each call. */
  rail: 'Steps',
  stepDuration: (ms: number) => {
    // m:ss like every other elapsed figure on the turn: '0:34', '1:05'.
    const seconds = Math.max(1, Math.round(ms / 1000));
    return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
  },
  stepDone: (step: string, duration: string | null) => duration ? `${step}, done in ${duration}` : `${step}, done`,
  stepLive: (step: string) => `${step}, running now`,
  stepTodo: (step: string) => `${step}, still to come`,
  repairRound: (round: number) => `round ${String(round)}`,
  pauseAfterDraft: 'Pause After This Draft',
  cancelPause: 'Cancel Pause',
  pausing: 'Pausing after this draft…',
  tries: 'Drafts',
  tryChecking: 'Checking',
  tryPassed: 'Passed',
  tryFlagged: 'Flagged',
  tryDrafting: 'Drafting…',
  tryLabel: (number: number, state: string) => `Draft ${String(number)} · ${state}`,
  pendingRequest: 'Your request',
  /** Pinned on the photo over the area a repair round is fixing, so no hover is needed to see where it works. */
  fixing: (noun: string) => `Fixing: ${noun}`,
  fixingNoun: Object.freeze({
    'edit-effect': 'the edit', seam: 'the edge', 'protected-detail': 'a kept detail', surface: 'the surface', composition: 'the layout', intent: 'the request',
  } satisfies Record<import('@/lib/automation/generalImage/layerProgramTypes').Primitive, string>),
  timeLeft: 'Time left',
  reviewTimeLeft: 'Time left to review or continue',
  recordedOutcomeTime: 'Work on this request has ended; the time limit still applies to keeping a result or continuing.',
  taskTimeContinues: 'The request’s time limit continues while paused.',
  pace: 'Request Pace',
  paceUntilAcceptedMeaning: 'Pauses after the first accepted result.',
  paceUntilCompleteMeaning: 'Continues while requirements remain and limits allow.',
  paceEachCandidateMeaning: 'Pauses before each result review.',
  details: 'Usage and pace',
  request: (step: number, maximum: number) => `Request ${step} of ${maximum}`,
  draft: 'draft',
  modelCall: 'model call',
  experiment: 'experiment',
  inspection: 'inspection request',
  attempts: (count: number) => `Local attempts (${count})`,
  attemptMeaning: (count: number, noProgressStreak: number) => `${countNoun(count, 'attempt')} recorded locally.${noProgressStreak > 0 ? ` ${countNoun(noProgressStreak, 'attempt')} since the latest accepted verdict or the request’s start.` : ''}`,
  attemptEntry: (sequence: number, kind: GeneralImageAttempt['kind'], outcome: GeneralImageAttempt['outcome']) => `Attempt ${sequence} · ${kind === 'image-edit' ? 'image service' : 'local edit'} · ${attemptOutcome[outcome]}`,
  attemptDraft: (number: string | undefined) => number ? `Draft ${number}` : 'Draft produced',
  attemptRequirements: (requirementIds: readonly string[]) => `Attempted: ${requirementIds.join(', ') || 'none'}`,
  attemptReview: (review: string | null) => `Check: ${review ?? 'not reviewed'}`,
  attemptNote: (note: string) => `Local note: ${plainAttemptNote(note)}`,
  modelUsage: 'Model allowance',
  imageUsage: 'Image-service allowance',
  modelReceipts: 'Model request details',
  routineRoute: 'Familiar planning',
  repairRoute: 'Method development or repair',
  criticRoute: 'Review',
  expertCriticRoute: 'Expert review',
  modelReservation: (amount: string) => `${amount} reserved`,
  modelEstimate: (amount: string) => `${amount} estimated token cost`,
  modelUsageUnknown: 'Provider usage was not reported',
  modelReceiptMeaning: 'Estimates and reservations are not a provider invoice.',
});

const attemptOutcome = {
  candidate: 'draft produced',
  observation: 'finding recorded',
  refused: 'refused',
  failed: 'failed',
  invalid: 'could not use',
  'no-change': 'no change',
  repeat: 'repeated result',
  'stopped-early': 'stopped early',
} satisfies Record<GeneralImageAttempt['outcome'], string>;

function plainAttemptNote(note: string): string {
  return note.replace(/\b(candidate|critic|task)(s?)\b/gi, (word: string, noun: string, plural: string) => {
    const term = noun.toLowerCase();
    const plain = term === 'candidate' ? 'draft' : term === 'critic' ? 'check' : 'request';
    const label = /^[A-Z]/.test(word) ? plain[0]!.toUpperCase() + plain.slice(1) : plain;
    return label + plural.toLowerCase();
  });
}

/**
 * True when the host offers any desktop capability, so Ask's engine screen uses plain app wording
 * (no Terminal or npm commands) and tucks the manual address field behind an Advanced disclosure.
 */
export function usesAppEngineSetup(host: PlatformHost = getPlatformHost()): boolean {
  return Object.entries(host).some(([section, value]) => section !== 'window' && value != null);
}

export type EngineNotRunningCopy =
  | Readonly<{ mode: 'developer'; status: string; before: string; command: string; after: string; addressDisclosure: string }>
  | Readonly<{ mode: 'app'; status: string; fallback: string; supervised: boolean; addressDisclosure: string }>;

/** Engine-not-running and address-disclosure wording for the active host. */
export function generalImageEngineSetupCopy(host: PlatformHost = getPlatformHost()): EngineNotRunningCopy {
  if (usesAppEngineSetup(host)) {
    return {
      mode: 'app',
      status: GENERAL_IMAGE_SETUP_COPY.engineNotRunningDesktop,
      fallback: GENERAL_IMAGE_SETUP_COPY.engineStartDesktop,
      supervised: host.engine != null,
      addressDisclosure: GENERAL_IMAGE_SETUP_COPY.advancedAddress,
    };
  }
  return {
    mode: 'developer',
    status: GENERAL_IMAGE_SETUP_COPY.engineNotRunning,
    before: GENERAL_IMAGE_SETUP_COPY.engineStart.before,
    command: GENERAL_IMAGE_SETUP_COPY.engineStart.command,
    after: GENERAL_IMAGE_SETUP_COPY.engineStart.after,
    addressDisclosure: GENERAL_IMAGE_SETUP_COPY.pairing,
  };
}

export function generalImagePaceMeaning(pace: GeneralImagePace): string {
  if (pace === 'until-complete') return GENERAL_IMAGE_PROGRESS_COPY.paceUntilCompleteMeaning;
  if (pace === 'each-candidate') return GENERAL_IMAGE_PROGRESS_COPY.paceEachCandidateMeaning;
  return GENERAL_IMAGE_PROGRESS_COPY.paceUntilAcceptedMeaning;
}

export function generalImageWorkerSummary(worker: GeneralImageWorkerStatus | null): string {
  if (!worker) return GENERAL_IMAGE_SETUP_COPY.workerUnavailable;
  if (worker.workerId === REPLAY_ENGINE_WORKER_ID) return ENGINE_CONNECTION_COPY.replay;
  if (worker.runtime === 'ready' && !worker.providerReady) return ENGINE_CONNECTION_COPY.modelMissing;
  return worker.runtime === 'ready' && worker.providerReady
    ? `${GENERAL_IMAGE_SETUP_COPY.workerReady} ${worker.workerId} · ${worker.provider} / ${worker.model}`
    : GENERAL_IMAGE_SETUP_COPY.workerUnavailable;
}

/** The name an engine gives its image service, as the setup form shows it; null when it offers none. */
export function generalImageServiceName(worker: Pick<GeneralImageWorkerStatus, 'imageService'> | null): string | null {
  return worker?.imageService ? `${worker.imageService.provider} / ${worker.imageService.model}` : null;
}

export function generalImageRoutingSummary(worker: GeneralImageWorkerStatus | null): string | null {
  if (!worker || !worker.providerReady) return null;
  const policy = worker.modelRouting;
  return `${GENERAL_IMAGE_SETUP_COPY.routing(policy.routine.model, policy.repair.model, policy.critic.model, policy['expert-critic'].model, policy.maxRepairCallsPerTask, policy.maxConcurrentModelCalls)} ${GENERAL_IMAGE_SETUP_COPY.routingReservations(generalImageModelMoney(policy.routine.maxCostMicrosPerCall), generalImageModelMoney(policy.repair.maxCostMicrosPerCall), generalImageModelMoney(policy.critic.maxCostMicrosPerCall), generalImageModelMoney(policy['expert-critic'].maxCostMicrosPerCall))}`;
}

export function generalImageModelAllowanceCopy(reservedMicros: number, allowanceMicros: number): string {
  const remaining = Math.max(0, allowanceMicros - reservedMicros);
  return `${generalImageModelMoney(reservedMicros)} reserved or used · ${generalImageModelMoney(remaining, 'left')} remaining`;
}

/**
 * One line: what a task has reserved so far against each limit. Requests reserve their
 * ceiling before dispatch; image usage can settle above that reservation.
 */
export function generalImageSpendCopy(modelReservedMicros: number, modelLimitMicros: number, imageReservedMicros: number, imageLimitMicros: number | null): string {
  const model = `${formatMoney(modelReservedMicros)} of ${formatMoney(modelLimitMicros)} on the model`;
  const image = imageLimitMicros !== null && imageLimitMicros > 0 ? ` and ${formatMoney(imageReservedMicros)} of ${formatMoney(imageLimitMicros)} on the image service` : '';
  const finalCharge = image ? 'The provider calculates the final charge afterward; it could exceed the image cap, and you’ll be told.' : 'The provider calculates the final charge afterward.';
  return `Reserved or spent so far: ${model}${image}. ${finalCharge}`;
}

export function generalImageModelReceiptCopy(receipt: GeneralImageModelReceipt): string {
  const route = receipt.route === 'repair' ? GENERAL_IMAGE_PROGRESS_COPY.repairRoute : receipt.route === 'critic' ? GENERAL_IMAGE_PROGRESS_COPY.criticRoute : receipt.route === 'expert-critic' ? GENERAL_IMAGE_PROGRESS_COPY.expertCriticRoute : GENERAL_IMAGE_PROGRESS_COPY.routineRoute;
  const usage = receipt.usage === null ? GENERAL_IMAGE_PROGRESS_COPY.modelUsageUnknown : GENERAL_IMAGE_PROGRESS_COPY.modelEstimate(generalImageModelMoney(receipt.usage.estimatedCostMicros));
  return `${route} · ${receipt.model} · ${GENERAL_IMAGE_PROGRESS_COPY.modelReservation(generalImageModelMoney(receipt.reservedMicros))} · ${usage}`;
}

export function generalImageAssetSummary(name: string, width: number, height: number, role: string): string {
  return `${role}: ${name} (${dimensionText(width, height)})`;
}

export function generalImageRequestCopy(request: GeneralImageActiveRequest | null, copy: Readonly<Record<GeneralImageActiveRequest['kind'], string>>, now: number): string {
  if (!request) return '';
  const elapsed = Math.max(0, Math.floor((now - request.startedAt) / 1_000));
  return `${copy[request.kind]} · ${formatSeconds(elapsed)} elapsed`;
}

export function generalImageTimeLeftCopy(deadlineAt: number | null, now: number): string {
  if (deadlineAt === null) return 'Not started';
  return formatSeconds(Math.max(0, Math.ceil((deadlineAt - now) / 1_000)));
}

export function generalImageUsedCountCopy(value: number, maximum: number, noun: string): string {
  const nounOnly = countNoun(maximum, noun).replace(/^\d+\s/, '');
  return `${Math.max(0, Math.floor(value))} / ${maximum} ${nounOnly} used`;
}

export function generalImageHoldPointCopy(point: 'before-planner' | 'before-critic' | 'before-image-edit' | null, worker: GeneralImageWorkerStatus | null): string | null {
  if (point === null) return null;
  const base = point === 'before-planner' ? GENERAL_IMAGE_SETUP_COPY.heldBeforePlanner
    : point === 'before-critic' ? GENERAL_IMAGE_SETUP_COPY.heldBeforeCritic
      : GENERAL_IMAGE_SETUP_COPY.heldBeforeImageEdit;
  if (point !== 'before-image-edit' || !worker?.imageService) return base;
  return `${base} ${worker.imageService.provider} / ${worker.imageService.model}: ${formatMoney(worker.imageService.maxCostMicrosPerCall)} reserved per image; the provider’s final charge could exceed it.`;
}

export function generalImageAllowanceCopy(reservedMicros: number, allowanceMicros: number | null): string | null {
  if (allowanceMicros === null) return null;
  const remaining = Math.max(0, allowanceMicros - reservedMicros);
  return `${formatMoney(reservedMicros)} reserved or used · ${generalImageMoney(remaining, 'left')} remaining`;
}

export function formatSeconds(value: number): string {
  const seconds = Math.max(0, Math.floor(value));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes > 0 ? `${minutes}m ${remainder}s` : `${remainder}s`;
}

function formatMoney(value: number): string {
  return generalImageMoney(Math.max(0, value));
}
