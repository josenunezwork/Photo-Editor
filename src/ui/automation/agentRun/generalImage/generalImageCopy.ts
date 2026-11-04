import { countNoun } from '@/lib/shell/copyFormat';
import type { GeneralImageActiveRequest, GeneralImageMeasurement, GeneralImageTaskPhase, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_STATUS_COPY: Readonly<Record<GeneralImageTaskPhase, string>> = Object.freeze({ idle: 'Setup', planning: 'Planning', experimenting: 'Testing local method', reviewing: 'Reviewing candidate', 'needs-input': 'Needs clarification', ready: 'Candidate ready', partial: 'Partial result', unsupported: 'Unsupported request', expired: 'Task expired', stopped: 'Task stopped', held: 'Held at a safe boundary', failed: 'Task failed', publishing: 'Publishing candidate', published: 'Candidate kept' });
export const GENERAL_IMAGE_REQUEST_COPY: Readonly<Record<GeneralImageActiveRequest['kind'], string>> = Object.freeze({ 'worker-status': 'Checking paired worker', retire: 'Retiring prior task', planner: 'Planning next step', critic: 'Reviewing candidate', experiment: 'Running local experiment', 'image-edit': 'Requesting image edit', 'image-variants-select': 'Checking image variant choices', 'image-variants-finish': 'Finishing image variants', region: 'Preparing object region', compose: 'Staging editable composition', capture: 'Capturing current photo', publish: 'Publishing candidate' });

export const GENERAL_IMAGE_COPY = Object.freeze({
  launch: 'General Image Task',
  launchMeaning: 'Explore image-editing requests with a paired local worker.',
  close: 'Close Task and Return to Ask',
  backToAsk: 'Back to Ask',
  reviewNeedsUpdate: 'Needs new review',
  cancel: 'Cancel',
  preparingTask: 'Preparing selected assets.',
  goalRequired: 'Describe the result you want before starting.',
  directionRefused: 'Direction not sent: the task changed before it could be accepted. Your draft is kept.',
  directionExpired: 'Direction not sent: the task time limit was reached. Your draft is kept.',
  directionOutOfModelCalls: 'Direction not sent: this task has used all of its model calls. Your draft is kept.',
  directionStartedNotice: 'Direction accepted. Work is starting.',
  directionQueuedNotice: 'Direction queued for the next safe boundary.',
  directionReplacedNotice: 'New direction replaces the queued one at the next safe boundary.',
  held: 'Held at a safe boundary. The time limit continues.',
  checkHistory: 'Use View Photo to review kept layers and Undo history before another task.',
  reviewOutdated: 'Review is for an earlier direction. Review this candidate yourself or resume.',
  finalMinuteWarning: 'Less than one minute remains for this task.',
  notYetModelReviewed: 'Model review is pending.',
  newAssignmentTitle: 'Start a New Assignment',
  newAssignmentConfirm: 'Start New Assignment',
  newAssignmentMeaning: 'Clears this session’s assignment context. Kept layers and Undo stay in the document.',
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
  question: 'Your Input',
  answer: 'Answer',
  candidates: 'Candidates',
  candidate: 'Candidate',
  editableComposition: 'Editable layer composition staged',
  editableCompositionProposed: 'Editable composition preview only',
  rasterCandidate: 'Raster candidate',
  regions: 'Object regions',
  regionDetails: (count: number) => `Inspect ${countNoun(count, 'object region')}`,
  regionCapabilities: (capabilities: readonly { modelId: string; scoreModes: readonly { promptKind: string }[] }[]) => capabilities.map(capability => `${capability.modelId}: ${capability.scoreModes.map(mode => mode.promptKind).join(' and ')} prompts`).join(' · '),
  regionName: (index: number) => `Region ${String(index)}`,
  regionBounds: (x: number, y: number, width: number, height: number) => `Source area ${String(x)}, ${String(y)} · ${String(width)} × ${String(height)} px.`,
  modelRegion: 'Model-created region.',
  derivedRegion: 'Derived from other regions; no model confidence applies.',
  regionOverlay: (id: string) => `Source-bound overlay for region ${id}`,
  regionOverlayUnavailable: 'This region preview is no longer available.',
  outcome: 'Outcome',
  currentRequirements: (count: number) => `${countNoun(count, 'requirement')} currently met in this candidate.`,
  historicalKeeps: (count: number) => `${countNoun(count, 'historical kept step')}.`,
  openRequirements: (count: number) => `${countNoun(count, 'requirement')} still open.`,
  localFindings: 'Local Findings',
  reviewBasis: 'Review basis',
  modelAccepted: 'Model accepted this candidate from shared evidence.',
  modelRequestedChanges: 'Model did not accept this candidate. Review it yourself before keeping.',
  notReviewed: 'Unreviewed: no visual evidence was shared with the model.',
  reviewUnconfirmed: 'Model review did not confirm this candidate. Review it yourself before keeping.',
  hardChecksPassed: 'Browser checks passed.',
  hardChecksFailed: 'Browser checks failed; this candidate cannot be kept.',
  unavailable: 'Worker unavailable. Check the pairing address and retry.',
  modelAllowanceRequired: (amount: string) => `Set the model allowance to at least ${amount} before starting.`,
  workerUpdateRequired: 'Update the paired worker before starting.',
  noSource: 'Add a source image or capture the current photo before starting.',
  noPairing: 'Enter a pairing address before starting.',
  maskDimensions: 'Mask dimensions must match the source.',
  maskCoverage: 'A mask needs transparent protected and nontransparent editable pixels.',
  selectionCaptureInvalid: 'The captured selection could not be used. Capture the current photo again.',
  taskAssetLimit: 'The photo, mask and task assets exceed the supported size or count.',
  decodeFailed: 'This image could not be decoded.',
});

export function generalImageMoney(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value / 1_000_000);
}

function serviceReservation(service: GeneralImageWorkerStatus['imageService']): string {
  return service ? ` ${service.provider} / ${service.model}: up to ${generalImageMoney(service.maxCostMicrosPerCall)} reserved per call.` : '';
}

export function generalImageCostDisclosure(micros: number, service: GeneralImageWorkerStatus['imageService']): string {
  return `${generalImageMoney(micros)} total image-service allowance.${serviceReservation(service)}`;
}

export function generalImageAssignmentCostDisclosure(reservedMicros: number, allowanceMicros: number, service: GeneralImageWorkerStatus['imageService']): string {
  const remaining = Math.max(0, allowanceMicros - reservedMicros);
  const reservation = `${generalImageMoney(reservedMicros)} reserved or used from the shared assignment allowance; ${generalImageMoney(remaining)} remains.`;
  return `${reservation}${serviceReservation(service)}`;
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
