import { mutateProject } from '@/lib/library/libraryDb';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryProject } from '@/lib/library/types';
import { invertedPatch, productPatch, stamped, undonePatch, type ProductPatchEntry } from '@/lib/library/products-lazy/productEdits';
import { useLibraryStore } from '@/state/libraryStore';
import { recordedWrite } from '@/state/projectUndoStack';

export interface ProductStep { readonly field: 'products' | 'title'; readonly name: string }
type ProjectKey = Pick<LibraryProject, 'id' | 'createdAt'>;

function publish(project: LibraryProject | undefined): void {
  if (project) useLibraryStore.getState().applySyncProjectPostimage(project);
}

/** Saves one edit as one step of the project's Undo. False when it changed nothing; throws when it was refused or failed. */
export async function saveProductEdit(key: ProjectKey, step: ProductStep, edit: (project: LibraryProject) => LibraryProject): Promise<boolean> {
  let entries: ProductPatchEntry[] = [];
  const { result, change } = await recordedWrite(key.id, turn => mutateProject(key.id, project => {
    if (project.createdAt !== key.createdAt || project.deletedAt !== undefined) return null;
    const next = edit(project);
    entries = productPatch(project, next);
    return entries.length === 0 ? null : stamped(next, project);
  }, turn), written => (written.status === 'changed' ? productChange(key, step, entries) : null));
  if (result.status === 'missing') throw new Error('This project is no longer on this device.');
  if (change) publish(result.project);
  return change !== null;
}

function productChange(key: ProjectKey, step: ProductStep, entries: readonly ProductPatchEntry[]): ProjectChange {
  const take = async (patch: readonly ProductPatchEntry[], whole: boolean) => {
    let outcome: ReturnType<typeof undonePatch>['outcome'] = { status: 'gone', restored: 0, changedSince: 0, missing: 0 };
    const written = await mutateProject(key.id, project => {
      const undone = undonePatch(project, key.createdAt, patch, whole);
      outcome = undone.outcome;
      return undone.project;
    }, 'not-the-person');
    if (written.status === 'changed') publish(written.project);
    return outcome;
  };
  return {
    projectId: key.id,
    createdAt: key.createdAt,
    field: step.field,
    changes: entries.map(entry => (entry.kind === 'photo' && entry.field === 'title'
      ? { id: entry.id, before: entry.before as string, after: entry.after as string }
      : { id: entry.kind === 'shots' ? 'shots' : entry.id, before: null, after: null })),
    kept: {
      name: step.name,
      undo: () => take(entries, false),
      redo: async () => {
        const outcome = await take(invertedPatch(entries), true);
        return outcome.status === 'done' && outcome.restored > 0 ? productChange(key, step, entries) : null;
      },
    },
  };
}
