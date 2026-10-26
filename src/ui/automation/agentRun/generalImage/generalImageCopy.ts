import { countNoun } from '@/lib/shell/copyFormat';
import type { GeneralImageActiveRequest, GeneralImageMeasurement, GeneralImageTaskPhase, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_STATUS_COPY: Readonly<Record<GeneralImageTaskPhase, string>> = Object.freeze({ idle: 'Setup', planning: 'Planning', experimenting: 'Testing local method', reviewing: 'Reviewing candidate', 'needs-input': 'Needs clarification', ready: 'Candidate ready', partial: 'Partial result', unsupported: 'Unsupported request', expired: 'Task expired', stopped: 'Task stopped', held: 'Held at a safe boundary', failed: 'Task failed', publishing: 'Publishing candidate', published: 'Candidate kept' });
export const GENERAL_IMAGE_REQUEST_COPY: Readonly<Record<GeneralImageActiveRequest['kind'], string>> = Object.freeze({ 'worker-status': 'Checking paired worker', retire: 'Retiring prior task', planner: 'Planning next step', critic: 'Reviewing candidate', experiment: 'Running local experiment', 'image-edit': 'Requesting image edit', capture: 'Capturing current photo', publish: 'Publishing candidate' });

export const GENERAL_IMAGE_COPY = Object.freeze({
  launch: 'General Image Task',
  launchMeaning: 'Use a paired local worker to explore a broader image-editing request.',
  close: 'Close Task and Return to Ask',
  backToAsk: 'Back to Ask',
  reviewNeedsUpdate: 'Needs new review',
  cancel: 'Cancel',
  preparingTask: 'Preparing the selected task assets.',
  goalRequired: 'Describe the result you want before starting.',
  directionRefused: 'That direction could not be queued at this task boundary.',
  directionQueuedNotice: 'Your direction is queued for the next safe task boundary.',
  directionReplacedNotice: 'Your newer direction replaces the pending direction for the next safe task boundary.',
  held: 'The task is held at a safe boundary. The time limit continues.',
  checkHistory: 'Use View Photo to check the kept layers and Undo history before starting another task.',
  reviewOutdated: 'This review belongs to an earlier direction. Review this candidate yourself or resume the task.',
  finalMinuteWarning: 'Less than one minute remains for this task.',
  notYetModelReviewed: 'This candidate has not yet been reviewed by the model.',
  newAssignmentTitle: 'Start a New Assignment',
  newAssignmentConfirm: 'Start New Assignment',
  newAssignmentMeaning: 'This clears the in-memory assignment context. Kept layers and Undo remain available in the document.',
  newTask: 'New Task',
  title: 'General Image Task',
  start: 'Start Task',
  holdAtNextStep: 'Hold at Next Step', cancelHold: 'Cancel Hold', resume: 'Resume', resumeWithDirection: 'Resume With Direction', sendDirection: 'Send Direction', withdraw: 'Withdraw', pairAgain: 'Pair Again', paceUntilAccepted: 'First accepted candidate', paceUntilComplete: 'All requirements', paceEachCandidate: 'Each candidate', compareSideBySide: 'Side by Side', compareSwipe: 'Swipe', compareToggle: 'Toggle', compareChanges: 'Changes', compareProtectedArea: 'Protected Area',
  stop: 'Stop Task',
  keep: 'Keep Selected Candidate',
  keepAfterReview: 'Keep After My Review',
  continueAssignment: 'Continue Assignment',
  continueRemaining: 'Continue With Remaining Requirements',
  continuationDirection: 'Direction for the next task',
  question: 'The worker needs clarification.',
  answer: 'Answer',
  activity: 'Activity',
  candidates: 'Candidates',
  candidate: 'Candidate',
  outcome: 'Outcome',
  currentRequirements: (count: number) => `${countNoun(count, 'requirement')} currently met in this candidate.`,
  historicalKeeps: (count: number) => `${countNoun(count, 'historical kept step')}.`,
  openRequirements: (count: number) => `${countNoun(count, 'requirement')} still open.`,
  localFindings: 'Local Findings',
  reviewBasis: 'Review basis',
  modelAccepted: 'Model accepted this candidate after reviewing the shared evidence.',
  modelReviewInProgress: 'The model is reviewing the shared evidence.',
  modelRequestedChanges: 'The model did not accept this candidate. You may keep it only after your review.',
  notReviewed: 'No visual evidence was shared with the model, so this candidate is unreviewed.',
  criticUnavailable: 'The critic was unavailable, so this candidate is unreviewed.',
  hardChecksPassed: 'Browser checks passed.',
  hardChecksFailed: 'Browser checks failed. This candidate cannot be kept.',
  unavailable: 'The paired worker is unavailable. Check the pairing address and try again.',
  workerUpdateRequired: 'Update the paired worker before starting this task.',
  noSource: 'Add a source image or capture the current photo before starting.',
  noPairing: 'Enter a pairing address before starting.',
  maskDimensions: 'A mask must have the same dimensions as the source image.',
  maskCoverage: 'A mask needs both transparent protected pixels and nontransparent editable pixels.',
  decodeFailed: 'This image could not be decoded.',
  uncertain: 'The publication result is uncertain. Check the document before trying again.',
});

export function generalImageCostDisclosure(micros: number, service: GeneralImageWorkerStatus['imageService']): string {
  const money = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value / 1_000_000);
  return `${money(micros)} total image-service allowance.${service ? ` ${service.provider} / ${service.model}: up to ${money(service.maxCostMicrosPerCall)} reserved per call.` : ''}`;
}

export function generalImageAssignmentCostDisclosure(reservedMicros: number, allowanceMicros: number, service: GeneralImageWorkerStatus['imageService']): string {
  const money = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value / 1_000_000);
  const remaining = Math.max(0, allowanceMicros - reservedMicros);
  const reservation = `${money(reservedMicros)} reserved or used from the shared assignment allowance; ${money(remaining)} remains.`;
  return `${reservation}${service ? ` ${service.provider} / ${service.model}: up to ${money(service.maxCostMicrosPerCall)} reserved per call.` : ''}`;
}
export function generalImageMeasurementCopy(measurement: GeneralImageMeasurement): string {
  const preservation = measurement.maxOutsideMaskDelta === null ? 'No mask was supplied.' : measurement.maxOutsideMaskDelta === 0 ? 'Protected mask pixels remained unchanged.' : `Protected mask pixels changed by up to ${measurement.maxOutsideMaskDelta}.`;
  return `Changed ${countNoun(measurement.changedPixels, 'pixel')} of ${countNoun(measurement.totalPixels, 'pixel')}. ${preservation}`;
}

export function generalImageProgramFindingCopy(summary: string, measurements: Readonly<Record<string, number>>): string {
  const number = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 });
  const values = Object.entries(measurements).map(([name, value]) => `${name}: ${number.format(value)}`);
  return values.length === 0 ? summary : `${summary} ${values.join(', ')}`;
}
