import type { LibraryDocumentRef } from '@/lib/library/types';
import type { AutomationProjectResultReceipt, AutomationRunGuard } from '@/lib/automation/recipe/runtime';
import type { AutomationTransientDocumentLease } from '@/lib/automation/agent/canvasPort';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { savedCopyNotes } from '@/lib/project/layersLeftOut';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { readProjectCollectionSaveReceipt } from './projectCollectionSaveState';
import { unseenLossNotes } from './projectDocumentLinkState';
import { saveProjectEdit } from './saveProjectEdit';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

/** Saves while the isolated result still owns its GPU resources; closing it cannot discard the saved edit. */
export async function retainProjectBatchResult(actions: CanvasActions, projectId: string, expected: LibraryDocumentRef,
  lease: AutomationTransientDocumentLease, guard?: AutomationRunGuard): Promise<AutomationProjectResultReceipt> {
  const assertActive = () => { guard?.assertActive(); lease.assertActive(); lease.mutationAuthority.assertActive(); return true; };
  assertActive();
  const ref = useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents.find(item => item.id === expected.id);
  const document = useEditorStore.getState().document;
  if (!ref || !document || document.id !== lease.documentId || ref.source.kind !== expected.source.kind
    || ref.revisionAtAdd !== expected.revisionAtAdd || (ref.versions?.length ?? 0) !== (expected.versions?.length ?? 0)
    || (ref.source.kind === 'snapshot' && expected.source.kind === 'snapshot' && ref.source.tileDocumentId !== expected.source.tileDocumentId)) throw new Error(COPY.changed);
  if (ref.source.kind === 'handle' && expected.source.kind === 'handle'
    && ref.source.handle !== expected.source.handle && !await ref.source.handle.isSameEntry(expected.source.handle)) throw new Error(COPY.changed);
  assertActive();
  const saved = await saveProjectEdit(projectId, ref, document, actions, 'editable', { assertMaySave: assertActive });
  if (saved.source.kind !== 'snapshot') throw new Error(COPY.changed);
  const keptDepth = readProjectCollectionSaveReceipt(document, projectId, ref.id)?.storedDepth === 16;
  const notes = unseenLossNotes(document, keptDepth);
  if (notes.length > 0) savedCopyNotes.set(saved.source.tileDocumentId, notes.join(' '));
  const project = useLibraryStore.getState().projects.find(item => item.id === projectId);
  if (!project || project.documents.find(item => item.id === expected.id) !== saved) throw new Error(COPY.changed);
  return { tileDocumentId: saved.source.tileDocumentId, projectUpdatedAt: project.updatedAt };
}
