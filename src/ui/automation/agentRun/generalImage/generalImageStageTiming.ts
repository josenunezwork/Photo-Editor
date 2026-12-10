import type { GeneralImageActiveRequest, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImagePhotoWorkStep, type GeneralImagePhotoWorkStep } from './generalImageCanvasResultCopy';

const requestStage = {
  'worker-status': 'preparing',
  retire: 'retiring',
  planner: 'planning',
  capture: 'preparing',
  region: 'findingArea',
  experiment: 'draftingLocally',
  compose: 'draftingLocally',
  'image-edit': 'waitingForService',
  'image-variants-select': 'checking',
  'image-variants-finish': 'checking',
  critic: 'checking',
  publish: 'saving',
} as const satisfies Record<GeneralImageActiveRequest['kind'], string>;

export type GeneralImageLiveStage = typeof requestStage[keyof typeof requestStage] | 'paused';

export function generalImageLiveStage(view: Pick<GeneralImageTaskView, 'phase' | 'activeRequest' | 'imageVariantsPending'>): GeneralImageLiveStage | null {
  switch (view.phase) {
    case 'held': return 'paused';
    case 'publishing': return 'saving';
    case 'planning':
    case 'experimenting':
    case 'reviewing':
      if (view.activeRequest) return requestStage[view.activeRequest.kind];
      if (view.imageVariantsPending) return 'waitingForService';
      if (view.phase === 'experimenting') return 'draftingLocally';
      return view.phase === 'reviewing' ? 'checking' : 'preparing';
    default: return null;
  }
}

/** The four steps of the panel's step rail, in the order a request passes them; the canvas pill names the same steps. */
export const GENERAL_IMAGE_RAIL_STEPS: readonly GeneralImagePhotoWorkStep[] = Object.freeze(['reading', 'planning', 'painting', 'checking']);

type RailView = Pick<GeneralImageTaskView, 'phase' | 'activeRequest' | 'imageVariantsPending'> & { readonly requirements: readonly unknown[] };

/** The rail step the running work is in, read exactly as the canvas pill reads it; null when nothing runs or it is saving. */
export function generalImageRailStep(view: RailView): GeneralImagePhotoWorkStep | null {
  const stage = generalImageLiveStage(view);
  if (stage === null || stage === 'saving' || stage === 'paused') return null;
  return generalImagePhotoWorkStep(view.phase, view.activeRequest?.kind ?? null, view.requirements.length > 0);
}

/**
 * What the rail has seen for one request: the step running now, since when, and the measured time each finished step
 * took. Durations come only from step changes this page saw; a step passed before the panel mounted has none.
 */
export interface GeneralImageStepTrack {
  readonly taskId: string;
  readonly current: GeneralImagePhotoWorkStep | null;
  readonly since: number;
  readonly totals: Readonly<Partial<Record<GeneralImagePhotoWorkStep, number>>>;
  readonly seen: readonly GeneralImagePhotoWorkStep[];
  /** How many times drafting started; a second start is a repair round. */
  readonly drafts: number;
}

export type GeneralImageRailStatus = 'done' | 'live' | 'todo';

/** Moves the track to `step` at `now`; the same step again changes nothing, so a repeated render cannot double-count. */
export function advanceGeneralImageStepTrack(track: GeneralImageStepTrack | null, taskId: string, step: GeneralImagePhotoWorkStep | null, now: number): GeneralImageStepTrack {
  if (!track || track.taskId !== taskId) {
    return { taskId, current: step, since: now, totals: {}, seen: step ? [step] : [], drafts: step === 'painting' ? 1 : 0 };
  }
  if (track.current === step) return track;
  const totals = { ...track.totals };
  if (track.current) totals[track.current] = (totals[track.current] ?? 0) + Math.max(0, now - track.since);
  return {
    taskId, current: step, since: now, totals,
    seen: step && !track.seen.includes(step) ? [...track.seen, step] : track.seen,
    drafts: track.drafts + (step === 'painting' ? 1 : 0),
  };
}

/** A step is done once it ran (or a later step runs), live while it runs, and still to come otherwise. */
export function generalImageRailStatus(track: GeneralImageStepTrack | null, step: GeneralImagePhotoWorkStep): GeneralImageRailStatus {
  if (!track) return 'todo';
  if (track.current === step) return 'live';
  const at = GENERAL_IMAGE_RAIL_STEPS.indexOf(step);
  const now = track.current ? GENERAL_IMAGE_RAIL_STEPS.indexOf(track.current) : GENERAL_IMAGE_RAIL_STEPS.length;
  return track.seen.includes(step) || at < now ? 'done' : 'todo';
}

// The rail outlives a panel remount (Ask closing and reopening the engine view), so tracks are kept per request.
const tracks = new Map<string, GeneralImageStepTrack>();
const MAX_TRACKS = 4;

/** Records the step `view` is in for its request and returns that request's track. */
export function generalImageStepTrack(view: RailView & Pick<GeneralImageTaskView, 'taskId'>, now: number): GeneralImageStepTrack | null {
  if (!view.taskId) return null;
  const previous = tracks.get(view.taskId) ?? null;
  // A pause keeps the rail where it stopped; the step resumes when the work does.
  if (view.phase === 'held' && previous) return previous;
  const next = advanceGeneralImageStepTrack(previous, view.taskId, generalImageRailStep(view), now);
  if (next !== previous) {
    tracks.delete(view.taskId);
    tracks.set(view.taskId, next);
    while (tracks.size > MAX_TRACKS) tracks.delete(tracks.keys().next().value!);
  }
  return next;
}

/** Forgets every recorded track (tests). */
export function resetGeneralImageStepTracks(): void { tracks.clear(); }

/** Journal boundaries describe approximate stages, including local work and waiting between entries. */
export function generalImageStageTiming(view: Pick<GeneralImageTaskView, 'taskId' | 'phase' | 'startedAt' | 'journal'> & { readonly tasks: readonly Pick<GeneralImageTaskView['tasks'][number], 'taskId' | 'outcome' | 'endedAt'>[] }): Readonly<{ preparation: number; checking: number; waiting: number }> | null {
  const task = view.tasks.find(item => item.taskId === view.taskId && item.outcome === view.phase);
  if (!task || view.startedAt === null || task.endedAt < view.startedAt) return null;
  const entries = view.journal.filter(entry => entry.taskId === view.taskId);
  if (!entries.length || entries[0]!.sequence !== 1) return null;
  const reviewEnd = view.phase === 'published' ? [...entries].reverse().find(entry => entry.stage === 'review')?.at : undefined;
  const endedAt = reviewEnd ?? task.endedAt;
  const totals = { preparation: 0, checking: 0, waiting: 0 };
  let stage: keyof typeof totals | null = 'preparation';
  let at = view.startedAt;
  let sawEdit = false, sawReview = false;
  for (const entry of entries) {
    if (entry.at < at || entry.at > task.endedAt) return null;
    if (entry.at > endedAt) break;
    if (stage) totals[stage] += entry.at - at;
    at = entry.at;
    if (entry.event === 'hold' || entry.stage === 'question' || entry.stage === 'publish') stage = entry.stage === 'publish' ? null : 'waiting';
    else if (entry.stage === 'failure') stage = 'preparation';
    else if (entry.stage === 'experiment' && entry.candidateId && entry.measurement) { stage = 'checking'; sawEdit = true; }
    else if (entry.stage === 'review') { stage = 'preparation'; sawReview = true; }
    else if (entry.stage === 'plan' && stage !== 'checking') stage = 'preparation';
  }
  if (stage) totals[stage] += endedAt - at;
  return sawEdit && sawReview ? totals : null;
}
