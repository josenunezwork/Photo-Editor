import { useEffect, useRef, useState } from 'react';
import { assessProjectSnapshotCapacity } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { captureFittingLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { getProjectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_PROJECT_SAVE_COPY as COPY } from './askProjectSaveCopy';

/** Saving the kept document is a separate gesture; the GPU capture never reads Ask's draft overlay. */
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
  useEffect(() => { owner.current++; setNotice(null); return () => { owner.current++; }; }, [document, active]);
  if (!active || !document || !project || !ref || ref.source.kind === 'placeholder' || !actions) return null;
  const headTileDocumentId = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null;

  const save = async () => {
    if (running.current) return;
    running.current = true; setBusy(true); setNotice(null);
    const ticket = owner.current;
    const current = () => owner.current === ticket && useEditorStore.getState().document === document
      && !useEditorStore.getState().hubOpen
      && useLibraryStore.getState().projects.find(item => item.id === project.id)?.documents.find(item => item.id === ref.id) === ref;
    try {
      const assessment = await assessProjectSnapshotCapacity(document, 'editable');
      if (!current()) { if (owner.current === ticket) setNotice(COPY.changed); return; }
      if (assessment.decision !== 'save-requested') { setNotice(COPY.editableRequired); return; }
      const saved = await actions.captureLibrarySnapshot('editable', {
        documentId: document.id, expectedDocument: document, expectedRevision: document.revision,
      });
      if (!current()) { if (owner.current === ticket) setNotice(COPY.changed); return; }
      if (headTileDocumentId === null) {
        const thumbnail = await captureFittingLibraryThumbnail(async () => {
          const preview = await actions.snapshotComposite({ maxEdge: 192, documentId: document.id,
            expectedDocument: document, expectedRevision: document.revision });
          return preview?.dataUrl ?? null;
        });
        if (!current()) { if (owner.current === ticket) setNotice(COPY.changed); return; }
        if (!thumbnail) { setNotice(COPY.failed); return; }
        const copy: LibraryDocumentRef = { id: crypto.randomUUID(), title: COPY.copyTitle(document.name),
          width: document.width, height: document.height, layerCount: document.layers.length, thumbnail,
          source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: 'editable' },
          addedAt: Date.now(), revisionAtAdd: document.revision, storageBytes: saved.estimatedBytes };
        await useLibraryStore.getState().addDocumentToProject(project.id, copy);
        if (owner.current !== ticket) return;
        const attached = useLibraryStore.getState().projects.find(item => item.id === project.id)?.documents.some(item => item.id === copy.id
          && item.source.kind === 'snapshot' && item.source.tileDocumentId === saved.tileDocumentId);
        if (attached) rememberProjectDocumentLink(document.id, { projectId: project.id, refId: copy.id });
        setNotice(attached ? COPY.copySaved : COPY.failed);
        return;
      }
      const result = await useLibraryStore.getState().pushDocumentVersionModeV1(project.id, ref.id, {
        ...saved, title: document.name, width: document.width, height: document.height,
        layerCount: document.layers.length, revision: document.revision,
      }, crypto.randomUUID(), { mode: 'archive-head', assertMaySave: current,
        expectedHeadTileDocumentId: headTileDocumentId, expectedHeadRevisionAtAdd: ref.revisionAtAdd ?? null,
        expectedVersionCount: ref.versions?.length ?? 0 });
      if (owner.current !== ticket) return;
      const attached = result.status === 'changed' && result.project.documents.some(item => item.id === ref.id
        && item.source.kind === 'snapshot' && item.source.tileDocumentId === saved.tileDocumentId);
      setNotice(attached ? COPY.saved : result.status === 'refused' ? result.reason === 'version-slots-full' ? COPY.full : COPY.changed : COPY.failed);
    } catch { if (owner.current === ticket) setNotice(COPY.failed); }
    finally { running.current = false; setBusy(false); }
  };
  return <section data-ask-project-save="true" className="grid shrink-0 gap-1 border-b border-border px-3 py-2 text-[11px] text-secondary">
    <p>{headTileDocumentId === null ? COPY.copyMeaning(project.name) : COPY.meaning(project.name)}</p>
    <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={busy} onClick={() => { void save(); }}>{busy ? COPY.saving : headTileDocumentId === null ? COPY.saveCopy : COPY.save}</button>
    {notice ? <p role="status">{notice}</p> : null}
  </section>;
}
