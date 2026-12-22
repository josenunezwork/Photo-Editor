/** What to know before a destination's photos go out. Pure but for the read check, which never asks for permission. */
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { isAnyLinkedSource, isLinkedSource } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { DestinationRecipe } from './destination';

export type PreflightCheckId = 'draft' | 'elsewhere' | 'unreadable' | 'permission' | 'unsaved' | 'small' | 'padded';

export interface PreflightCheck {
  readonly id: PreflightCheckId;
  readonly photoIds: readonly string[];
  /** These photos stay out of the run; the others go out and the line only says how. */
  readonly blocks: boolean;
}

export interface PreflightInput {
  readonly recipe: DestinationRecipe;
  /** Photos the destination still needs. */
  readonly wanted: readonly LibraryDocumentRef[];
  /** Photos of the project whose file is on another device. */
  readonly elsewhere: readonly LibraryDocumentRef[];
  readonly lookStates: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly unsavedIds: ReadonlySet<string>;
  readonly access: ReadonlyMap<string, PhotoAccess>;
}

export interface Preflight {
  /** The photos that would go out now. */
  readonly ready: readonly LibraryDocumentRef[];
  readonly checks: readonly PreflightCheck[];
}

const knownSize = ({ width, height }: LibraryDocumentRef) => width > 0 && height > 0;

/** The photo cannot reach the asked size without being enlarged, and no export enlarges. */
export function isTooSmall(ref: LibraryDocumentRef, recipe: DestinationRecipe): boolean {
  if (!knownSize(ref) || recipe.shape === 'original') return false;
  return recipe.shape === 'fit' ? Math.max(ref.width, ref.height) < recipe.longEdge
    : ref.width < recipe.width && ref.height < recipe.height;
}

/** The photo has another shape than the canvas, so background shows beside it. Rounding to whole pixels is no gap. */
export function needsPadding(ref: LibraryDocumentRef, recipe: DestinationRecipe): boolean {
  if (!knownSize(ref) || recipe.shape !== 'canvas') return false;
  const scale = Math.min(recipe.width / ref.width, recipe.height / ref.height);
  return recipe.width - ref.width * scale >= 1 || recipe.height - ref.height * scale >= 1;
}

export function preflight({ recipe, wanted, elsewhere, lookStates, unsavedIds, access }: PreflightInput): Preflight {
  const ids: Record<PreflightCheckId, string[]> = {
    draft: [], elsewhere: elsewhere.map(ref => ref.id), unreadable: [], permission: [], unsaved: [], small: [], padded: [],
  };
  const ready: LibraryDocumentRef[] = [];
  for (const ref of wanted) {
    const look = lookStates.get(ref.id);
    // As every export of finished photos does: a result nobody has kept yet is not what the project would deliver.
    if (look === 'ready' || look === 'needs-check') { ids.draft.push(ref.id); continue; }
    if (access.get(ref.id) === 'unreadable') { ids.unreadable.push(ref.id); continue; }
    ready.push(ref);
    if (access.get(ref.id) === 'ask') ids.permission.push(ref.id);
    if (unsavedIds.has(ref.id)) ids.unsaved.push(ref.id);
    if (isTooSmall(ref, recipe)) ids.small.push(ref.id);
    else if (needsPadding(ref, recipe)) ids.padded.push(ref.id);
  }
  const blocking = new Set<PreflightCheckId>(['draft', 'elsewhere', 'unreadable']);
  return {
    ready,
    checks: (Object.keys(ids) as PreflightCheckId[]).filter(id => ids[id].length > 0)
      .map(id => ({ id, photoIds: ids[id], blocks: blocking.has(id) })),
  };
}

/** `ask`: the browser will ask for the file again when the export reads it. */
export type PhotoAccess = 'ask' | 'unreadable';

/** Linked originals that cannot be opened now. Saved photos live in this app's own storage and are not read here. */
export async function photoAccess(refs: readonly LibraryDocumentRef[], signal: AbortSignal): Promise<ReadonlyMap<string, PhotoAccess>> {
  const found = new Map<string, PhotoAccess>();
  const queue = refs.filter(ref => isAnyLinkedSource(ref.source));
  const check = async (ref: LibraryDocumentRef) => {
    // A folder-grant file is read whole by its reader, so only the export itself finds one missing.
    if (!isLinkedSource(ref.source)) return;
    const { handle } = ref.source;
    try {
      if (typeof handle.queryPermission === 'function' && await handle.queryPermission({ mode: 'read' }) !== 'granted') {
        found.set(ref.id, 'ask');
        return;
      }
      await handle.getFile();
    } catch { found.set(ref.id, 'unreadable'); }
  };
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let ref = queue.shift(); ref && !signal.aborted; ref = queue.shift()) await check(ref);
  }));
  return found;
}
