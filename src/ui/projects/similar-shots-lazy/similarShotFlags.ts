import { mutateProject } from '@/lib/library/libraryDb';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { recordedWrite } from '@/state/projectUndoStack';
import { isHandChosenOrRated, isHandRated, type FlagDecision } from './similarShotGrouping';

export interface SimilarShotFlagCommitResult {
  readonly status: 'changed' | 'unchanged' | 'missing' | 'refused';
  readonly change: ProjectChange | null;
  readonly picked: number;
  readonly rejected: number;
}

/** Applies pick/reject decisions in one atomic transaction + Undo step, re-checking manual picks/ratings on the stored preimage. */
export async function commitSimilarShotFlags(
  projectKey: Pick<LibraryProject, 'id' | 'createdAt'>,
  decisions: readonly FlagDecision[],
  options: { readonly protectAllManual?: boolean; readonly explicitKeepId?: string; readonly replaceablePickIds?: ReadonlySet<string>; readonly now?: () => number } = {},
): Promise<SimilarShotFlagCommitResult> {
  if (!decisions.length) return { status: 'unchanged', change: null, picked: 0, rejected: 0 };
  const wanted = new Map(decisions.map(d => [d.id, d.flag]));
  let changes: Array<{ readonly id: string; readonly before: 'pick' | 'reject' | null; readonly after: 'pick' | 'reject' }> = [];
  let picked = 0, rejected = 0, refused = false;

  const { result, change } = await recordedWrite(
    projectKey.id,
    step => mutateProject(projectKey.id, project => {
      changes = []; picked = 0; rejected = 0; refused = false;
      if (project.createdAt !== projectKey.createdAt || project.deletedAt !== undefined) { refused = true; return null; }
      const documents = project.documents.map(ref => {
        const next = wanted.get(ref.id);
        if (!next) return ref;
        const explicit = options.explicitKeepId === ref.id;
        const replaceable = !options.protectAllManual && ref.flag === 'pick' && !isHandRated(ref) && Boolean(options.replaceablePickIds?.has(ref.id));
        if ((options.protectAllManual || (!explicit && !replaceable)) && isHandChosenOrRated(ref)) return ref;
        const before = ref.flag ?? null;
        if (before === next) return ref;
        changes.push({ id: ref.id, before, after: next });
        if (next === 'pick') picked++; else rejected++;
        return { ...ref, flag: next };
      });
      if (!changes.length) return null;
      return { ...project, updatedAt: Math.max(options.now?.() ?? Date.now(), project.updatedAt + 1), documents };
    }, step),
    written => (written.status === 'changed' && changes.length ? { projectId: projectKey.id, createdAt: written.project.createdAt, field: 'flag', changes } : null),
  );

  if (result.status === 'missing') return { status: 'missing', change: null, picked: 0, rejected: 0 };
  if (refused) return { status: 'refused', change: null, picked: 0, rejected: 0 };
  if (result.status === 'changed' && change) {
    try { useLibraryStore.getState().applySyncProjectPostimage(result.project, true); } catch { /* Already persisted. */ }
    return { status: 'changed', change, picked, rejected };
  }
  return { status: 'unchanged', change: null, picked: 0, rejected: 0 };
}
