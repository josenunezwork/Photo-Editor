import { countNoun } from '@/lib/shell/copyFormat';
import { AGY_IMAGE_NOMINAL_CEILING_MICROS, AGY_PLAN_REQUEST, AGY_PLAN_USE } from '@/lib/automation/generalImage/agyPlan';
import { generalImageMoney } from './generalImageMoney';
export { generalImageMoney } from './generalImageMoney';
import type { GeneralImageActiveRequest, GeneralImageMeasurement, GeneralImageTaskPhase, GeneralImageTaskView, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageStopNotice } from './useGeneralImageArrivalNotice';

export const GENERAL_IMAGE_STATUS_COPY: Readonly<Record<GeneralImageTaskPhase, string>> = Object.freeze({ idle: 'Setup', planning: 'Planning', experimenting: 'Trying an edit', reviewing: 'Checking the result', 'needs-input': 'Needs your answer', ready: 'Result ready', partial: 'Partial result', unsupported: 'Unsupported request', expired: 'Time limit reached', stopped: 'Stopped', held: 'Paused', failed: 'Could not finish', publishing: 'Saving to your document', published: 'Result kept' });
export const GENERAL_IMAGE_REQUEST_COPY: Readonly<Record<GeneralImageActiveRequest['kind'], string>> = Object.freeze({ 'worker-status': 'Checking the connection', retire: 'Closing the earlier request', planner: 'Planning next step', critic: 'Checking the result', experiment: 'Trying an edit', 'image-edit': 'Requesting image edit', 'image-variants-select': 'Checking image variant choices', 'image-variants-finish': 'Finishing image variants', region: 'Finding the object', compose: 'Staging editable composition', capture: 'Capturing current photo', publish: 'Saving to your document' });

