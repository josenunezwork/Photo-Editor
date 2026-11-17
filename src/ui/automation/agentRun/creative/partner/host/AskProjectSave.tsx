import { useEffect, useRef, useState } from 'react';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_PROJECT_SAVE_COPY as COPY } from './askProjectSaveCopy';

/** Ask's post-Keep save uses the project save path; leaving Ask or opening the hub fences publication. */
export function AskProjectSave({ actions, active }: Readonly<{ actions: CanvasActions | null; active: boolean }>) {
  const document = useEditorStore(state => state.document);
  const projects = useLibraryStore(state => state.projects);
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

  const save = async () => {
    if (running.current) return;
    running.current = true; setBusy(true); setNotice(null);
    const ticket = owner.current;
    const mayPublish = () => owner.current === ticket && !useEditorStore.getState().hubOpen;
    try {
      const assessment = await assessProjectSnapshotCapacity(document, 'editable');
      if (owner.current !== ticket) return;
      if (assessment.decision !== 'save-requested') { setNotice(COPY.editableRequired); return; }
      await saveProjectEdit(project.id, ref, document, actions, 'editable', { assertMaySave: mayPublish });
      if (owner.current === ticket) setNotice(PROJECT_LINKED_COPY.saved);
    } catch (error) {
      if (owner.current !== ticket) return;
      const message = error instanceof Error ? error.message : '';
      setNotice(message === PROJECT_LINKED_COPY.full || message === PROJECT_LINKED_COPY.changed ? message : PROJECT_LINKED_COPY.failed);
    } finally { running.current = false; setBusy(false); }
  };
  return <section data-ask-project-save="true" className="grid shrink-0 gap-1 border-b border-border px-3 py-2 text-[11px] text-secondary">
    <p>{COPY.meaning(project.name)}</p>
    <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={busy} onClick={() => { void save(); }}>{busy ? COPY.saving : COPY.save}</button>
    {notice ? <p role="status">{notice}</p> : null}
  </section>;
}
