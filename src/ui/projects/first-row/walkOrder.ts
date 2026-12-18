import type { FirstRowPlanV1, FirstRowReason } from '@/lib/automation/project/record/firstRowPolicy';
import { RESULT_WALK_COPY as COPY } from './resultWalkCopy';

/** One result the walk stops on, with what its look row stores. */
export interface WalkStop {
  readonly ordinal: number;
  readonly documentRefId: string;
  /** Drawn after the photo's name. */
  readonly position: string;
  readonly sampled: boolean;
  readonly shownReasons: readonly string[];
}

/** The first row's walk: the plan's entries that are still ready, in plan order. */
export function walkStops(plan: FirstRowPlanV1, targetIds: readonly string[], isReady: (id: string) => boolean,
  captionOf: (reason: FirstRowReason) => string): readonly WalkStop[] {
  const stops: WalkStop[] = [];
  for (const entry of plan.walk) {
    const documentRefId = targetIds[entry.ordinal];
    if (!documentRefId || !isReady(documentRefId)) continue;
    // A spot check reads as one, even when it also carries a reason: its number is its place in the sample.
    const position = entry.sampleIndex !== null ? COPY.spotCheck(entry.sampleIndex + 1, plan.sampleSize)
      : entry.reason !== null ? captionOf(entry.reason) : '';
    stops.push({ ordinal: entry.ordinal, documentRefId, position, sampled: entry.sampleIndex !== null, shownReasons: entry.shownReasons });
  }
  return stops;
}

/** "The rest": ready results with no counted look yet, in run order. Never `sampled` unless the plan says so. */
export function restStops(plan: FirstRowPlanV1, targetIds: readonly string[], isReady: (id: string) => boolean,
  lookedResultIds: ReadonlySet<string>, jobId: string): readonly WalkStop[] {
  const planned = new Map(plan.walk.map(entry => [entry.ordinal, entry]));
  const chosen: { readonly ordinal: number; readonly documentRefId: string }[] = [];
  targetIds.forEach((documentRefId, ordinal) => {
    // Same id the look row is written under (`lookResultId`); spelled here so this stays a pure, eager module.
    if (documentRefId && isReady(documentRefId) && !lookedResultIds.has(`method:${jobId}:${ordinal}`)) chosen.push({ ordinal, documentRefId });
  });
  return chosen.map(({ ordinal, documentRefId }, index) => {
    const entry = planned.get(ordinal);
    return {
      ordinal, documentRefId, position: COPY.ofRest(index + 1, chosen.length),
      sampled: entry?.sampleIndex !== null && entry?.sampleIndex !== undefined,
      shownReasons: entry?.shownReasons ?? [],
    };
  });
}