export const GENERAL_IMAGE_COPY = Object.freeze({
  launch: 'Image Engine…',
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
  held: 'Paused. The time limit keeps running.',
  checkHistory: 'Use View Photo to review kept layers and Undo history before another request.',
  reviewOutdated: 'Review is for an earlier direction. Review this result yourself or resume.',
  discardResult: 'Discard',
  finalMinuteWarning: 'Less than two minutes remain for this request.',
  notYetModelReviewed: 'Model review is pending.',
  newAssignmentTitle: 'Start a New Request',
  newAssignmentConfirm: 'Start New Request',
  newAssignmentMeaning: 'The result that is not kept and any queued direction are discarded. Your words stay in the box; kept layers and Undo stay in the document.',
  leaveEngineTitle: 'Leave This Request?',
  leaveEngineRunning: 'Leaving stops the running request and discards any unkept draft. Kept layers and Undo stay in the document.',
  leaveEngineUnkept: 'Leaving discards the unkept result and any queued direction. Kept layers and Undo stay in the document.',
  stayInRequest: 'Stay',
  leaveEngineConfirm: 'Leave Request',
  newTask: 'New Request',
  title: 'Image Engine',
  subtitle: '',
  start: 'Start',
  startAgain: 'Start Again',
  unconfirmedHoldsHeading: 'Unconfirmed holds',
  clearUnconfirmedHold: (amount: string) => `I checked my provider account: clear this (${amount})`,
  clearUnconfirmedAgy: 'Clear this request',
  spendLedgerUnreadable: 'The spending record could not be read. Check your provider account before starting another request.',
  spendLedgerLocked: 'The spending record is in use or unavailable. Your photo is unchanged. Check other requests and try again.',
  startNewSpendingRecord: 'Start a new spending record',
  newSpendingRecordLimits: 'A new record sets each spending limit to $5, or keeps your lower limit if it can still be read. Check Spending limits afterwards.',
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
  holdAtNextStep: 'Pause After This Draft', cancelHold: 'Cancel Pause', resume: 'Resume', resumeWithDirection: 'Resume With Direction', sendDirection: 'Send', withdraw: 'Withdraw', pairAgain: 'Pair Again', paceUntilAccepted: 'First accepted result', paceUntilComplete: 'All requirements', paceEachCandidate: 'Each result', compareSideBySide: 'Side by Side', compareSwipe: 'Swipe', compareToggle: 'Toggle', compareChanges: 'Changes', compareProtectedArea: 'Protected Area',
  stop: 'Stop',
  keep: 'Keep',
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
  exportKept: 'Export…',
  exportKeptUnavailable: 'Export is not available right now.',
  keptUndone: 'Undone. Your photo is back as it was.',
  undoKeep: 'Undo',
  keepAgain: 'Keep Again',
  keepAgainChanged: 'Not kept: the photo changed after this result was made.',
  keepAgainUnconfirmed: 'Keep could not be confirmed. Check the photo.',
  keepAgainFailed: 'Not kept. Try again.',
  expressConnecting: 'Connecting to the engine…',
  expressCapturing: 'Capturing your photo…',
  expressStarting: 'Starting…',
  expressImageServiceChanged: 'The engine’s image service has changed since your last request. Check “What leaves this device”, then start.',
  engineBounds: (minutes: number, allowance: string, imageAllowance: string | null = null) => `Each request can run for up to ${String(minutes)} minutes and spend up to ${allowance} on the model${imageAllowance === null ? '' : `; ${imageAllowance} is the image reservation limit, and the provider’s final charge could exceed it`}. You can stop it at any time.`,
  engineOptions: 'Image Engine…',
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
  /** The app's own panel code failed to load (offline, or the app updated under the tab): not an engine fault. */
  panelLoadRetry: 'Try Again',
  panelLoadFailed: "The image panel didn't load. Check your connection, then try again.",
  unavailable: 'The image engine could not connect. Your photo is unchanged. Check that it is running and the address is correct, then connect again.',
  modelAllowanceRequired: (amount: string) => `Set the spending limit to at least ${amount} before starting.`,
  workerUpdateRequired: 'Update the paired engine before starting.',
  noSource: 'Add a source image or capture the current photo before starting.',
  noPairing: 'Enter a pairing address before starting.',
  maskDimensions: 'Mask dimensions must match the source.',
  maskCoverage: 'A mask needs transparent protected and nontransparent editable pixels.',
  // Summaries start capitalised; after the dot they read as a continuation.
  possibleFollowupHold: (hold: string) => `If the image service runs · ${hold.charAt(0).toLowerCase()}${hold.slice(1)}`,
  selectionCaptureInvalid: 'The captured selection could not be used. Capture the current photo again.',
  taskAssetLimit: 'The photo, mask and reference images exceed the supported size or count.',
  decodeFailed: 'This image could not be decoded.',
});

