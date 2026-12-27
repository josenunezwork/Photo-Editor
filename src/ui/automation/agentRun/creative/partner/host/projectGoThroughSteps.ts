import { useSyncExternalStore } from 'react';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { clearProjectGoThrough, matchingGoThrough, readGoThrough, readGoThroughVersion, setGoThrough, subscribeGoThrough, watchGoThroughDeparture, type GoThroughOrder } from '@/ui/projects/projectGoThrough';

/** Re-renders callers such as AskProjectSave whenever the go-through list advances or ends. */
export const useProjectGoThroughVersion = (): number => useSyncExternalStore(subscribeGoThrough, readGoThroughVersion);

/** The next photo of the list, null after its last one, undefined for a photo outside it. */
export function goThroughAfter(project: LibraryProject, active: GoThroughOrder, refId: string): LibraryDocumentRef | null | undefined {
  const byId = new Map(project.documents.map(ref => [ref.id, ref]));
  const list = active.refIds.flatMap(id => {
    const ref = byId.get(id);
    return ref && (ref.source.kind !== 'placeholder' || ref.id === refId) ? [ref] : [];
  });
  const at = list.findIndex(ref => ref.id === refId);
  if (at >= 0) return list[at + 1] ?? null;
  if (active.detourRefId === refId) return list[0] ?? null;
  return undefined;
}

/**
 * Advances the go-through list ahead of switching/opening the next photo so the arriving tab never renders a stale next
 * photo and an unsaved same-project detour does not wipe the remaining list. Reverts if the open/switch fails.
 */
export function stepProjectGoThrough(
  project: Pick<LibraryProject, 'id' | 'createdAt'>,
  fromRefId: string,
  toRefId: string,
): { readonly inGoThrough: boolean; readonly settle: (opened: boolean) => void } {
  const active = matchingGoThrough(project);
  if (!active || (!active.refIds.includes(fromRefId) && active.detourRefId !== fromRefId)) {
    return { inGoThrough: false, settle: () => {} };
  }
  const previous = active;
  const inGoThrough = active.refIds.includes(toRefId);
  const remaining = active.refIds.filter(id => id !== fromRefId);
  let stepped: GoThroughOrder | null = null;
  let clearedVersion = -1;
  if (!remaining.length) {
    clearProjectGoThrough();
    clearedVersion = readGoThroughVersion();
  } else {
    stepped = {
      ...active,
      refIds: remaining,
      detourRefId: inGoThrough ? null : toRefId,
      departingRefId: fromRefId,
    };
    setGoThrough(stepped);
  }
  return {
    inGoThrough,
    settle: (opened: boolean) => {
      if (opened) {
        if (stepped && readGoThrough() === stepped) setGoThrough({ ...stepped, departingRefId: null });
        return;
      }
      if (stepped ? readGoThrough() === stepped : readGoThrough() === null && readGoThroughVersion() === clearedVersion) {
        setGoThrough(previous);
        watchGoThroughDeparture();
      }
    },
  };
}

/** Ends the go-through list when saving its last photo without stepping onward. */
export function finishPhotoInProjectGoThrough(project: LibraryProject, refId: string): void {
  const active = matchingGoThrough(project);
  if (!active || (!active.refIds.includes(refId) && active.detourRefId !== refId)) return;
  if (goThroughAfter(project, active, refId) === null) clearProjectGoThrough();
}
