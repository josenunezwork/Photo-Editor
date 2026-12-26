/**
 * Atomic multi-photo flag updates for similar-shot actions ("Keep the best of
 * each" and "Keep this one").
 *
 * Commits picks and rejects across any number of photos in a single IndexedDB
 * transaction and records ONE `ProjectChange` (`field: 'flag'`) on the project
 * Undo stack, so a single Cmd+Z (or Undo button press) puts every photo back to
 * its exact prior flag. Nothing is ever deleted, and any photo already picked
 * or rated by hand is verified again against the live stored preimage before
 * writing so concurrent edits are never overwritten.
 */

import { mutateProject } from '@/lib/library/libraryDb';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { recordedWrite } from '@/state/projectUndoStack';
import { isHandChosenOrRated, isHandRated, type FlagDecision } from './similarShotGrouping';

export interface SimilarShotFlagCommitResult {
  readonly status: 'changed' | 'unchanged' | 'missing' | 'refused';
  readonly change: ProjectChange | null;
  readonly picked: number;
  readonly rejected: number;
}

/**
 * Applies heterogeneous per-photo flag decisions (`pick` and `reject`) in one
 * atomic project write and records one Undo step.
 *
 * When `protectManualOtherIds` is provided (or when `protectAllManual` is true),
 * the live stored document is re-checked inside `mutateProject` so a photo
 * already picked or rated by hand is never modified.
 */
export async function commitSimilarShotFlags(
  projectKey: Pick<LibraryProject, 'id' | 'createdAt'>,
  decisions: readonly FlagDecision[],
  options: {
    /** Protect every photo already picked or rated by hand (used by "Keep the best of each"). */
    readonly protectAllManual?: boolean;
    /** Protect every photo except the explicitly chosen keeper id (used by "Keep this one"). */
    readonly explicitKeepId?: string;
    /** Unrated picks made earlier by similar-shot actions in this session that may be replaced if the person changes their mind with K. */
    readonly replaceablePickIds?: ReadonlySet<string>;
    readonly now?: () => number;
  } = {},
): Promise<SimilarShotFlagCommitResult> {
  if (decisions.length === 0) {
    return { status: 'unchanged', change: null, picked: 0, rejected: 0 };
  }

  const wanted = new Map<string, 'pick' | 'reject'>();
  for (const decision of decisions) {
    wanted.set(decision.id, decision.flag);
  }

  let appliedChanges: Array<{ readonly id: string; readonly before: 'pick' | 'reject' | null; readonly after: 'pick' | 'reject' }> = [];
  let picked = 0;
  let rejected = 0;
  let refused = false;

  const { result, change } = await recordedWrite(
    projectKey.id,
    () => mutateProject(projectKey.id, project => {
      appliedChanges = [];
      picked = 0;
      rejected = 0;
      refused = false;
      if (project.createdAt !== projectKey.createdAt || project.deletedAt !== undefined) {
        refused = true;
        return null;
      }
      const nextDocs = project.documents.map(ref => {
        const nextFlag = wanted.get(ref.id);
        if (!nextFlag) return ref;

        // Re-verify against the durable preimage: never overwrite hand-picked or hand-rated photos
        // (unless changing an earlier unrated session pick inside "Keep this one").
        const isExplicitKeeper = options.explicitKeepId !== undefined && ref.id === options.explicitKeepId;
        const isReplaceableSessionPick =
          !options.protectAllManual
          && ref.flag === 'pick'
          && !isHandRated(ref)
          && Boolean(options.replaceablePickIds?.has(ref.id));
        if ((options.protectAllManual || (!isExplicitKeeper && !isReplaceableSessionPick)) && isHandChosenOrRated(ref)) {
          return ref;
        }

        const before = ref.flag ?? null;
        if (before === nextFlag) return ref;

        appliedChanges.push({ id: ref.id, before, after: nextFlag });
        if (nextFlag === 'pick') picked += 1;
        else rejected += 1;
        const updated: LibraryDocumentRef = { ...ref, flag: nextFlag };
        return updated;
      });

      if (appliedChanges.length === 0) return null;
      const now = options.now?.() ?? Date.now();
      return {
        ...project,
        updatedAt: Math.max(now, project.updatedAt + 1),
        documents: nextDocs,
      };
    }),
    (written): ProjectChange | null =>
      written.status === 'changed' && appliedChanges.length > 0
        ? {
            projectId: projectKey.id,
            createdAt: written.project.createdAt,
            field: 'flag',
            changes: appliedChanges,
          }
        : null,
  );

  if (result.status === 'missing') {
    return { status: 'missing', change: null, picked: 0, rejected: 0 };
  }
  if (refused) {
    return { status: 'refused', change: null, picked: 0, rejected: 0 };
  }
  if (result.status === 'changed' && change) {
    try {
      useLibraryStore.getState().applySyncProjectPostimage(result.project, true);
    } catch {
      // Flags are already durably saved; store refreshes on next read.
    }
    return { status: 'changed', change, picked, rejected };
  }
  return { status: 'unchanged', change: null, picked: 0, rejected: 0 };
}
