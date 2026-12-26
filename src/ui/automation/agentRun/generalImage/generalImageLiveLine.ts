import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_LIVE_LINE_COPY as COPY } from './generalImageLiveLineCopy';
import { GENERAL_IMAGE_PROGRESS_COPY } from './generalImageSetupCopy';
import { generalImageLiveStage } from './generalImageStageTiming';

/** How long a newly arrived journal event speaks before the running request's sentence takes the line back. */
export const GENERAL_IMAGE_LIVE_EVENT_MS = 1_500;
/** How long one request runs before its quiet seconds appear; a quick call never shows a number. */
export const GENERAL_IMAGE_QUIET_AFTER_MS = 10_000;

export type GeneralImageLiveLine = Readonly<{ key: string; text: string; quietSeconds: number | null }>;
/** `requirements` is optional: a caller that leaves it out gets the planner's usual sentence. */
type LiveLineView = Pick<GeneralImageTaskView, 'taskId' | 'phase' | 'activeRequest' | 'imageVariantsPending' | 'journal' | 'candidates' | 'directPicture'> & { readonly requirements?: readonly unknown[] };

/**
 * The rail's sentence for the running step. A journal event this lane words wins for 1.5 s unless a request started
 * after it; otherwise the running request speaks, and its quiet seconds count this one call, not the whole run.
 * The sentence agrees with the rail's step: the planner's first call reads, a later one works out or rethinks the steps.
 * Kinds and events without a sentence fall to the stage sentence. `key` changes only when the sentence's source does,
 * so the seconds tick without re-animating the text. Null when nothing is running.
 */
export function generalImageLiveLine(view: LiveLineView, now: number): GeneralImageLiveLine | null {
  const request = view.activeRequest;
  let newest: GeneralImageTaskView['journal'][number] | null = null;
  for (const entry of view.journal) {
    if (entry.taskId !== view.taskId) continue;
    if (!newest || entry.at > newest.at || (entry.at === newest.at && entry.sequence > newest.sequence)) newest = entry;
  }
  if (newest && now - newest.at < GENERAL_IMAGE_LIVE_EVENT_MS && (!request || request.startedAt <= newest.at)) {
    const text = newest.event === 'candidate' ? COPY.draftOnPhoto(Math.max(1, view.candidates.length))
      : (COPY.event as Partial<Record<string, string>>)[newest.event];
    if (text) return { key: `event:${newest.taskId}:${String(newest.sequence)}`, text, quietSeconds: null };
  }
  const elapsed = request ? now - request.startedAt : 0;
  const quietSeconds = request && elapsed >= GENERAL_IMAGE_QUIET_AFTER_MS ? Math.floor(elapsed / 1000) : null;
  const text = generalImageRequestSentence(view);
  if (request && text) return { key: `request:${request.kind}:${String(request.startedAt)}`, text, quietSeconds };
  const stage = generalImageLiveStage(view);
  if (!stage) return null;
  return { key: request ? `request:${request.kind}:${String(request.startedAt)}` : `stage:${stage}`, text: GENERAL_IMAGE_PROGRESS_COPY.stage[stage], quietSeconds };
}

/**
 * The running request's own sentence, never a journal event's: Ask's closed row says it, and that row is not re-rendered
 * often enough to retire a 1.5 s event sentence on time. Null with no request, or a kind with no sentence of its own.
 */
export function generalImageRequestSentence(view: LiveLineView): string | null {
  // A direct picture is one step from the press to the picture, whatever is on the wire at the moment.
  if (view.directPicture && view.phase !== 'publishing') return COPY.onePicture;
  const request = view.activeRequest;
  if (!request) return null;
  const replanning = request.kind === 'planner' && view.journal.some(entry => entry.taskId === view.taskId && entry.event === 'verdict');
  // The rail shows the planner's first call as Reading until a part is named (generalImagePhotoWorkStep), so the
  // sentence under it reads as well instead of saying "Working out the steps" under "Reading".
  const firstRead = request.kind === 'planner' && !replanning && view.requirements?.length === 0;
  return (replanning ? COPY.replanning : firstRead ? COPY.readingRequest : (COPY.request as Partial<Record<string, string>>)[request.kind]) ?? null;
}

/**
 * The newest "Draft n is on the photo" sentence of this task and when its event was logged, or null. The rail owes this
 * sentence its screen time even when the next request starts at once, so the hook queues it instead of letting the
 * request's sentence skip it.
 */
export function generalImageDraftLine(view: LiveLineView): Readonly<{ line: GeneralImageLiveLine; at: number }> | null {
  let newest: GeneralImageTaskView['journal'][number] | null = null;
  for (const entry of view.journal) {
    if (entry.taskId !== view.taskId || entry.event !== 'candidate') continue;
    if (!newest || entry.at > newest.at || (entry.at === newest.at && entry.sequence > newest.sequence)) newest = entry;
  }
  if (!newest) return null;
  return { line: { key: `event:${newest.taskId}:${String(newest.sequence)}`, text: COPY.draftOnPhoto(Math.max(1, view.candidates.length)), quietSeconds: null }, at: newest.at };
}
