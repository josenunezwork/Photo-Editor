import { useLayoutEffect, useRef, useState } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { runProjectExport, type ProjectExportDeps } from '@/lib/library/batchExport';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { captureProjectDocumentTargets, projectDocumentFailureMessage, runProjectDocumentBatch, type ProjectDocumentBatchOperation,
  type ProjectDocumentBatchResult, type ProjectDocumentOutcome, type ProjectDocumentTarget } from './projectDocumentBatch';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';

interface BatchOwner { projectId: string; active: boolean; }
interface SelectionWorkPorts { claim: () => boolean; release: () => void; }

function isProjectDetail(projectId: string): boolean {
  const library = useLibraryStore.getState();
  return useEditorStore.getState().hubOpen && library.hubSection === 'projects'
    && library.hubProjectId === projectId && library.cullRequest === null && library.projectAutomationProjectId === null;
}

export function useProjectDocumentSelection(projectId: string, documents: readonly LibraryDocumentRef[], work: SelectionWorkPorts) {
  const mounted = useRef(false);
  const owner = useRef<BatchOwner | null>(null);
  const ports = useRef(work);
  ports.current = work;
  const [selection, setSelection] = useState({ projectId, enabled: false, ids: new Set<string>() });
  const [result, setResult] = useState<ProjectDocumentBatchResult | null>(null);
  const [progress, setProgress] = useState<{ projectId: string; done: number; total: number } | null>(null);
  const [removal, setRemoval] = useState<{ projectId: string; targets: ProjectDocumentTarget[] } | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    setSelection({ projectId, enabled: false, ids: new Set() });
    setResult(null); setProgress(null); setRemoval(null);
    const unsubscribe = useLibraryStore.subscribe((next, previous) => {
      if (next.hubSection === 'projects' && next.hubProjectId === projectId
        && next.cullRequest === null && next.projectAutomationProjectId === null
        && previous.hubSection === 'projects' && previous.hubProjectId === projectId
        && previous.cullRequest === null && previous.projectAutomationProjectId === null) return;
      if (owner.current?.projectId === projectId) owner.current.active = false;
      setResult(null); setProgress(null); setRemoval(null);
    });
    return () => {
      mounted.current = false;
      if (owner.current?.projectId === projectId) owner.current.active = false;
      unsubscribe();
    };
  }, [projectId]);

  useLayoutEffect(() => {
    const available = new Set(documents.map(ref => ref.id));
    setSelection(current => {
      if (current.projectId !== projectId || [...current.ids].every(id => available.has(id))) return current;
      return { ...current, ids: new Set([...current.ids].filter(id => available.has(id))) };
    });
  }, [projectId, documents]);

  const ids = selection.projectId === projectId ? selection.ids : new Set<string>();
  const current = (attempt: BatchOwner) => {
    if (!mounted.current || owner.current !== attempt || !attempt.active) return false;
    if (isProjectDetail(attempt.projectId)) return true;
    attempt.active = false;
    return false;
  };
  const reserveWork = () => {
    if (!mounted.current || owner.current || !isProjectDetail(projectId) || !ports.current.claim()) return null;
    const attempt: BatchOwner = { projectId, active: true };
    owner.current = attempt;
    return {
      current: () => current(attempt),
      finish: () => {
        if (owner.current !== attempt) return;
        owner.current = null;
        if (mounted.current) setProgress(null);
        ports.current.release();
      },
    };
  };
  const execute = async (operation: ProjectDocumentBatchOperation, targets: readonly ProjectDocumentTarget[], exportRefs?: readonly LibraryDocumentRef[], exportDeps?: ProjectExportDeps): Promise<boolean> => {
    if (targets.length === 0) return false;
    const request = reserveWork();
    if (!request) return false;
    setResult(null); setProgress({ projectId, done: 0, total: targets.length });
    try {
      let completed: ProjectDocumentBatchResult;
      if (operation.kind === 'export') {
        if (!exportRefs || !exportDeps) return false;
        const requested = new Set<string>();
        let resolvingId: string | null = null;
        const summary = await runProjectExport(exportRefs, {
          resolveFile: ref => { resolvingId = ref.id; return exportDeps.resolveFile(ref); },
          download: (file, name) => { exportDeps.download(file, name); if (resolvingId !== null) requested.add(resolvingId); },
        });
        const failures = new Map(summary.failed.map(failure => [failure.id, projectDocumentFailureMessage(failure.reason)]));
        completed = { projectId, operation, outcomes: targets.map<ProjectDocumentOutcome>(target => ({ target,
          status: requested.has(target.id) ? 'download-requested' : 'unconfirmed',
          ...(requested.has(target.id) ? {} : { reason: failures.get(target.id) ?? COPY.missingResult }) })) };
      } else {
        completed = await runProjectDocumentBatch(projectId, targets, operation, {
          current: request.current,
          project: () => useLibraryStore.getState().projects.find(project => project.id === projectId),
          mutate: id => {
            const store = useLibraryStore.getState();
            return operation.kind === 'rating' ? store.setDocumentRating(projectId, id, operation.value)
              : operation.kind === 'flag' ? store.setDocumentFlag(projectId, id, operation.value) : store.removeDocumentFromProject(projectId, id);
          },
          progress: done => { if (request.current()) setProgress({ projectId, done, total: targets.length }); },
        });
      }
      if (request.current()) {
        const dropped = new Set(completed.outcomes.filter(outcome => outcome.status === 'absent'
          || (operation.kind === 'remove' && outcome.status === 'changed')).map(outcome => outcome.target.id));
        setSelection(selected => selected.projectId === projectId ? { ...selected, ids: new Set([...selected.ids].filter(id => !dropped.has(id))) } : selected);
        setRemoval(null);
        setResult(completed);
        return true;
      }
    } catch (error) {
      if (request.current()) {
        setRemoval(null);
        setResult({ projectId, operation, outcomes: targets.map<ProjectDocumentOutcome>(target => ({ target, status: 'unconfirmed',
          reason: projectDocumentFailureMessage(error) })) });
        return true;
      }
    } finally {
      request.finish();
    }
    return false;
  };
  const capture = (ordered: readonly LibraryDocumentRef[]) => ordered.filter(ref => ids.has(ref.id));
  const run = (operation: ProjectDocumentBatchOperation, refs: readonly LibraryDocumentRef[], exportDeps?: ProjectExportDeps) => {
    const targets = captureProjectDocumentTargets(refs);
    if (targets.length === 0) return;
    if (operation.kind === 'remove') {
      if (!owner.current && isProjectDetail(projectId)) setRemoval({ projectId, targets });
    } else if (operation.kind === 'export') void execute(operation, targets, refs, exportDeps);
    else void execute(operation, targets);
  };
  const retry = (exportDeps: ProjectExportDeps) => {
    if (!result || result.projectId !== projectId || owner.current) return;
    const failed = new Set(result.outcomes.filter(outcome => outcome.status === 'unconfirmed').map(outcome => outcome.target.id));
    const available = useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents ?? [];
    const byId = new Map(available.map(ref => [ref.id, ref]));
    const refs = result.outcomes.filter(outcome => failed.has(outcome.target.id)).flatMap(outcome => {
      const ref = byId.get(outcome.target.id); return ref ? [ref] : [];
    });
    run(result.operation, refs, exportDeps);
  };
  return {
    ids, enabled: selection.projectId === projectId && selection.enabled,
    toggleMode: () => setSelection(value => ({ ...value, enabled: !value.enabled })),
    toggle: (id: string) => setSelection(value => {
      const next = new Set(value.ids); if (next.has(id)) next.delete(id); else next.add(id);
      return { ...value, ids: next };
    }),
    selectShown: (shown: readonly LibraryDocumentRef[]) => setSelection(value => ({ ...value, ids: new Set([...value.ids, ...shown.map(ref => ref.id)]) })),
    clear: () => setSelection(value => ({ ...value, ids: new Set() })),
    capture, run, retry,
    reserveWork,
    isCurrentView: () => mounted.current && isProjectDetail(projectId)
      && useLibraryStore.getState().projects.some(project => project.id === projectId),
    confirmRemoval: () => removal?.projectId === projectId ? execute({ kind: 'remove' }, removal.targets) : Promise.resolve(false),
    closeRemoval: () => { if (!owner.current) setRemoval(null); },
    dismiss: () => { if (!owner.current) setResult(null); },
    removal: removal?.projectId === projectId ? removal : null,
    result: result?.projectId === projectId ? result : null,
    progress: progress?.projectId === projectId ? progress : null,
  };
}
