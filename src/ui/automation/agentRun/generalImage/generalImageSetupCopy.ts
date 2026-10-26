import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { GeneralImageActiveRequest, GeneralImagePace, GeneralImageTaskPhase, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_SETUP_COPY = Object.freeze({
  setup: 'Task Setup',
  setupMeaning: 'Set the task boundary before you start. These choices become read-only after the task begins.',
  step: (number: number, title: string) => `Step ${String(number)}: ${title}`,
  goal: 'Desired Result',
  pairing: 'Paired Worker',
  pairingAddress: 'Pairing address',
  pairingMeaning: 'This address stays in this browser session. Checking it does not share task images.',
  checkWorker: 'Check Paired Worker',
  checkingWorker: 'Checking…',
  workerReady: 'Paired worker is ready.',
  workerUnavailable: 'The paired worker is unavailable.',
  photoAndAssets: 'Photo and Assets',
  useCurrentPhoto: 'Use Current Photo',
  addReference: 'Add Reference',
  addMask: 'Add Mask',
  currentPhotoMeaning: 'Capture the current composite only when you select this button.',
  maskMeaning: 'Transparent mask pixels stay protected. Nontransparent pixels may change.',
  remove: 'Remove',
  sharing: 'Sharing and Allowance',
  noSharing: 'No image bytes will leave this device until you start the task.',
  modelSharing: 'Start shares your prompt, image names, dimensions, and local measurements with the displayed model provider. Model charges may apply: up to 24 requests per task and 192 requests per assignment. Generated code may return to that same provider for debugging even when visual evidence sharing is off. Full image pixels go to the local worker for computation.',
  previews: 'Share visual evidence with the model provider',
  previewsMeaning: 'Approved previews, close-ups, and local findings go to the displayed provider after Start.',
  imageServices: 'Allow optional image services',
  imageServicesMeaning: 'An enabled service may receive the approved source, mask, and prompt. This allowance is an upper estimate, not an invoice.',
  maximumCost: 'Maximum image-service cost',
  showSetup: 'Show Setup',
  hideSetup: 'Hide Setup',
  summary: 'Task setup summary',
  noPhoto: 'No photo selected',
  visualEvidenceOn: 'Visual evidence sharing is on.',
  visualEvidenceOff: 'Visual evidence sharing is off.',
  imageServicesOn: 'Optional image services are allowed.',
  imageServicesOff: 'Optional image services are off.',
  heldBeforePlanner: 'Held before planning the next step.',
  heldBeforeCritic: 'Held before model review of the selected candidate.',
  heldBeforeImageEdit: 'Held before an image-service request.',
});

export const GENERAL_IMAGE_PROGRESS_COPY = Object.freeze({
  progress: 'Task Progress',
  status: 'Status',
  now: 'Now',
  timeLeft: 'Time left',
  taskTimeContinues: 'The task time limit continues while held.',
  noRequest: 'Waiting for the next safe step',
  pace: 'Task Pace',
  paceMeaning: 'Choose when this bounded task pauses for you.',
  paceUntilAcceptedMeaning: 'Pauses after the first accepted candidate.',
  paceUntilCompleteMeaning: 'Continues only while requirements remain and capacity is available.',
  paceEachCandidateMeaning: 'Pauses before each candidate review.',
  counts: 'Task usage',
  task: (step: number, maximum: number) => `Task ${String(step)} of ${String(maximum)}`,
  candidate: 'candidate',
  modelCall: 'model call',
  experiment: 'experiment',
  inspection: 'close-up',
  held: 'Held at a safe boundary',
  attempts: (count: number) => `Local attempts (${String(count)})`,
  attemptMeaning: (count: number, noProgressStreak: number) => `${countNoun(count, 'attempt')} recorded locally.${noProgressStreak > 0 ? ` ${countNoun(noProgressStreak, 'recent attempt')} made no progress.` : ''}`,
  attemptEntry: (sequence: number, kind: string, outcome: string) => `Attempt ${String(sequence)} · ${kind} · ${outcome}`,
  attemptCandidate: (candidateId: string) => `Candidate: ${candidateId}`,
  attemptRequirements: (requirementIds: readonly string[]) => `Requirements: ${requirementIds.join(', ') || 'none'}`,
  attemptReview: (review: string | null) => `Review: ${review ?? 'not reviewed'}`,
  attemptNote: (note: string) => `Local note: ${note}`,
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

export function generalImageAssetSummary(name: string, width: number, height: number, role: string): string {
  return `${role}: ${name} (${dimensionText(width, height)})`;
}

export function generalImagePhaseStatusCopy(phase: GeneralImageTaskPhase, status: string): string {
  return `${GENERAL_IMAGE_PROGRESS_COPY.status}: ${status}.`;
}

export function generalImageRequestCopy(request: GeneralImageActiveRequest | null, copy: Readonly<Record<GeneralImageActiveRequest['kind'], string>>, now: number): string {
  if (!request) return GENERAL_IMAGE_PROGRESS_COPY.noRequest;
  const elapsed = Math.max(0, Math.floor((now - request.startedAt) / 1_000));
  return `${copy[request.kind]} · ${formatSeconds(elapsed)} elapsed`;
}

export function generalImageTimeLeftCopy(deadlineAt: number | null, now: number): string {
  if (deadlineAt === null) return 'Not started';
  return formatSeconds(Math.max(0, Math.ceil((deadlineAt - now) / 1_000)));
}

export function generalImageUsedCountCopy(value: number, maximum: number, noun: string): string {
  const nounOnly = countNoun(maximum, noun).replace(/^\d+\s/, '');
  return `${String(Math.max(0, Math.floor(value)))} / ${String(maximum)} ${nounOnly} used`;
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
  return minutes > 0 ? `${String(minutes)}m ${String(remainder)}s` : `${String(remainder)}s`;
}

function formatMoney(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(Math.max(0, value) / 1_000_000);
}
