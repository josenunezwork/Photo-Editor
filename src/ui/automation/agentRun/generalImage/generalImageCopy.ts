import { countNoun } from '@/lib/shell/copyFormat';
import { generalImageMoney } from './generalImageMoney';
export { generalImageMoney } from './generalImageMoney';
import type { GeneralImageActiveRequest, GeneralImageMeasurement, GeneralImageTaskPhase, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_STATUS_COPY: Readonly<Record<GeneralImageTaskPhase, string>> = Object.freeze({ idle: 'Setup', planning: 'Planning', experimenting: 'Trying an edit', reviewing: 'Checking the result', 'needs-input': 'Needs your answer', ready: 'Result ready', partial: 'Partial result', unsupported: 'Unsupported request', expired: 'Time limit reached', stopped: 'Stopped', held: 'Paused', failed: 'Could not finish', publishing: 'Saving to your document', published: 'Result kept' });
export const GENERAL_IMAGE_REQUEST_COPY: Readonly<Record<GeneralImageActiveRequest['kind'], string>> = Object.freeze({ 'worker-status': 'Checking the connection', retire: 'Closing the earlier request', planner: 'Planning next step', critic: 'Checking the result', experiment: 'Trying an edit', 'image-edit': 'Requesting image edit', 'image-variants-select': 'Checking image variant choices', 'image-variants-finish': 'Finishing image variants', region: 'Finding the object', compose: 'Staging editable composition', capture: 'Capturing current photo', publish: 'Saving to your document' });

export const GENERAL_IMAGE_COPY = Object.freeze({
  launch: 'Set Up the Engine',
  close: 'Close Request and Return to Ask',
  backToAsk: 'Back to Ask',
  reviewNeedsUpdate: 'Needs new review',
  cancel: 'Cancel',
  preparingTask: 'Preparing selected assets.',
  goalRequired: 'Describe the result you want before starting.',
  directionRefused: 'Direction not sent: the request changed before it could be accepted. Your draft is kept.',
  directionExpired: 'Direction not sent: the time limit was reached. Your draft is kept.',
  directionOutOfModelCalls: 'Direction not sent: this request has used all of its model calls. Your draft is kept.',
  directionStartedNotice: 'Direction accepted. Work is starting.',
  directionQueuedNotice: 'Your direction applies from the next draft.',
  directionReplacedNotice: 'Your new direction replaces the queued one and applies from the next draft.',
  directionAppliesNext: 'Applies from the next draft.',
  withYourDirection: 'With your direction',
  pressEscAgainToDiscard: 'Press Esc again to discard',
  discardedPending: 'Discarded',
  undoDiscard: 'Undo',
  held: 'Paused. The time limit continues.',
  checkHistory: 'Use View Photo to review kept layers and Undo history before another request.',
  reviewOutdated: 'Review is for an earlier direction. Review this result yourself or resume.',
  discardResult: 'Discard',
  finalMinuteWarning: 'Less than two minutes remain for this request.',
  notYetModelReviewed: 'Model review is pending.',
  newAssignmentTitle: 'Start a New Request',
  newAssignmentConfirm: 'Start New Request',
  newAssignmentMeaning: 'The result that is not kept and any queued direction are discarded. Your words stay in the box; kept layers and Undo stay in the document.',
  newTask: 'New Request',
  title: 'Engine',
  start: 'Start',
  startAgain: 'Start Again',
  unconfirmedHoldsHeading: 'Unconfirmed holds',
  clearUnconfirmedHold: (amount: string) => `I checked my provider account: clear this (${amount})`,
  spendLedgerUnreadable: 'The spending record could not be read. Check your provider account before starting another request.',
  spendLedgerLocked: 'The spending record is in use or unavailable. Your photo is unchanged. Check other requests and try again.',
  startNewSpendingRecord: 'Start a new spending record',
  priorSpendUnknown: 'Earlier spending on this allowance is unknown.',
  invalidUsageNotice: 'The service returned an unusable usage figure for an image, so it was settled at the estimated price.',
  failedNoImageEstimateNotice: 'A failed image call returned no image or usage, so it was settled at the published single-image price (estimated).',
  notBilledFailureNotice: 'A failed image call returned an error with no image and was settled at $0 — not billed (provider documentation).',
  conflictingReceiptNotice: 'Conflicting receipts arrived for an image; the larger amount is counted.',
  unmatchedReceiptsNotice: (amount: string) => `${amount} from an unmatched service receipt is counted against this allowance.`,
  updateAllowanceLabel: 'Spending limit for this request',
  updateAllowanceAction: 'Update Limit',
  nothingHeld: 'Nothing is held.',
  lastResult: 'Last result',
  holdAtNextStep: 'Pause', cancelHold: 'Cancel Pause', resume: 'Resume', resumeWithDirection: 'Resume With Direction', sendDirection: 'Send', withdraw: 'Withdraw', pairAgain: 'Pair Again', paceUntilAccepted: 'First accepted result', paceUntilComplete: 'All requirements', paceEachCandidate: 'Each result', compareSideBySide: 'Side by Side', compareSwipe: 'Swipe', compareToggle: 'Toggle', compareChanges: 'Changes', compareProtectedArea: 'Protected Area',
  stop: 'Stop',
  keep: 'Keep This Result',
  continueAssignment: 'Continue Request',
  continueRemaining: 'Continue With Remaining Requirements',
  continuationDirection: 'Direction for the next request',
  question: 'Your Input',
  answer: 'Answer',
  candidates: 'Drafts',
  candidate: 'Draft',
  editableComposition: 'Editable layer composition staged',
  editableCompositionProposed: 'Editable composition preview only',
  rasterCandidate: 'Raster result',
  regions: 'Detected objects',
  regionDetails: (count: number) => `Inspect ${countNoun(count, 'object region')}`,
  regionCapabilities: (capabilities: readonly { modelId: string; scoreModes: readonly { promptKind: string }[] }[]) => capabilities.map(capability => `${capability.modelId}: ${capability.scoreModes.map(mode => mode.promptKind).join(' and ')} prompts`).join(' · '),
  regionName: (index: number) => `Region ${String(index)}`,
  regionBounds: (x: number, y: number, width: number, height: number) => `Source area ${String(x)}, ${String(y)} · ${String(width)} × ${String(height)} px.`,
  modelRegion: 'Model-created region.',
  derivedRegion: 'Derived from other regions; no model confidence applies.',
  regionProvenanceSummary: (detectedCount: number, inferredCount: number) =>
    inferredCount > 0
      ? `${countNoun(detectedCount, 'detected area')} · ${countNoun(inferredCount, 'inferred area')} (highlighted in amber)`
      : `${countNoun(detectedCount, 'detected area')}`,
  regionOverlay: (id: string) => `Source-bound overlay for region ${id}`,
  regionOverlayUnavailable: 'This region preview is no longer available.',
  outcome: 'Outcome',
  details: 'Details',
  moreWays: 'More Ways to Work',
  repeat: 'Do the Same to Other Photos',
  kept: 'Kept.',
  refineKept: 'Refine This Result',
  keptUndone: 'Undone. Your photo is back as it was.',
  undoKeep: 'Undo',
  expressConnecting: 'Connecting to the engine…',
  expressCapturing: 'Capturing your photo…',
  expressStarting: 'Starting…',
  expressImageServiceChanged: 'The engine’s image service has changed since your last request. Check What Is Shared, then start.',
  engineBounds: (minutes: number, allowance: string, imageAllowance: string | null = null) => `Each request can run for up to ${String(minutes)} minutes and spend up to ${allowance} on the model${imageAllowance === null ? '' : `; ${imageAllowance} is the image reservation limit, and the provider’s final charge could exceed it`}. You can stop it at any time.`,
  engineOptions: 'Engine Options',
  engineDisconnect: 'Disconnect',
  currentRequirements: (count: number) => `${countNoun(count, 'requirement')} currently met in this result.`,
  historicalKeeps: (count: number) => `${countNoun(count, 'historical kept step')}.`,
  openRequirements: (count: number) => `${countNoun(count, 'requirement')} still open.`,
  localFindings: 'Measurements',
  reviewBasis: 'How this was checked',
  modelAccepted: 'The model accepted this result after checking previews of your photo.',
  resultNeedsChanges: 'This draft needs changes. Inspect it before keeping.',
  notReviewed: 'Unreviewed: no previews of your photo were shared with the model.',
  reviewUnconfirmed: 'Model review did not confirm this result. Review it yourself before keeping.',
  hardChecksPassed: 'Automatic checks passed.',
  hardChecksFailed: 'Automatic checks failed; this result cannot be kept.',
  unavailable: 'The image engine could not connect. Your photo is unchanged. Check that it is running and the address is correct, then connect again.',
  modelAllowanceRequired: (amount: string) => `Set the model allowance to at least ${amount} before starting.`,
  workerUpdateRequired: 'Update the paired engine before starting.',
  noSource: 'Add a source image or capture the current photo before starting.',
  noPairing: 'Enter a pairing address before starting.',
  maskDimensions: 'Mask dimensions must match the source.',
  maskCoverage: 'A mask needs transparent protected and nontransparent editable pixels.',
  possibleFollowupHold: (hold: string) => `If the image service runs · ${hold}`,
  selectionCaptureInvalid: 'The captured selection could not be used. Capture the current photo again.',
  taskAssetLimit: 'The photo, mask and reference images exceed the supported size or count.',
  decodeFailed: 'This image could not be decoded.',
});

export function generalImagePaidHoldSummary(count: number, perImageMicros: number): string {
  const images = Math.max(1, Math.floor(count));
  const hold = generalImageMoney(Math.max(0, images * perImageMicros));
  return `${countNoun(images, 'image')} · up to ${hold} held`;
}

export function formatPendingPaidActionDisclosure(description: Readonly<{ images: number; heldMicros: number; tries?: number }>): string | null {
  if (description.images <= 0 || description.heldMicros <= 0) return null;
  const hold = generalImageMoney(description.heldMicros);
  const image = countNoun(description.images, 'image');
  // A single image with no second try reads exactly as before.
  if (description.tries === undefined) return `${image} · up to ${hold} held`;
  // A turn that may ask the service again still makes one image; the hold is the most all its tries take together.
  return description.tries > 1
    ? `${image} · up to ${String(description.tries)} tries · up to ${hold} held in total`
    : `${image} · 1 try · up to ${hold} held`;
}

export function generalImageServiceHoldCopy(
  service: GeneralImageWorkerStatus['imageService'],
  typicalMicros: number | null = null,
): string {
  if (!service) return '';
  const typical = typicalMicros !== null && Number.isSafeInteger(typicalMicros) && typicalMicros > 0
    ? ` (about ${generalImageMoney(typicalMicros)} so far)`
    : '';
  return `Up to ${generalImageMoney(service.maxCostMicrosPerCall)} is held for each image; you pay what the service reports${typical}. An empty reply may retry once within your spending limit.`;
}

export function generalImageAllowanceInsufficientReason(
  remainingMicros: number,
  allowanceMicros: number,
  requiredHoldMicros: number,
  count: 1 | 3 = 1,
): string {
  const left = generalImageMoney(Math.max(0, remainingMicros), 'left');
  const total = generalImageMoney(Math.max(0, allowanceMicros));
  const needed = generalImageMoney(Math.max(0, requiredHoldMicros));
  const subject = count === 3 ? 'three images need' : 'one image needs';
  return `${left} left of ${total}; ${subject} ${needed} held.`;
}

export function generalImageTerminalSpentCopy(
  spentMicros: number,
  allowanceMicros: number | null,
  estimated = false,
): string {
  if (spentMicros <= 0) return 'Nothing was spent.';
  const word = estimated ? 'estimated' : 'spent';
  if (allowanceMicros !== null && allowanceMicros > 0) {
    return `${generalImageMoney(spentMicros)} ${word} of ${generalImageMoney(allowanceMicros)}.`;
  }
  return `${generalImageMoney(spentMicros)} ${word}.`;
}

export function generalImageTerminalHeldCopy(heldMicros: number): string {
  return heldMicros > 0
    ? `${generalImageMoney(heldMicros)} held temporarily while checking the final cost.`
    : GENERAL_IMAGE_COPY.nothingHeld;
}

function serviceReservation(
  service: GeneralImageWorkerStatus['imageService'],
  typicalMicros: number | null = null,
): string {
  return service ? ` ${service.provider} / ${service.model}: ${generalImageServiceHoldCopy(service, typicalMicros)}` : '';
}

export function generalImageCostDisclosure(
  micros: number,
  service: GeneralImageWorkerStatus['imageService'],
  typicalMicros: number | null = null,
): string {
  return `${generalImageMoney(micros)} total image-service allowance.${serviceReservation(service, typicalMicros)}`;
}

export function generalImageAssignmentCostDisclosure(
  reservedMicros: number,
  allowanceMicros: number,
  service: GeneralImageWorkerStatus['imageService'],
  typicalMicros: number | null = null,
): string {
  const remaining = Math.max(0, allowanceMicros - reservedMicros);
  const reservation = `${generalImageMoney(reservedMicros)} reserved or used from the image-service limit this request and its follow-ups share; ${generalImageMoney(remaining, 'left')} remains.`;
  return `${reservation}${serviceReservation(service, typicalMicros)}`;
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
