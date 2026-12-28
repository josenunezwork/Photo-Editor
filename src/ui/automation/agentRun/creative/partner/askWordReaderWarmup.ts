import {
  readEverydayAskWordsV1,
  readEverydayWishesV1,
  warmEverydayAskWordsSliceV1,
} from '@/lib/automation/agent/creativePartner/askEverydayWords';
import {
  autoCorrectionKind,
  measuredCorrectionKind,
  namedCorrectionKind,
  readVagueMessageV1,
} from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { readColorTreatment, readKeptColorV1 } from '@/lib/automation/agent/creativePartner/colorTreatments';
import { isCompositeIntegrationRequestV1 } from '@/lib/automation/agent/creativePartner/compositeRequest';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { readCreativeAssignmentEarlierReferenceV1 } from '@/lib/automation/agent/creativePartner/earlierKeepWords';
import {
  readCropIntentV1,
  readDenoiseIntentV1,
  readStraightenIntentV1,
} from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import {
  interpretCreativeAssignmentLocallyV1,
  splitLocalCreativeAssignmentSubmissionV1,
} from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readWholeFrameLook } from '@/lib/automation/agent/creativePartner/lightBackgroundProduct';
import { readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import {
  readColourCastRequest,
  readMeasuredWish,
  readPhotoComplaint,
  readPhotoStatement,
} from '@/lib/automation/agent/creativePartner/namedProblems';
import { readNewSizeV1 } from '@/lib/automation/agent/creativePartner/newSizeRequest';
import { readProductCropIntentV1, readProductFramingIntentV1 } from '@/lib/automation/agent/creativePartner/productFramingIntent';
import { stripCreativeAssignmentAreaPointingWordsV1 } from '@/lib/automation/agent/creativePartner/regions/areaPointingWords';
import { readCreativeAssignmentAreaPrivacyWordsV1 } from '@/lib/automation/agent/creativePartner/regions/areaPrivacyWords';
import { readCreativeAssignmentLayerFromAreaV1 } from '@/lib/automation/agent/creativePartner/regions/areaWords';
import {
  readBackgroundReplacementRequestV1,
  readFloorShadowRequestV1,
  readProductFramingRequestV1,
} from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { asksToRemoveShadowV1, readContactShadowIntentV1 } from '@/lib/automation/agent/creativePartner/regions/contactShadowIntent';
import {
  readLookExclusionBesideLookV1,
  splitLookExclusionV1,
  splitLookPlacementV1,
} from '@/lib/automation/agent/creativePartner/regions/lookExclusion';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { readSubjectRecolor } from '@/lib/automation/agent/creativePartner/regions/subjectRecolor';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import {
  joinSpokenAmountsV1,
  readLookShareV1,
  withoutAmountHedgesV1,
  withoutPraiseV1,
} from '@/lib/automation/agent/creativePartner/spokenAmount';
import { readComparativeSteeringV1, readSteeringFollowUpPhraseV1 } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { asksWhatToWhitenV1 } from '@/lib/automation/agent/creativePartner/vagueAskReading';
import { readWhyQuestionV1 } from '@/lib/automation/agent/creativePartner/whyQuestion';
import {
  isCreativeAssignmentExplorationRequestV1,
  namesCreativeAssignmentSelectedAreaV1,
  namesCreativeAssignmentWholePhotoV1,
} from '@/lib/automation/agent/creativePartner/wordingQuestions';
import { isNoiseReductionRequest } from '@/lib/command/commandAliases';
import { isOldPhotoRequest } from '@/lib/command/oldPhotoRequest';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { isAskUserTyping } from '@/lib/shell/askIdleScheduler';

export type AskIdleDeadline = Readonly<{
  readonly didTimeout: boolean;
  timeRemaining(): number;
}>;

interface WarmStep {
  readonly run: () => void;
  /** Minimum `IdleDeadline.timeRemaining()` required before starting this step. */
  readonly headroomMs: number;
  /** Runs at the start of a fresh slice so it never stacks onto earlier work in the same turn. */
  readonly ownSlice?: true;
}

interface PostWarmTask {
  readonly headroomMs: number;
  /** Runs one bounded unit of work; returns `true` when more units remain for later idle turns. */
  readonly run: () => boolean;
}

interface BrowserScheduling {
  readonly isInputPending?: (options?: { readonly includeContinuous?: boolean }) => boolean;
}

const SAMPLE = 'enhance';
const EVERYDAY_BATCH = 6;
const EVERYDAY_HEADROOM_MS = 7;
const SLICE_BUDGET_MS = 2.5;
const SLICE_PAUSE_MS = 12;
const INPUT_QUIET_MS = 150;

const WARM_SOURCE = {
  documentId: 'ask-warm-probe',
  revision: 0,
  replacementEpoch: 0,
  historyEpoch: 0,
  resourceGeneration: 1,
  rendererGeneration: 1,
  width: 1000,
  height: 1000,
  sourceDigest: '0'.repeat(64),
  sourceDigestAlgorithm: 'sha256-native-source-v1' as const,
  sourceTier: 'S0' as const,
};

function warmInterpretWord(text: string): void {
  const assignmentId = 'ask-warm-probe';
  interpretCreativeAssignmentLocallyV1({
    attempt: { sessionId: assignmentId, assignmentId, intentRevision: 1, workEpoch: 1, attemptId: assignmentId, source: WARM_SOURCE, parentBranchId: null, origin: 'local' },
    brief: { version: 'creative-assignment-v1', assignmentId, originalText: text, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: WARM_SOURCE.sourceDigest, operations: [], regions: [], protection: null },
    currentDraft: null,
    scope: { kind: 'whole-photo' },
    text,
    photoStatistics: null,
    conversation: null,
  });
}

const WARM_STEPS: readonly WarmStep[] = [
  { headroomMs: 7, run: () => { stripConversationalEdgesV1(SAMPLE); readEverydayAskWordsV1(SAMPLE); readEverydayWishesV1(SAMPLE); repairAskSpellingV1(SAMPLE); } },
  { headroomMs: 6, run: () => { readBackgroundReplacementRequestV1(SAMPLE); readFloorShadowRequestV1(SAMPLE); } },
  { ownSlice: true, headroomMs: 8, run: () => { readProductFramingRequestV1(SAMPLE); } },
  { ownSlice: true, headroomMs: 8, run: () => { isUndressingWish(SAMPLE); readSubjectRecolor(SAMPLE); } },
  { ownSlice: true, headroomMs: 7, run: () => { readSubjectBackgroundRequest(SAMPLE, 'local'); } },
  { headroomMs: 6, run: () => { readKeptColorV1(SAMPLE); readColorTreatment(SAMPLE); } },
  { headroomMs: 6, run: () => { readCropIntentV1(SAMPLE); readStraightenIntentV1(SAMPLE); readDenoiseIntentV1(SAMPLE); } },
  { headroomMs: 6, run: () => { isCompositeIntegrationRequestV1(SAMPLE); isOldPhotoRequest(SAMPLE); } },
  { headroomMs: 6, run: () => { readPhotoComplaint(SAMPLE); readPhotoStatement(SAMPLE); readColourCastRequest(SAMPLE); readMeasuredWish(SAMPLE); } },
  { headroomMs: 6, run: () => { readComparativeSteeringV1(SAMPLE); readSteeringFollowUpPhraseV1(SAMPLE); isCreativeAssignmentExplorationRequestV1(SAMPLE); namesCreativeAssignmentSelectedAreaV1(SAMPLE); namesCreativeAssignmentWholePhotoV1(SAMPLE); } },
  { headroomMs: 6, run: () => { joinSpokenAmountsV1([SAMPLE]); readLookShareV1(SAMPLE); withoutAmountHedgesV1(SAMPLE); withoutPraiseV1([SAMPLE]); readCreativeAssignmentEarlierReferenceV1(SAMPLE); readWholeFrameLook(SAMPLE); } },
  { headroomMs: 6, run: () => { readProductCropIntentV1(SAMPLE); readProductFramingIntentV1(SAMPLE); } },
  { headroomMs: 6, run: () => { asksToRemoveShadowV1(SAMPLE); readContactShadowIntentV1(SAMPLE); } },
  { headroomMs: 6, run: () => { stripCreativeAssignmentAreaPointingWordsV1(SAMPLE); readCreativeAssignmentAreaPrivacyWordsV1(SAMPLE); readCreativeAssignmentLayerFromAreaV1(SAMPLE); } },
  { headroomMs: 6, run: () => { splitLookExclusionV1(SAMPLE); readLookExclusionBesideLookV1(SAMPLE); splitLookPlacementV1(SAMPLE); } },
  { ownSlice: true, headroomMs: 8, run: () => { autoCorrectionKind(SAMPLE); measuredCorrectionKind(SAMPLE, null); namedCorrectionKind(SAMPLE); readVagueMessageV1(SAMPLE); } },
  { headroomMs: 6, run: () => { readMarkRemovalRequest(SAMPLE); readNewSizeV1(SAMPLE, WARM_SOURCE, null); isNoiseReductionRequest(SAMPLE); readWhyQuestionV1(SAMPLE); asksWhatToWhitenV1(SAMPLE, null); creativeAssignmentLookV1(SAMPLE); } },
  { ownSlice: true, headroomMs: 11, run: () => { splitLocalCreativeAssignmentSubmissionV1(SAMPLE, true); } },
  { headroomMs: 6, run: () => { readCreativeAssignmentCompoundStepsV1(SAMPLE); } },
  { ownSlice: true, headroomMs: 8, run: () => { warmInterpretWord(SAMPLE); } },
];

let everydayCursor = 0;
let nextStep = 0;
let pointerHeld = false;
let lastInputAtMs = -Infinity;
let inputListenersAttached = false;
let scheduledCancel: (() => void) | null = null;
const warmWaiters = new Set<() => void>();
const postWarmTasks: PostWarmTask[] = [];

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isContinuousInputPending(): boolean {
  try {
    const nav = globalThis.navigator as (Navigator & { readonly scheduling?: BrowserScheduling }) | undefined;
    return nav?.scheduling?.isInputPending?.({ includeContinuous: true }) === true;
  } catch {
    return false;
  }
}

function isInteractionActive(now = nowMs()): boolean {
  if (pointerHeld) return true;
  if (now >= lastInputAtMs && now - lastInputAtMs < INPUT_QUIET_MS) return true;
  if (isAskUserTyping(now)) return true;
  return isContinuousInputPending();
}

function hasScheduledWork(): boolean {
  return warmWaiters.size > 0 || postWarmTasks.length > 0;
}

function cancelScheduled(): void {
  const cancel = scheduledCancel;
  scheduledCancel = null;
  cancel?.();
}

const onPointerDown = () => {
  pointerHeld = true;
  lastInputAtMs = nowMs();
  cancelScheduled();
};

const onPointerUp = () => {
  pointerHeld = false;
  lastInputAtMs = nowMs();
  if (hasScheduledWork()) scheduleNext(INPUT_QUIET_MS);
};

const onRecentInput = () => {
  lastInputAtMs = nowMs();
};

function attachInputListeners(): void {
  if (inputListenersAttached || typeof document === 'undefined') return;
  inputListenersAttached = true;
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerUp, true);
  document.addEventListener('pointermove', onRecentInput, { capture: true, passive: true });
  document.addEventListener('wheel', onRecentInput, { capture: true, passive: true });
  document.addEventListener('keydown', onRecentInput, true);
  if (typeof window !== 'undefined') window.addEventListener('blur', onPointerUp);
}

