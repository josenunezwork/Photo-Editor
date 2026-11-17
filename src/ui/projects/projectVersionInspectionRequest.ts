import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';

export interface ProjectVersionInspectionRequest { readonly projectId: string; readonly refId: string; }
let pending: ProjectVersionInspectionRequest | null = null;
let dispose: (() => void) | null = null;
const listeners = new Set<() => void>();
export const getProjectVersionInspectionRequest = () => pending;
export function subscribeProjectVersionInspectionRequest(listener: () => void) {
  listeners.add(listener); return () => { listeners.delete(listener); };
}
function clear(request: ProjectVersionInspectionRequest) {
  if (pending !== request) return;
  pending = null; dispose?.(); dispose = null;
  for (const listener of listeners) listener();
}
export function consumeProjectVersionInspectionRequest(request: ProjectVersionInspectionRequest): boolean {
  if (pending !== request) return false;
  clear(request); return true;
}

/** One explicit cross-surface navigation; unrelated departure permanently discards the request. */
export function requestProjectVersionInspection(projectId: string, refId: string): boolean {
  if (pending) clear(pending);
  const initial = useEditorStore.getState();
  const library = useLibraryStore.getState();
  const project = library.projects.find(candidate => candidate.id === projectId);
  const ref = project?.documents.find(document => document.id === refId);
  if (initial.hubOpen || useCreativeStudioLayoutStore.getState().open || library.cullRequest
    || library.projectAutomationProjectId || !project || ref?.source.kind !== 'snapshot') return false;
  const source = initial.document ? new WeakRef(initial.document) : null;
  const history = new WeakRef(initial.history);
  const epoch = initial.documentReplacementEpoch;
  const createdAt = project.createdAt;
  const addedAt = ref.addedAt;
  const request = { projectId, refId };
  pending = request;
  let transitioning = true;
  const retire = () => clear(request);
  const offEditor = useEditorStore.subscribe((next, previous) => {
    if (!next.hubOpen || (previous.hubOpen && !next.hubOpen)
      || next.document !== (source?.deref() ?? null) || previous.document !== (source?.deref() ?? null)
      || next.history !== history.deref() || previous.history !== history.deref()
      || next.documentReplacementEpoch !== epoch || previous.documentReplacementEpoch !== epoch) retire();
  });
  const offLibrary = useLibraryStore.subscribe((next, previous) => {
    if (next.cullRequest || previous.cullRequest || next.projectAutomationProjectId || previous.projectAutomationProjectId
      || (next.hubSection !== previous.hubSection && next.hubSection !== 'projects')
      || (next.hubProjectId !== previous.hubProjectId && next.hubProjectId !== projectId)
      || (!transitioning && (next.hubSection !== 'projects' || next.hubProjectId !== projectId))
      || [next, previous].some(state => {
        const targetProject = state.projects.find(candidate => candidate.id === projectId);
        const target = targetProject?.documents.find(document => document.id === refId);
        return targetProject?.createdAt !== createdAt || target?.source.kind !== 'snapshot' || target.addedAt !== addedAt;
      })) retire();
  });
  const offStudio = useCreativeStudioLayoutStore.subscribe((next, previous) => { if (next.open || previous.open) retire(); });
  dispose = () => { offEditor(); offLibrary(); offStudio(); };
  try {
    initial.setHubOpen(true);
    if (pending !== request) return false;
    useLibraryStore.getState().setHubSection('projects');
    if (pending !== request) return false;
    useLibraryStore.getState().selectHubProject(projectId);
  } catch { retire(); return false; }
  finally { transitioning = false; }
  if (pending !== request || !useEditorStore.getState().hubOpen
    || useLibraryStore.getState().hubSection !== 'projects' || useLibraryStore.getState().hubProjectId !== projectId) {
    retire(); return false;
  }
  for (const listener of listeners) listener();
  return true;
}
