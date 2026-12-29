import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { earlierVersionCount } from '@/ui/projects/projectPhotoCardMeta';

/** The state a photo is in, as the only thing said about why it is outside an export or unfinished inside one. */
export type ExportGapWhy = 'need-you' | 'ready-not-kept' | 'no-look' | 'left-out' | 'rejected' | 'unchanged' | 'on-another-device' | 'not-chosen';

export interface ExportGapPhoto { readonly id: string; readonly title: string; readonly why: ExportGapWhy }

export interface ExportGap {
  /** Project photos outside this export, in the project's own order. */
  readonly notInExport: readonly ExportGapPhoto[];
  /** In this export without a kept look; empty unless some photo in the export is kept. */
  readonly unfinishedInExport: readonly ExportGapPhoto[];
  /** Kept photos in this export that go out with their earlier look while a newer result waits for the person. */
  readonly earlierLookInExport: readonly Pick<ExportGapPhoto, 'id' | 'title'>[];
}

/** The groups a gap is listed in, in the order they are drawn. */
export const EXPORT_GAP_ORDER: readonly ExportGapWhy[] = [
  'need-you', 'ready-not-kept', 'no-look', 'left-out', 'rejected', 'on-another-device', 'unchanged', 'not-chosen',
];

/**
 * What an export leaves behind and what it would send out unfinished.
 *
 * The universe is walked once and every entry lands either in the export or in `notInExport`, so
 * `notInExport.length` plus the universe's photos that are in the export always equals the universe: the account
 * cannot be made to skip a photo by adding a filter here. `elsewhere` holds the project photos no export can read; they
 * are always outside and follow the universe's own. While the look states are not known
 * (`lookStatusReady` false) no state is claimed: every photo outside is `not-chosen` and none is called unfinished.
 * A photo of `included` that the universe does not hold has no name to show and is left out of both lists.
 */
export function exportGap(input: {
  /** Each photo's versions and linked original, when given, say whether it was edited by hand (see `whyOf`). */
  readonly universe: readonly (Pick<LibraryDocumentRef, 'id' | 'title'> & Partial<Pick<LibraryDocumentRef, 'versions' | 'originalHandle' | 'originalFolder' | 'flag'>>)[];
  /** Photos whose file lives on another device. */
  readonly elsewhere?: readonly Pick<LibraryDocumentRef, 'id' | 'title'>[];
  /** Photos an export of only what changed leaves out because the last export already has them. */
  readonly unchangedIds?: ReadonlySet<string>;
  readonly included: readonly { readonly id: string }[];
  readonly lookStates: ReadonlyMap<string, ProjectPhotoLookState>;
  /** A photo the person fixed by hand counts as finished. */
  readonly fixedPhotoIds?: ReadonlySet<string>;
  /** Photos the person left out of the project's exports (Leave Out): named as that wherever they are outside. */
  readonly leftOutIds?: ReadonlySet<string>;
  /** Kept photos with a newer result nobody has kept (`newerResults.ts`). */
  readonly newerResultIds?: ReadonlySet<string>;
  readonly lookStatusReady: boolean;
}): ExportGap {
  const { universe, elsewhere = [], unchangedIds, included, lookStates, fixedPhotoIds, leftOutIds, newerResultIds, lookStatusReady } = input;
  const includedIds = new Set(included.map(photo => photo.id));
  // A photo with no look waiting and an earlier version (a hand edit, or a linked original) is finished, as on the
  // page's "Finished photos" scope: it is never called "No look" or offered to leave out as unfinished. A run result
  // still waiting on a hand-edited photo keeps its own state, which is true of it.
  const whyOf = (photo: (typeof universe)[number]): ExportGapWhy => {
    if (!lookStatusReady) return 'not-chosen';
    const { id } = photo;
    if (leftOutIds?.has(id)) return 'left-out';
    const state = lookStates.get(id);
    if (state === 'kept' || fixedPhotoIds?.has(id)) return 'not-chosen';
    if (state === 'needs-check') return 'need-you';
    if (state === 'ready') return 'ready-not-kept';
    return earlierVersionCount(photo) > 0 ? 'not-chosen' : 'no-look';
  };
  const someKept = lookStatusReady && included.some(photo => lookStates.get(photo.id) === 'kept');
  const notInExport: ExportGapPhoto[] = [];
  const unfinishedInExport: ExportGapPhoto[] = [];
  const earlierLookInExport: Pick<ExportGapPhoto, 'id' | 'title'>[] = [];
  for (const photo of universe) {
    const { id, title } = photo;
    const why = whyOf(photo);
    if (!includedIds.has(id)) {
      // A reject was set aside on purpose, so it never reads as waiting for the person, whatever its look says.
      // When nothing in this export has a kept look, a plain photo outside it was simply not chosen, not missing a look.
      const outside = !lookStatusReady || why === 'left-out' ? why : photo.flag === 'reject' ? 'rejected'
        : unchangedIds?.has(id) && why !== 'need-you' && why !== 'ready-not-kept' ? 'unchanged'
          : !someKept && why === 'no-look' ? 'not-chosen' : why;
      notInExport.push({ id, title, why: outside });
    }
    // Inside the export, `not-chosen` can only mean kept, fixed or edited by hand: all are finished.
    else if (newerResultIds?.has(id) && !fixedPhotoIds?.has(id)) earlierLookInExport.push({ id, title });
    else if (someKept && why !== 'not-chosen') unfinishedInExport.push({ id, title, why });
  }
  for (const { id, title } of elsewhere) notInExport.push({ id, title, why: 'on-another-device' });
  return { notInExport, unfinishedInExport, earlierLookInExport };
}