function detachInputListeners(): void {
  if (!inputListenersAttached || typeof document === 'undefined') return;
  inputListenersAttached = false;
  pointerHeld = false;
  document.removeEventListener('pointerdown', onPointerDown, true);
  document.removeEventListener('pointerup', onPointerUp, true);
  document.removeEventListener('pointercancel', onPointerUp, true);
  document.removeEventListener('pointermove', onRecentInput, true);
  document.removeEventListener('wheel', onRecentInput, true);
  document.removeEventListener('keydown', onRecentInput, true);
  if (typeof window !== 'undefined') window.removeEventListener('blur', onPointerUp);
}

function flushWarmWaiters(): void {
  if (warmWaiters.size === 0) return;
  const pending = [...warmWaiters];
  warmWaiters.clear();
  for (const resolve of pending) resolve();
}

function cleanupIfIdle(): void {
  if (!hasScheduledWork()) {
    cancelScheduled();
    detachInputListeners();
  }
}

function nextWarmHeadroomMs(): number {
  if (everydayCursor >= 0) return EVERYDAY_HEADROOM_MS;
  return WARM_STEPS[nextStep]?.headroomMs ?? 0;
}

/** True once Ask's on-device word reader patterns have been compiled across bounded slices. */
export function isAskWordReaderWarmV1(): boolean {
  return everydayCursor < 0 && nextStep >= WARM_STEPS.length;
}

