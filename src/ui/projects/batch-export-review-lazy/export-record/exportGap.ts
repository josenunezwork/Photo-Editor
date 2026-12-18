import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';

/** The state a photo is in, as the only thing said about why it is outside an export or unfinished inside one. */
export type ExportGapWhy = 'need-you' | 'ready-not-kept' | 'no-look' | 'not-chosen';

export interface ExportGapPhoto { readonly id: string; readonly title: string; readonly why: ExportGapWhy }

export interface ExportGap {
  /** Project photos outside this export, in the project's own order. */
  readonly notInExport: readonly ExportGapPhoto[];
  /** In this export without a kept look; empty unless some photo in the export is kept. */
  readonly unfinishedInExport: readonly ExportGapPhoto[];
}

/** The groups a gap is listed in, in the order they are drawn. */
export const EXPORT_GAP_ORDER: readonly ExportGapWhy[] = ['need-you', 'ready-not-kept', 'no-look', 'not-chosen'];

/**
 * What an export leaves behind and what it would send out unfinished.
 *
 * The universe is walked once and every entry lands either in the export or in `notInExport`, so
 * `notInExport.length` plus the universe's photos that are in the export always equals the universe: the account
 * cannot be made to skip a photo by adding a filter here. While the look states are not known
 * (`lookStatusReady` false) no state is claimed: every photo outside is `not-chosen` and none is called unfinished.
 * A photo of `included` that the universe does not hold has no name to show and is left out of both lists.
 */
export function exportGap(input: {
  readonly universe: readonly { readonly id: string; readonly title: string }[];
  readonly included: readonly { readonly id: string }[];
  readonly lookStates: ReadonlyMap<string, ProjectPhotoLookState>;
  /** A photo the person fixed by hand counts as finished. */
  readonly fixedPhotoIds?: ReadonlySet<string>;
  readonly lookStatusReady: boolean;
}): ExportGap {
  const { universe, included, lookStates, fixedPhotoIds, lookStatusReady } = input;
  const includedIds = new Set(included.map(photo => photo.id));
  const whyOf = (id: string): ExportGapWhy => {
    if (!lookStatusReady) return 'not-chosen';
    const state = lookStates.get(id);
    if (state === 'kept' || fixedPhotoIds?.has(id)) return 'not-chosen';
    return state === 'needs-check' ? 'need-you' : state === 'ready' ? 'ready-not-kept' : 'no-look';
  };
  const someKept = lookStatusReady && included.some(photo => lookStates.get(photo.id) === 'kept');
  const notInExport: ExportGapPhoto[] = [];
  const unfinishedInExport: ExportGapPhoto[] = [];
  for (const { id, title } of universe) {
    const why = whyOf(id);
    if (!includedIds.has(id)) notInExport.push({ id, title, why });
    // Inside the export, `not-chosen` can only mean kept or fixed by hand: both are finished.
    else if (someKept && why !== 'not-chosen') unfinishedInExport.push({ id, title, why });
  }
  return { notInExport, unfinishedInExport };
}
