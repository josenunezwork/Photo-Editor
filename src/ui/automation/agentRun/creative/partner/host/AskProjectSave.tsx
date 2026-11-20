import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { ProjectPhotoConflictCanvasContext, ProjectPhotoConflictLink, ProjectPhotoConflictNotice, useCanvasConflictTarget } from '@/ui/projects/projectPhotoConflictPlacement';
import { useContext, useEffect, useRef, useState } from 'react';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { documentTabHasUnsavedWork, useProjectCollectionSaveStore, useSavedProjectTabIds } from '@/ui/projects/projectCollectionSaveState';
import { getProjectDocumentLink, projectPhotoIsStale } from '@/ui/projects/projectDocumentLinkage';
import { useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { isProjectPhotoConflictMessage, PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_PROJECT_SAVE_COPY as COPY } from './askProjectSaveCopy';

const PRIMARY_SAVE_CLASS = 'focus-ring inline-flex h-7 w-fit items-center rounded bg-action px-2.5 text-[11px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11';

/** Ask's post-Keep save uses the project save path; leaving Ask or opening the hub fences publication. */
export function AskProjectSave({ actions, active }: Readonly<{ actions: CanvasActions | null; active: boolean }>) {
  const noticeOnCanvas = useContext(ProjectPhotoConflictCanvasContext);
  const canvasConflictTarget = useCanvasConflictTarget();
  const document = useEditorStore(state => state.document);
  const editorDirty = useEditorStore(state => state.dirty);
  const tabId = useDocumentTabsStore(state => state.activeTabId);
  const tabs = useDocumentTabsStore(state => state.tabs);
  const projects = useLibraryStore(state => state.projects);
  const savedProjectTabIds = useSavedProjectTabIds();
  useProjectCollectionSaveStore(state => state.epoch);
  useProjectDocumentLinkStore(state => state.epoch);
  const link = document ? getProjectDocumentLink(document.id) : null;
  const project = projects.find(item => item.id === link?.projectId);
  const ref = project?.documents.find(item => item.id === link?.refId);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const owner = useRef(0);
  const running = useRef(false);
  useEffect(() => {
    const generation = owner; // Counter, not a DOM node: cleanup must bump the same live value.
    generation.current++; setNotice(null);
    return () => { generation.current++; };
  }, [document, active]);
  if (!active || !document || !project || !ref || ref.source.kind === 'placeholder' || !actions) return null;

  const activeTab = tabId !== null ? tabs.find(tab => tab.id === tabId) : undefined;
  const tabDirty = activeTab ? activeTab.dirty : editorDirty;
  const dirtyInProject = !(tabId !== null && savedProjectTabIds.has(tabId))
    && documentTabHasUnsavedWork({ dirty: tabDirty, session: { document } }, projects);
  const stale = isProjectPhotoConflictMessage(notice) || projectPhotoIsStale(document, project, ref);
  if (!dirtyInProject && !stale && !notice) return null;
  const save = async (expectedHead?: ProjectPhotoHead) => {
    if (running.current) return;
    running.current = true; setBusy(true); setNotice(null);
    const ticket = owner.current;
    const mayPublish = () => owner.current === ticket && !useEditorStore.getState().hubOpen;
    try {
      const assessment = await assessProjectSnapshotCapacity(document, 'editable');
      if (owner.current !== ticket) return;
      if (assessment.decision !== 'save-requested') { setNotice(COPY.editableRequired); return; }
      await saveProjectEdit(project.id, ref, document, actions, 'editable', { assertMaySave: mayPublish, expectedHead });
      if (owner.current === ticket) setNotice(PROJECT_LINKED_COPY.saved);
    } catch (error) {
      if (owner.current !== ticket) return;
      const message = error instanceof Error ? error.message : '';
      setNotice(isProjectPhotoConflictMessage(message) || message === PROJECT_LINKED_COPY.full || message === PROJECT_LINKED_COPY.changed ? message : PROJECT_LINKED_COPY.failed);
    } finally { running.current = false; setBusy(false); }
  };
  return <section data-ask-project-save="true" className="grid shrink-0 gap-1.5 border-b border-border bg-panel px-3 py-2 text-[11px] text-secondary">
    {dirtyInProject || stale ? <p className="text-primary">{COPY.keptDirty(project.name)}</p> : null}
    {stale && noticeOnCanvas && canvasConflictTarget ? <ProjectPhotoConflictLink className={`${ASK_CONTROL_CLASS} w-fit`} /> : stale ? <ProjectPhotoConflictNotice actions={actions} project={project} photo={ref} document={document} tabId={tabId}
      busy={busy} forced onSaveAsNew={head => { void save(head); }} /> : dirtyInProject ? <button type="button" className={PRIMARY_SAVE_CLASS} disabled={busy} onClick={() => { void save(); }}>{busy ? COPY.saving : COPY.saveToProject(project.name)}</button> : null}
    {notice && !isProjectPhotoConflictMessage(notice) ? <p role="status">{notice}</p> : null}
  </section>;
}