/** Marks the word reader warm once a synchronous whole-photo reading has already run. */
export function markAskWordReaderWarmV1(): void {
  if (isAskWordReaderWarmV1()) return;
  everydayCursor = -1;
  nextStep = WARM_STEPS.length;
  flushWarmWaiters();
  cleanupIfIdle();
}

/**
 * Runs one bounded slice of Ask's word-reader warm-up so V8 compiles the reader's patterns across
 * short turns instead of holding the window for ~95 ms in a single idle callback.
 * When `deadline` is given, respects `deadline.timeRemaining()` and never starts a step whose
 * headroom exceeds the remaining idle window. Returns `true` when all warm-up slices are done.
 */
export function runAskWordReaderWarmupSliceV1(
  deadline?: AskIdleDeadline,
  budgetMs = SLICE_BUDGET_MS,
): boolean {
  if (isAskWordReaderWarmV1()) return true;
  if (isInteractionActive()) return false;
  const hasDeadline = typeof deadline?.timeRemaining === 'function';
  const remaining = () => (hasDeadline ? deadline!.timeRemaining() : 50);
  const sliceStart = nowMs();
  let ran = 0;

  while (!isAskWordReaderWarmV1()) {
    if (everydayCursor >= 0) {
      if (ran > 0) break;
      if (hasDeadline && remaining() < EVERYDAY_HEADROOM_MS) break;
      everydayCursor = warmEverydayAskWordsSliceV1(everydayCursor, EVERYDAY_BATCH);
      ran += 1;
      continue;
    }
    const step = WARM_STEPS[nextStep]!;
    if (ran > 0 && step.ownSlice) break;
    if (hasDeadline && remaining() < step.headroomMs) break;
    if (ran > 0 && (nowMs() - sliceStart >= budgetMs || isInteractionActive())) break;
    step.run();
    nextStep += 1;
    ran += 1;
  }

  if (isAskWordReaderWarmV1()) {
    flushWarmWaiters();
    return true;
  }
  return false;
}

