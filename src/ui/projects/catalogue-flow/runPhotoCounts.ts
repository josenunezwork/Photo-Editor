import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { photoDecided } from '@/ui/projects/overview/photoDecided';
import type { RunDetailsInput } from './runDetailsModel';

/**
 * One run's photos by state, for Details' "This run". What the person decided comes first and is read as the band reads
 * it, so a photo kept and then rejected or left out is left out in both; the rest is the grid's own state.
 */
export function runPhotoCounts({ ids, documents, decisions, resolvedStates, setAsideIds }: {
  readonly ids: ReadonlySet<string>;
  readonly documents: readonly Pick<LibraryDocumentRef, 'id' | 'flag'>[];
  readonly decisions: PhotoDecisions;
  readonly resolvedStates: ReadonlyMap<string, ProjectPhotoResolvedLookState>;
  readonly setAsideIds: ReadonlySet<string>;
}): Required<Pick<RunDetailsInput, 'ready' | 'needYou' | 'setAside' | 'kept' | 'originals' | 'leftOut'>> {
  const counts = { ready: 0, needYou: 0, setAside: 0, kept: 0, originals: 0, leftOut: 0 };
  const flags = new Map(documents.map(ref => [ref.id, ref.flag]));
  for (const id of ids) {
    const flag = flags.get(id);
    const decided = photoDecided(flag ? { id, flag } : { id }, decisions);
    const state = resolvedStates.get(id);
    if (decided) counts[decided === 'original' ? 'originals' : decided === 'left-out' ? 'leftOut' : 'kept'] += 1;
    else if (state === 'ready') counts.ready += 1;
    // A set-aside result is counted on its own, as the band counts it, never as needing the person.
    else if (state === 'needs-check' || state === 'held') counts[setAsideIds.has(id) ? 'setAside' : 'needYou'] += 1;
  }
  return counts;
}
