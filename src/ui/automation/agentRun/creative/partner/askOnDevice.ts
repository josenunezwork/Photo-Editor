import { autoCorrectionKind } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { readStraightenIntentV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { generalImageUpscaleRequestForSource } from '@/lib/automation/generalImage/upscale';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { canDraftCreativeAssignmentInRegionV1, interpretCreativeAssignmentLocallyV1, type CreativeAssignmentEarlierKeepV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { CreativeAssignmentGraphV1, CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { isAskEditStep } from './askEditStep';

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
    return interpretCreativeAssignmentLocallyV1({
      attempt: { sessionId: assignmentId, assignmentId, intentRevision: 1, workEpoch: 1, attemptId: assignmentId, source, parentBranchId: null, origin: 'local' },
      brief: { version: 'creative-assignment-v1', assignmentId, originalText: words, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
      graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null },
      currentDraft: null, scope: { kind: 'whole-photo' }, text: words, photoStatistics,
      conversation: earlierKeep ? { lastChange: null, lastStep: null, earlierKeep } : null,
    });
  } catch { return null; }
}

/**
 * MAGIC1: the on-device planner's own reading of `text` as a first request on this photo, synchronously and with no
 * authority: it renders, sends, admits and keeps nothing. The graph it returns is only what that planner would build;
 * `null` means the planner cannot serve the WHOLE request on the device (any clause unsupported, needing an area,
 * needing an answer or another workflow), which is the one case a request may leave the device (MAGIC1 addition A).
 */
export function askOnDeviceGraphV1(text: string, photo: AskOnDevicePhotoV1, photoStatistics: PhotoStatistics | null = null): CreativeAssignmentGraphV1 | null {
  const result = interpretOnDevice(text, photo, photoStatistics);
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

/** True when Ask should read the request before offering an engine handoff. */
export function askOnDeviceServesV1(text: string, photo: AskOnDevicePhotoV1, photoStatistics: PhotoStatistics | null = null, earlierKeep?: CreativeAssignmentEarlierKeepV1 | null): boolean {
  const source = sourceOf(photo);
  const compound = readCreativeAssignmentCompoundStepsV1(text, source);
  const result = interpretOnDevice(text, photo, photoStatistics, earlierKeep);
  const clauses = result?.code === 'interpreted' ? result.brief.clauses : [];
  const canDraft = (clause: (typeof clauses)[number]) =>
    clause.support === 'executable'
    || (clause.support === 'already-satisfied' && clause.operation !== null)
    || (clause.support === 'needs-target' && canDraftCreativeAssignmentInRegionV1(clause.wording, source));
  if (compound.steps.length <= 1 && !compound.unboundProtection) {
    return clauses.length > 0
      && clauses.every(clause => canDraft(clause) || clause.support === 'already-satisfied' || clause.support === 'needs-clarification');
  }
  return clauses.some(clause => isAskEditStep(clause.wording) && canDraft(clause)) || compound.steps.some(step =>
    isAskEditStep(step) && (readSubjectBackgroundRequest(step, 'local', source) !== null
    || generalImageUpscaleRequestForSource(step, source) !== null || autoCorrectionKind(step) !== null || readStraightenIntentV1(step) !== null));
}

type IdleScheduler = Readonly<{ request: (run: () => void) => number; cancel: (id: number) => void }>;

// Looked up on each call, not at module load, so a test that stubs requestIdleCallback controls when idle comes.
const browserIdle: IdleScheduler = {
  request: run => typeof requestIdleCallback === 'function'
    ? requestIdleCallback(run, { timeout: 500 }) : setTimeout(run, 50) as unknown as number,
  cancel: id => { if (typeof cancelIdleCallback === 'function') cancelIdleCallback(id); else clearTimeout(id); },
};

/**
 * `createAskOnDeviceGraphCacheV1` for readings nobody typed (the measured "enhance" starter): a new reading is
 * worked out in idle time after the photo paints instead of inside the render that opens it. Until it arrives
 * `read` returns null and `onSettled` fires once it is ready, so the caller renders again. `readNow` reads at once,
 * cancelling a pending idle reading of the same request, for a caller that needs the answer before idle comes.
 */
export function createDeferredAskOnDeviceGraphCacheV1(onSettled: () => void, idle: IdleScheduler = browserIdle) {
  const cache = createAskOnDeviceGraphCacheV1();
  let settled = null as Readonly<{ text: string; photo: AskOnDevicePhotoV1; statistics: PhotoStatistics | null; graph: CreativeAssignmentGraphV1 | null }> | null;
  let pending = null as Readonly<{ id: number; text: string; photo: AskOnDevicePhotoV1; statistics: PhotoStatistics | null }> | null;
  const matches = (entry: { text: string; photo: AskOnDevicePhotoV1; statistics: PhotoStatistics | null } | null,
    text: string, photo: AskOnDevicePhotoV1, statistics: PhotoStatistics | null) =>
    entry !== null && entry.text === text && entry.statistics === statistics && samePhoto(entry.photo, photo);
  const cancel = () => { if (pending) idle.cancel(pending.id); pending = null; };
  const readNow = (text: string, photo: AskOnDevicePhotoV1, statistics: PhotoStatistics | null = null) => {
    if (matches(settled, text, photo, statistics)) return settled!.graph;
    cancel();
    const graph = cache(text, photo, statistics);
    settled = { text, photo, statistics, graph };
    return graph;
  };
  const read = (text: string, photo: AskOnDevicePhotoV1, statistics: PhotoStatistics | null = null) => {
    if (matches(settled, text, photo, statistics)) return settled!.graph;
    if (!matches(pending, text, photo, statistics)) {
      cancel();
      const id = idle.request(() => {
        if (pending?.id !== id) return;
        pending = null;
        readNow(text, photo, statistics);
        onSettled();
      });
      pending = { id, text, photo, statistics };
    }
    return null;
  };
  return { read, readNow, dispose: cancel };
}