function runIdleTurn(deadline?: AskIdleDeadline): void {
  scheduledCancel = null;
  if (!hasScheduledWork()) {
    detachInputListeners();
    return;
  }
  const now = nowMs();
  if (isInteractionActive(now)) {
    if (!pointerHeld) {
      const quietRemaining = lastInputAtMs > -Infinity ? Math.max(SLICE_PAUSE_MS, INPUT_QUIET_MS - (now - lastInputAtMs)) : INPUT_QUIET_MS;
      scheduleNext(quietRemaining);
    }
    return;
  }

  const hasDeadline = typeof deadline?.timeRemaining === 'function';
  const remaining = hasDeadline ? deadline!.timeRemaining() : 50;

  if (!isAskWordReaderWarmV1()) {
    if (hasDeadline && remaining < nextWarmHeadroomMs()) {
      scheduleNext(SLICE_PAUSE_MS);
      return;
    }
    runAskWordReaderWarmupSliceV1(deadline);
    if (hasScheduledWork()) scheduleNext(SLICE_PAUSE_MS);
    else detachInputListeners();
    return;
  }

  const task = postWarmTasks[0];
  if (!task) {
    detachInputListeners();
    return;
  }
  if (hasDeadline && remaining < task.headroomMs) {
    scheduleNext(SLICE_PAUSE_MS);
    return;
  }
  const keepGoing = task.run();
  if (!keepGoing) {
    const idx = postWarmTasks.indexOf(task);
    if (idx >= 0) postWarmTasks.splice(idx, 1);
  }
  if (hasScheduledWork()) scheduleNext(SLICE_PAUSE_MS);
  else detachInputListeners();
}