/** A positive safe integer, or null: typical costs and caps arrive from worker status and may be missing. */
function positiveMicros(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * The one paid-cost line beside every control that can start paid image work: "About $0.13 · never more than $1.50".
 * The cap is the reservation the controller takes; the word "held" never appears on a control's face. Several
 * images or a turn's tries lead the line ("3 images · …", "Up to 2 tries · …"); the typical cost is per image.
 * A picture through the person's Antigravity has no price the app knows, so that line names the plan and no amount.
 */
export function formatGeneralImagePaidCost(input: Readonly<{
  capMicros: number;
  typicalMicros?: number | null;
  images?: number;
  tries?: number;
}>): string | null {
  const cap = positiveMicros(input.capMicros);
  if (cap === null) return null;
  const images = Math.max(1, Math.floor(input.images ?? 1));
  const tries = input.tries === undefined ? null : Math.max(1, Math.floor(input.tries));
  const typical = positiveMicros(input.typicalMicros);
  const parts: string[] = [];
  if (images > 1) parts.push(countNoun(images, 'image'));
  // A turn that declares extra calls always says its tries, also when only one fits what is left.
  if (tries !== null) parts.push(tries > 1 ? `up to ${String(tries)} tries` : '1 try');
  if (cap <= images * (tries ?? 1) * AGY_IMAGE_NOMINAL_CEILING_MICROS) parts.push('uses your Antigravity plan');
  else {
    // The typical figure is what one image usually costs; never show "about" above the cap.
    if (typical !== null) parts.push(`about ${generalImageMoney(Math.min(cap, typical * images))}`);
    parts.push(`never more than ${generalImageMoney(cap)}`);
  }
  const line = parts.join(' · ');
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}`;
}

export function generalImagePaidHoldSummary(count: number, perImageMicros: number, typicalMicros: number | null = null): string {
  const images = Math.max(1, Math.floor(count));
  return formatGeneralImagePaidCost({ capMicros: Math.max(0, images * perImageMicros), typicalMicros, images })
    ?? `Never more than ${generalImageMoney(0)}`;
}

export function formatPendingPaidActionDisclosure(
  description: Readonly<{ images: number; heldMicros: number; tries?: number }>,
  typicalMicros: number | null = null,
): string | null {
  if (description.images <= 0 || description.heldMicros <= 0) return null;
  // A turn that may ask the service again still makes one image; the cap is the most all its tries take together.
  return formatGeneralImagePaidCost({ capMicros: description.heldMicros, typicalMicros, images: description.images, tries: description.tries });
}

export function generalImageServiceHoldCopy(
  service: GeneralImageWorkerStatus['imageService'],
  typicalMicros: number | null = null,
): string {
  if (!service) return '';
  if (service.provider === 'agy') return AGY_PLAN_USE;
  const typical = typicalMicros !== null && Number.isSafeInteger(typicalMicros) && typicalMicros > 0
    ? ` (about ${generalImageMoney(typicalMicros)} so far)`
    : '';
  return `Never more than ${generalImageMoney(service.maxCostMicrosPerCall)} for each image; you pay what the service reports${typical}. An empty reply may retry once within your spending limit.`;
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
  return `${left} left of ${total}; ${subject} room for up to ${needed}.`;
}

export function generalImageTerminalSpentCopy(
  spentMicros: number,
  allowanceMicros: number | null,
  estimated = false,
  /** The request used the person's Antigravity (`usedAgyPlan`), whose charges, if any, the app cannot see. */
  agyPlan = false,
): string {
  if (agyPlan) return spentMicros <= 0 ? AGY_PLAN_REQUEST : `${generalImageTerminalSpentCopy(spentMicros, allowanceMicros, estimated)} ${AGY_PLAN_REQUEST}`;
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
  // Only agy holds sum to less than a tenth of a cent: nothing of the limit is used.
  if (service?.provider === 'agy' && reservedMicros < 1_000) return generalImageCostDisclosure(allowanceMicros, service, typicalMicros);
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

/**
 * The question or stop notice for the arrival hook: a question while the task waits on the person, and a stop when it
 * failed or ran out of time. A Stop the person pressed is not announced back to them.
 */
export function generalImageStopNotice(view: Pick<GeneralImageTaskView, 'phase' | 'question' | 'goal' | 'intentRevision' | 'step'>): GeneralImageStopNotice | null {
  if (view.phase === 'needs-input' && view.question) {
    return { kind: 'question', id: `${String(view.intentRevision)}:${String(view.step)}:${view.question.text}`, request: view.goal };
  }
  const reason = view.phase === 'failed'
    ? 'could not finish'
    : view.phase === 'expired'
      ? 'time limit reached'
      : null;
  return reason === null ? null : { kind: 'stopped', id: `${view.phase}:${String(view.intentRevision)}:${String(view.step)}`, request: view.goal, reason };
}

/** Time left to answer the engine's question; the task's time limit keeps running while it waits. */
export function generalImageQuestionTimeLeft(remainingMs: number): string {
  if (remainingMs <= 0) return 'The time limit has been reached.';
  const minutes = Math.floor(remainingMs / 60_000);
  if (minutes < 1) return 'Less than a minute left to answer.';
  return `About ${countNoun(minutes, 'minute')} left to answer.`;
}
