import { isWrapped, sayPlainly } from '@/lib/command/steps/plainWish';
import { isOldPhotoRequest } from '@/lib/command/oldPhotoRequest';
import { readWhyQuestionV1 } from '@/lib/automation/agent/creativePartner/whyQuestion';
import { autoCorrectionKind, namedCorrectionKind, readVagueMessageV1, statisticsForAskV1 } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { vagueBackdropWordsV1 } from '@/lib/automation/agent/creativePartner/vagueAskReading';
import { readStraightenIntentV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { readNamedObjectRequestV1 } from '@/lib/automation/agent/creativePartner/regions/namedObject';
import { readSubjectCorrectionV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCorrection';
import { SUBJECT_PHRASE_V1 } from '@/lib/automation/agent/creativePartner/regions/subjectPhrase';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { tunesColorOrLight } from '@/lib/automation/generalImage/newPictureRequest';
import { generalImageUpscaleRequestForSource } from '@/lib/automation/generalImage/upscale';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { canDraftCreativeAssignmentInRegionV1, interpretCreativeAssignmentLocallyV1, type CreativeAssignmentEarlierKeepV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { CreativeAssignmentGraphV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { isAskEditStep } from './askEditStep';
import {
  isAskWordReaderWarmV1,
  markAskWordReaderWarmV1,
  runAskWordReaderWarmupSliceV1,
  scheduleAskAfterWordReaderWarmV1,
  type AskIdleDeadline,
} from './askWordReaderWarmup';

/** What the on-device planner reads about the photo: the admitted source when there is one, else the open document's size. */
export type AskOnDevicePhotoV1 = Readonly<{ source: CreativeAssignmentSourceV1 }> | Readonly<{ documentId: string; width: number; height: number }>;

/** A placeholder digest: interpretation never reads it, and an audition renders on the photo the canvas has in hand. */
const UNREAD_DIGEST = '0'.repeat(64);

function sourceOf(photo: AskOnDevicePhotoV1): CreativeAssignmentSourceV1 {
  if ('source' in photo) return photo.source;
  return { documentId: photo.documentId, revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
    width: photo.width, height: photo.height, sourceDigest: UNREAD_DIGEST, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' };
}

function interpretOnDevice(text: string, photo: AskOnDevicePhotoV1, photoStatistics: PhotoStatistics | null, earlierKeep?: CreativeAssignmentEarlierKeepV1 | null) {
  const words = text.trim();
  if (!words) return null;
  const source = sourceOf(photo);
  if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width < 1 || source.height < 1) return null;
  const assignmentId = 'ask-on-device-reading';
  try {
    const result = interpretCreativeAssignmentLocallyV1({
      attempt: { sessionId: assignmentId, assignmentId, intentRevision: 1, workEpoch: 1, attemptId: assignmentId, source, parentBranchId: null, origin: 'local' },
      brief: { version: 'creative-assignment-v1', assignmentId, originalText: words, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
      graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null },
      currentDraft: null, scope: { kind: 'whole-photo' }, text: words, photoStatistics,
      conversation: earlierKeep ? { lastChange: null, lastStep: null, earlierKeep } : null,
    });
    markAskWordReaderWarmV1();
    return result;
  } catch { return null; }
}

/**
 * MAGIC1: the on-device planner's own reading of `text` as a first request on this photo, synchronously and with no
 * authority: it renders, sends, admits and keeps nothing. The graph it returns is only what that planner would build;
 * `null` means the planner cannot serve the WHOLE request on the device (any clause unsupported, needing an area,
 * needing an answer or another workflow), which is the one case a request may leave the device (MAGIC1 addition A).
 */
export function askOnDeviceGraphV1(text: string, photo: AskOnDevicePhotoV1, photoStatistics: PhotoStatistics | null = null): CreativeAssignmentGraphV1 | null {
  // A look that leaves a part out needs that part's mask, so no whole-photo graph stands for it.
  if (readCreativeAssignmentCompoundStepsV1(text, sourceOf(photo)).exclusion) return null;
  const result = interpretOnDevice(text, photo, statisticsForAskV1(text, photoStatistics));
  if (!result || result.code !== 'interpreted' || result.graph.operations.length === 0) return null;
  return result.brief.clauses.every(clause => clause.support === 'executable' || clause.support === 'already-satisfied')
    ? result.graph : null;
}

function samePhoto(a: AskOnDevicePhotoV1, b: AskOnDevicePhotoV1): boolean {
  if ('source' in a || 'source' in b) {
    if (!('source' in a) || !('source' in b)) return false;
    if (a.source === b.source) return true;
    const keys = Object.keys(a.source) as (keyof CreativeAssignmentSourceV1)[];
    return keys.length === Object.keys(b.source).length && keys.every(key => Object.is(a.source[key], b.source[key]));
  }
  return a.documentId === b.documentId && a.width === b.width && a.height === b.height;
}

/**
 * `askOnDeviceGraphV1` remembering its last answer. The reading is a pure function of the words, the photo's
 * fields and the statistics object, so a render that changes none of them (a pointer move, a hover) reuses the
 * graph, and its identity, instead of compiling the request again.
 */
export function createAskOnDeviceGraphCacheV1() {
  let last: Readonly<{ text: string; photo: AskOnDevicePhotoV1; statistics: PhotoStatistics | null; graph: CreativeAssignmentGraphV1 | null }> | null = null;
  return (text: string, photo: AskOnDevicePhotoV1, photoStatistics: PhotoStatistics | null = null): CreativeAssignmentGraphV1 | null => {
    if (last && last.text === text && last.statistics === photoStatistics && samePhoto(last.photo, photo)) return last.graph;
    const graph = askOnDeviceGraphV1(text, photo, photoStatistics);
    last = { text, photo, statistics: photoStatistics, graph };
    return graph;
  };
}

/**
 * True when Ask should read the request before offering an engine handoff. `questionServes` false: something else answers
 * these words, so a question back is no answer to them, unless they are about the colour or the light, which this device
 * changes for nothing once it knows how.
 */
export function askOnDeviceServesV1(text: string, photo: AskOnDevicePhotoV1, photoStatistics: PhotoStatistics | null = null, earlierKeep?: CreativeAssignmentEarlierKeepV1 | null, questionServes = true): boolean {
  if (readNamedObjectRequestV1(text) !== null) return true;
  // "The wall looks way too dark, can you lighten only that corner a bit?" is a wish this device makes, once its reasons are taken off.
  const plain = sayPlainly(text);
  if (plain !== null && plain !== text && isWrapped(text)) return true;
  // A message that is vague as a whole is answered from the measured photo. A vague part of a longer one never is: the
  // rest may be the engine's ("the background is messy, replace it with marble"), so that is read part by part below.
  if (photoStatistics?.exposureEvidence && readVagueMessageV1(text) || vagueBackdropWordsV1(text, photoStatistics) !== null) return true;
  const asksBack = questionServes || tunesColorOrLight(text);
  const source = sourceOf(photo);
  const compound = readCreativeAssignmentCompoundStepsV1(text, source);
  // The part left out is a question for Ask, never a reason to send the photo: only the edits are read here.
  const result = interpretOnDevice(compound.exclusion || compound.unboundProtection ? compound.steps.join(', ') : text, photo, statisticsForAskV1(text, photoStatistics), earlierKeep);
  const clauses = result?.code === 'interpreted' ? result.brief.clauses : [];
  const canDraft = (clause: (typeof clauses)[number]) =>
    clause.support === 'executable'
    || (clause.support === 'already-satisfied' && clause.operation !== null)
    || (clause.support === 'needs-target' && canDraftCreativeAssignmentInRegionV1(clause.wording, source));
  if (compound.steps.length <= 1 && !compound.unboundProtection) {
    return clauses.length > 0
      && clauses.every(clause => canDraft(clause) || clause.support === 'already-satisfied' || asksBack && clause.support === 'needs-clarification');
  }
  return clauses.some(clause => isAskEditStep(clause.wording) && canDraft(clause)) || compound.steps.some(step =>
    isAskEditStep(step) && (readSubjectBackgroundRequest(step, 'local', source) !== null
    || generalImageUpscaleRequestForSource(step, source) !== null || namedCorrectionKind(step) !== null || readStraightenIntentV1(step) !== null));
}

/** Nothing would come of these words here but the question what was meant: “brighten only the label”. */
export function askOnlyAsksBackV1(text: string, photo: AskOnDevicePhotoV1, photoStatistics: PhotoStatistics | null = null): boolean {
  const result = interpretOnDevice(text, photo, statisticsForAskV1(text, photoStatistics)), clauses = result?.code === 'interpreted' ? result.brief.clauses : [];
  return clauses.length > 0 && clauses.every(({ support }) => support === 'needs-clarification') && !askOnDeviceHasOwnWayV1(text) && readNamedObjectRequestV1(text) === null;
}

/** Words this device has a way of its own for, whatever the photo shows: "white background", "straighten it", "auto", "why is it so gray?", "it is faded". */
export const askOnDeviceHasOwnWayV1 = (text: string): boolean => autoCorrectionKind(text) !== null || readStraightenIntentV1(text) !== null
  || readSubjectBackgroundRequest(text, 'local') !== null || readSubjectCorrectionV1(text) !== null
  || readWhyQuestionV1(text) !== null || isOldPhotoRequest(stripConversationalEdgesV1(text));

/** What a free tool on this device answers stands before the engine's button, whether an engine is connected or not. */
export const askFreeToolFirst = (text: string): boolean => isOldPhotoRequest(stripConversationalEdgesV1(text));

/** Words about the subject or its background: when they need an area, one click on the object gives it. */
export const askNeedsObjectClickV1 = (words: string): boolean => readSubjectCorrectionV1(words) !== null || readNamedObjectRequestV1(words) !== null
  || readSubjectBackgroundRequest(words, 'local')?.some(request => request.target === 'subject' || request.target === 'background') === true;

const OBJECT_REFERENCE = new RegExp(`^${SUBJECT_PHRASE_V1}$`, 'u');
/** Words for the whole photo's look, not for a thing in it. */
const PHOTO_QUALITY = /\b(?:colou?rs?|tones?|light|lights|lighting|highlights?|midtones?|darks|exposure|contrast|mood|look|style|details?|whites?|blacks?|room|space|view)\b/u;

/**
 * True when the change is one the device makes ("make the … blue", "sharpen the …") and only the object is one it
 * does not know by name or may not find. Ask keeps its question and puts the engine's button beside it. This never routes a request: the words
 * leave only by the person's press, through the engine's usual hand-off.
 */
export function askNamesUnreadObjectV1(text: string): boolean {
  if (text.length > 200) return false;
  const words = stripConversationalEdgesV1(text);
  if (readSubjectBackgroundRequest(words, 'local') !== null) return false;
  const tokens = words.split(' ');
  const start = tokens.findIndex(token => /^(?:the|this|that|these|those|my|our|your)$/u.test(token));
  if (start < 0) return false;
  return [1, 2, 3].some(length => {
    const object = tokens.slice(start, start + 1 + length);
    if (object.length <= length) return false;
    const name = object.join(' ');
    return OBJECT_REFERENCE.test(name) && !PHOTO_QUALITY.test(name)
      && readSubjectBackgroundRequest([...tokens.slice(0, start), 'the product', ...tokens.slice(start + 1 + length)].join(' '), 'local')
        ?.some(request => request.target === 'subject') === true;
  });
}

/** Schedules `run` for idle time and returns its canceller, so a cancel always undoes the very mechanism that scheduled it. */
type IdleScheduler = Readonly<{ request: (run: (deadline?: AskIdleDeadline) => void) => () => void }>;

type AskOnDeviceRequest = Readonly<{ text: string; photo: AskOnDevicePhotoV1; statistics: PhotoStatistics | null }>;

/**
 * `createAskOnDeviceGraphCacheV1` for readings nobody typed (the measured "enhance" starter): a new reading is
 * worked out in idle time after the photo paints instead of inside the render that opens it. `read` is pure and safe
 * in render: it returns the settled graph or null and schedules nothing, because a render React discards (StrictMode's
 * double mount, an interrupted concurrent render) would leave a timer no cleanup ever cancels. `request` schedules the
 * idle reading and belongs in a commit-phase effect; `onSettled` fires once it is ready, so the caller renders again.
 * `readNow` reads at once, cancelling a pending idle reading, for a caller that needs the answer before idle comes.
 * `dispose` cancels whatever is pending, and a callback scheduled before it can never settle.
 */
export function createDeferredAskOnDeviceGraphCacheV1(onSettled: () => void, idle?: IdleScheduler) {
  const cache = createAskOnDeviceGraphCacheV1();
  let settled = null as (AskOnDeviceRequest & Readonly<{ graph: CreativeAssignmentGraphV1 | null }>) | null;
  // `token` is this request's own identity: a scheduler may reuse ids, so a late callback is matched by object, not id.
  let pending = null as (AskOnDeviceRequest & Readonly<{ cancel: () => void; token: object }>) | null;
  const matches = (entry: AskOnDeviceRequest | null, text: string, photo: AskOnDevicePhotoV1, statistics: PhotoStatistics | null) =>
    entry !== null && entry.text === text && entry.statistics === statistics && samePhoto(entry.photo, photo);
  const cancel = () => { const current = pending; pending = null; current?.cancel(); };
  const readNow = (text: string, photo: AskOnDevicePhotoV1, statistics: PhotoStatistics | null = null) => {
    if (matches(settled, text, photo, statistics)) return settled!.graph;
    cancel();
    const graph = cache(text, photo, statistics);
    settled = { text, photo, statistics, graph };
    return graph;
  };
  const read = (text: string, photo: AskOnDevicePhotoV1, statistics: PhotoStatistics | null = null) =>
    matches(settled, text, photo, statistics) ? settled!.graph : null;
  const request = (text: string, photo: AskOnDevicePhotoV1, statistics: PhotoStatistics | null = null) => {
    if (matches(settled, text, photo, statistics) || matches(pending, text, photo, statistics)) return;
    cancel();
    const token = {};
    if (!idle) {
      const cancelShared = scheduleAskAfterWordReaderWarmV1(() => {
        if (pending?.token !== token) return false;
        pending = null;
        readNow(text, photo, statistics);
        onSettled();
        return false;
      });
      pending = { text, photo, statistics, cancel: cancelShared, token };
      return;
    }
    const schedule = () => {
      const cancelIdle = idle.request(deadline => {
        if (pending?.token !== token) return;
        if (!isAskWordReaderWarmV1()) {
          runAskWordReaderWarmupSliceV1(deadline);
          schedule();
          return;
        }
        pending = null;
        readNow(text, photo, statistics);
        onSettled();
      });
      pending = { text, photo, statistics, cancel: cancelIdle, token };
    };
    schedule();
  };
  return { read, request, readNow, dispose: cancel };
}