function scheduleNext(pauseMs: number): void {
  if (!hasScheduledWork()) {
    cleanupIfIdle();
    return;
  }
  if (scheduledCancel !== null) return;
  attachInputListeners();
  if (pointerHeld) return;

  const now = nowMs();
  const inputWait = lastInputAtMs > -Infinity ? Math.max(0, INPUT_QUIET_MS - (now - lastInputAtMs)) : 0;
  const delay = Math.max(pauseMs, inputWait);

  if (delay > 0) {
    const timer = setTimeout(() => {
      scheduledCancel = null;
      scheduleNext(0);
    }, delay);
    scheduledCancel = () => clearTimeout(timer);
    return;
  }

  // No `{ timeout }` option: background warmup never forces execution at `timeRemaining() === 0`.
  if (typeof requestIdleCallback === 'function' && typeof cancelIdleCallback === 'function') {
    const id = requestIdleCallback(runIdleTurn);
    scheduledCancel = () => cancelIdleCallback(id);
    return;
  }

  const timer = setTimeout(() => runIdleTurn({ didTimeout: false, timeRemaining: () => 50 }), SLICE_PAUSE_MS);
  scheduledCancel = () => clearTimeout(timer);
}

/**
 * Queues a background task onto the single shared idle coordinator. Runs only after the word reader
 * is warm, one bounded unit per idle turn with a pause between turns.
 */
export function scheduleAskAfterWordReaderWarmV1(runUnit: () => boolean, headroomMs = 6): () => void {
  const task: PostWarmTask = { headroomMs, run: runUnit };
  postWarmTasks.push(task);
  scheduleNext(0);
  return () => {
    const idx = postWarmTasks.indexOf(task);
    if (idx >= 0) postWarmTasks.splice(idx, 1);
    cleanupIfIdle();
  };
}

/**
 * Waits for the shared idle warmup to finish before compiling starter thumbnails so starter rendering
 * never triggers a cold synchronous word-reader compile. Resolves `false` if `signal` aborts first.
 */
export function waitForAskWordReaderWarmV1(signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (isAskWordReaderWarmV1()) return Promise.resolve(true);
  return new Promise<boolean>(resolve => {
    let settled = false;
    const onDone = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      cleanupIfIdle();
      resolve(true);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      warmWaiters.delete(onDone);
      cleanupIfIdle();
      resolve(false);
    };
    warmWaiters.add(onDone);
    signal?.addEventListener('abort', onAbort, { once: true });
    scheduleNext(0);
  });
}

/**
 * Schedules first-request audition warming on the single shared idle coordinator: finishes chunked
 * word-reader warm-up first, then warms one starter phrase per idle turn.
 */
export function scheduleAskFirstRequestWarmupV1<Photo, Stats, Graph>(
  wordsList: readonly string[],
  getPhoto: () => Photo | null,
  getStatistics: () => Stats,
  readGraph: (words: string, photo: Photo, statistics: Stats) => Graph | null,
  warmGraph: (graph: Graph) => void,
): () => void {
  let index = 0;
  return scheduleAskAfterWordReaderWarmV1(() => {
    const photo = getPhoto();
    if (!photo) return false;
    const words = wordsList[index];
    if (words === undefined) return false;
    index += 1;
    const graph = readGraph(words, photo, getStatistics());
    if (graph !== null) warmGraph(graph);
    return index < wordsList.length;
  }, 8);
}

/** Resets warm-up progress and coordinator state for isolated unit tests. */
export function resetAskWordReaderWarmupForTests(): void {
  cancelScheduled();
  detachInputListeners();
  warmWaiters.clear();
  postWarmTasks.length = 0;
  everydayCursor = 0;
  nextStep = 0;
  pointerHeld = false;
  lastInputAtMs = -Infinity;
}
