import { generalImageMoney } from './generalImageCopy';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { GeneralImageActiveRequest, GeneralImageModelReceipt, GeneralImagePace, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_SETUP_COPY = Object.freeze({
  setup: 'Task Setup',
  stepConnect: 'Connect the Engine',
  stepRequest: 'Your Request',
  stepShare: 'What Is Shared',
  sharingShort: 'Your request and the photo’s name and size go to the model named here, and model charges may apply up to the limit below. The photo itself goes only to the engine on this computer unless you tick the box.',
  moreOptions: 'More Options',
  setupMeaning: 'Set the task boundary before Start. Choices then become read-only.',
  goal: 'What Should Change',
  pairing: 'Engine Address',
  pairingAddress: 'Engine address',
  pairingMeaning: 'Printed by the engine when it starts. Connecting does not share images.',
  checkWorker: 'Connect',
  checkingWorker: 'Checking…',
  workerReady: 'Engine connected.',
  workerUnavailable: 'The engine is not connected.',
  photoAndAssets: 'Photo and Assets',
  useCurrentPhoto: 'Use Current Photo',
  addReference: 'Add Reference',
  addMask: 'Add Mask',
  currentPhotoMeaning: 'Select to capture the current composite.',
  selectionChoice: 'Use current selection',
  selectionEditable: 'Edit inside it',
  selectionProtected: 'Protect it',
  selectionIgnore: 'Use whole image',
  selectionUnavailable: 'No current selection',
  selectionMeaning: 'The selection is captured with the photo before the task starts.',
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
  modelSharing: 'Start sends your prompt and image names/dimensions to the displayed model provider. Model charges may apply: up to 24 requests per task, 192 per assignment. Generated code may return to the same provider for debugging with visual evidence sharing off. Full images go to the local worker for computation.',
  previews: 'Share visual evidence with the model provider',
  previewsMeaning: 'Approved previews, close-ups, computed maps and local findings go to the displayed provider after Start. Shared maps can increase model usage within the existing allowance.',
  imageServices: 'Allow optional image services',
  imageServicesMeaning: 'An enabled service may receive the approved source, an accepted working result or the result selected for repair, with the original task mask and prompt. When supported, the whole captured original may also accompany a working result or a result needing revision as a read-only reference to that same service. The original mask still limits final edits. All image requests use this task’s existing allowance; references can add image-service input usage. Allowance is an upper estimate, not an invoice.',
  maximumCost: 'Maximum image-service cost',
  maximumModelCost: 'Maximum model cost (USD)',
  modelCostMeaning: 'Shared across this assignment for planning, review and repair. Reservations are upper estimates; your provider determines the final charge.',
  modelAllowance: (amount: string) => `Model allowance: ${amount}`,
  routing: (routine: string, repair: string, critic: string, expert: string, repairLimit: number, concurrency: number) => `Familiar planning: ${routine}. Method development and repair: ${repair}. Routine review: ${critic}. One-off image-service results, first method examples and uncertain review: ${expert}. Up to ${countNoun(repairLimit, 'repair request')} per task; ${countNoun(concurrency, 'independent model request')} can run at once.`,
  routingReservations: (routine: string, repair: string, critic: string, expert: string) => `Each familiar planning request reserves up to ${routine}; method development or repair ${repair}; routine review ${critic}; one-off image-service result, first method example or uncertain review ${expert}.`,
  showSetup: 'Show Setup',
  hideSetup: 'Hide Setup',
  summary: 'Task setup summary',
  noPhoto: 'No photo selected',
  visualEvidenceOn: 'Visual evidence sharing is on.',
  visualEvidenceOff: 'Visual evidence sharing is off.',
  imageServicesOn: 'Optional image services are allowed.',
  imageServicesOff: 'Optional image services are off.',
  heldBeforePlanner: 'Held before planning the next step.',
  heldBeforeCritic: 'Held before model review of the selected result.',
  heldBeforeImageEdit: 'Held before an image-service request.',
});

export const GENERAL_IMAGE_PROGRESS_COPY = Object.freeze({
  progress: 'Task Progress',
  timeLeft: 'Time left',
  reviewTimeLeft: 'Time left to review or continue',
  recordedOutcomeTime: 'Task activity has ended. The time limit still applies to keeping a result or continuing work.',
  taskTimeContinues: 'The task time limit continues while held.',
  pace: 'Task Pace',
  paceUntilAcceptedMeaning: 'Pauses after the first accepted result.',
  paceUntilCompleteMeaning: 'Continues while requirements remain and limits allow.',
  paceEachCandidateMeaning: 'Pauses before each result review.',
  details: 'Task usage and pace',
  task: (step: number, maximum: number) => `Task ${step} of ${maximum}`,
  candidate: 'result',
  modelCall: 'model call',
  experiment: 'experiment',
  inspection: 'inspection request',
  attempts: (count: number) => `Local attempts (${count})`,
  attemptMeaning: (count: number, noProgressStreak: number) => `${countNoun(count, 'attempt')} recorded locally.${noProgressStreak > 0 ? ` ${countNoun(noProgressStreak, 'attempt')} since the latest accepted verdict or task start.` : ''}`,
  attemptEntry: (sequence: number, kind: string, outcome: string) => `Attempt ${sequence} · ${kind} · ${outcome}`,
  attemptCandidate: (candidateId: string) => `Result: ${candidateId}`,
  attemptRequirements: (requirementIds: readonly string[]) => `Attempted: ${requirementIds.join(', ') || 'none'}`,
  attemptReview: (review: string | null) => `Verdict: ${review ?? 'not reviewed'}`,
  attemptNote: (note: string) => `Local note: ${note}`,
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

export function generalImagePaceMeaning(pace: GeneralImagePace): string {
  if (pace === 'until-complete') return GENERAL_IMAGE_PROGRESS_COPY.paceUntilCompleteMeaning;
  if (pace === 'each-candidate') return GENERAL_IMAGE_PROGRESS_COPY.paceEachCandidateMeaning;
  return GENERAL_IMAGE_PROGRESS_COPY.paceUntilAcceptedMeaning;
}

export function generalImageWorkerSummary(worker: GeneralImageWorkerStatus | null): string {
  if (!worker) return GENERAL_IMAGE_SETUP_COPY.workerUnavailable;
  return worker.runtime === 'ready' && worker.providerReady
    ? `${GENERAL_IMAGE_SETUP_COPY.workerReady} ${worker.workerId} · ${worker.provider} / ${worker.model}`
    : GENERAL_IMAGE_SETUP_COPY.workerUnavailable;
}

export function generalImageRoutingSummary(worker: GeneralImageWorkerStatus | null): string | null {
  if (!worker || !worker.providerReady) return null;
  const policy = worker.modelRouting;
  return `${GENERAL_IMAGE_SETUP_COPY.routing(policy.routine.model, policy.repair.model, policy.critic.model, policy['expert-critic'].model, policy.maxRepairCallsPerTask, policy.maxConcurrentModelCalls)} ${GENERAL_IMAGE_SETUP_COPY.routingReservations(generalImageModelMoney(policy.routine.maxCostMicrosPerCall), generalImageModelMoney(policy.repair.maxCostMicrosPerCall), generalImageModelMoney(policy.critic.maxCostMicrosPerCall), generalImageModelMoney(policy['expert-critic'].maxCostMicrosPerCall))}`;
}

export function generalImageModelMoney(micros: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(Math.max(0, micros) / 1_000_000);
}

export function generalImageModelAllowanceCopy(reservedMicros: number, allowanceMicros: number): string {
  const remaining = Math.max(0, allowanceMicros - reservedMicros);
  return `${generalImageModelMoney(reservedMicros)} reserved or used · ${generalImageModelMoney(remaining)} remaining`;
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
  return `${base} ${worker.imageService.provider} / ${worker.imageService.model}: up to ${formatMoney(worker.imageService.maxCostMicrosPerCall)} per request.`;
}

export function generalImageAllowanceCopy(reservedMicros: number, allowanceMicros: number | null): string | null {
  if (allowanceMicros === null) return null;
  const remaining = Math.max(0, allowanceMicros - reservedMicros);
  return `${formatMoney(reservedMicros)} reserved or used · ${formatMoney(remaining)} remaining`;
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

export const GENERAL_IMAGE_INTERMEDIATE_SETUP_COPY = Object.freeze({
  title: 'Private Intermediate Images',
  enable: 'Allow auxiliary work across the source image',
  meaning: 'The paired image service may use the whole source image to create a private intermediate, including areas outside the final edit mask. The original selection and mask still limit changes in the final result.',
  sharing: 'The disclosed image service and independent reviewer receive the source and intermediate evidence. Intermediates cannot be kept as editor results.',
  reviewer: (model: string, ceiling: string) => `Independent intermediate reviewer: ${model}. Maximum per use review: ${ceiling}, within the model allowance.`,
  limits: 'Available only at Start: one generation, one use review and one composition. Image and model work use the existing task allowances.',
  unavailable: 'The paired worker does not provide the required image and independent-review adapters.',
  sourceRequired: 'Capture a source image before enabling auxiliary work.',
  sourceTooLarge: (maximum: number) => `Auxiliary work supports a source of at most ${countNoun(maximum, 'pixel')}.`,
  sharingRequired: 'Enable visual evidence sharing and image services before enabling auxiliary work.',
  allowanceRequired: 'Increase the existing image and model allowances to cover generation and independent reviews.',
  incompatible: 'Auxiliary work requires a new task using only the captured source and optional final mask, without reference images, a repair or collection handoff, or selected methods.',
  methodsConflict: 'Project methods were selected for this task. Choose manual method selection with no methods, or turn off auxiliary work before Start.',
  admissionFailed: 'The source and final mask could not be bound for auxiliary work. Capture them again before Start.',
});

export const GENERAL_IMAGE_INTERMEDIATE_ACTIVITY_COPY = Object.freeze({
  title: 'Private Auxiliary Work',
  meaning: 'An intermediate is only preparation material. Its usability review does not approve the final edit or keep anything in the document.',
  finalReview: 'Checking the final result',
  stage: Object.freeze({
    available: 'Auxiliary work available within the initial grant',
    generating: 'Generating an intermediate',
    ready: 'Intermediate generated; use review pending',
    reviewing: 'Checking intermediate usability',
    usable: 'Intermediate usable for the reviewed composition',
    consuming: 'Composing a final result',
    consumed: 'Composition finished; final result review is separate',
    rejected: 'Intermediate use declined',
    failed: 'Auxiliary work failed',
    retired: 'Auxiliary work retired',
  }),
  remaining: (generations: number, reviews: number, compositions: number) => `Remaining: ${countNoun(generations, 'generation')} · ${countNoun(reviews, 'use review')} · ${countNoun(compositions, 'composition')}`,
  imageReserved: (money: string, calls: number) => `Image-service reservation: ${money} across ${countNoun(calls, 'call')}`,
  modelReserved: (money: string, calls: number) => `Model reservation: ${money} across ${countNoun(calls, 'call')}`,
  modelHeld: (money: string, calls: number) => `Held for undispatched reviews: ${money} across ${countNoun(calls, 'call')}`,
  accountingMeaning: 'These amounts use the existing task allowances. Reservations can include uncertain spend; held review capacity has not been dispatched. Neither is a provider invoice.',
});
