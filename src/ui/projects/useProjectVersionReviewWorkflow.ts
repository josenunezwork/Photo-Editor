import { useLayoutEffect, useRef, useState } from 'react';
import type { LibraryDocumentRef, LibraryDocumentVersion, LibraryFolderFileLink, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { projectVersionDescription } from './projectDetailCopy';
import { hasLinkedOriginal } from './projectPhotoCardMeta';
import { PROJECT_VERSION_REVIEW_COPY as COPY } from './projectVersionReviewCopy';
import type { VersionReviewTarget, VersionReviewView } from '@/ui/projects/version-review-lazy/versionReviewModel';

interface Reservation { current: () => boolean; finish: () => void; }
interface ResolvedVersion {
  project: LibraryProject;
  ref: LibraryDocumentRef;
  version: LibraryDocumentVersion;
  description: string;
}
interface Ports {
  reserve: () => Reservation | null;
  open: (resolved: ResolvedVersion) => void;
  restore: (resolved: ResolvedVersion, target: VersionReviewTarget) => void;
}
interface Visit {
  active: boolean;
  pending: boolean;
  released: boolean;
  reservation: Reservation;
  next: (() => Promise<void>) | null;
  view: VersionReviewView;
  opener: WeakRef<HTMLButtonElement>;
  open: Ports['open'];
  restore: Ports['restore'];
  dispose: () => void;
}

const MAX_REVIEWABLE_VERSIONS = 256;

function sourceIdentity(ref: LibraryDocumentRef): string {
  return JSON.stringify([ref.id, ref.title, ref.addedAt, ref.width, ref.height, ref.layerCount, ref.revisionAtAdd,
    ref.source.kind, ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
    ref.source.kind === 'snapshot' ? ref.source.fidelity : null, Boolean(ref.headPinned),
    (ref.versions ?? []).map(version => [version.id, version.tileDocumentId, version.savedAt, version.estimatedBytes,
      version.revisionAtSave, version.fidelity, version.title, version.width, version.height, version.layerCount, Boolean(version.pinned)])]);
}
function sameFolderLink(left: LibraryFolderFileLink | undefined, right: LibraryFolderFileLink | undefined): boolean {
  return left === right || (left !== undefined && right !== undefined && left.grantId === right.grantId && left.path === right.path);
}
function libraryShown(projectId: string, library: ReturnType<typeof useLibraryStore.getState>): boolean {
  return library.hubSection === 'projects' && library.hubProjectId === projectId
    && library.cullRequest === null && library.projectAutomationProjectId === null;
}
function editorShown(editor: ReturnType<typeof useEditorStore.getState>): boolean {
  return editor.hubOpen && !editor.automationDocumentIsolationActive && editor.automationIsolationQuarantine === null;
}
function shown(projectId: string): boolean {
  return document.visibilityState === 'visible' && editorShown(useEditorStore.getState())
    && libraryShown(projectId, useLibraryStore.getState());
}
function resolveSource(target: VersionReviewTarget, library = useLibraryStore.getState()) {
  const projects = library.projects.filter(project => project.id === target.projectId);
  if (projects.length !== 1 || projects[0].createdAt !== target.createdAt) return null;
  const refs = projects[0].documents.filter(ref => ref.id === target.refId);
  const original = target.versions.find(hasLinkedOriginal);
  if (refs.length !== 1 || sourceIdentity(refs[0]) !== target.identity
    || refs[0].originalHandle !== original?.originalHandle
    // The folder twin is compared only when no handle original exists, as the entry was built.
    || (!refs[0].originalHandle && !sameFolderLink(refs[0].originalFolder, original?.originalFolder))) return null;
  return { project: projects[0], ref: refs[0] };
}

/**
 * Owns a saved-source visit and the existing detail reservation. Retirement
 * removes observers immediately; a non-abortable read keeps its reservation
 * until settlement. New preparation replaces only the pending task, never the
 * admitted read. Preview pixels belong solely to useVersionReviewPreviews.
 */
export function useProjectVersionReviewWorkflow(projectId: string, bindings: Ports) {
  const mounted = useRef(false);
  const owner = useRef<Visit | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<VersionReviewView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const release = (visit: Visit) => {
    if (visit.released) return;
    visit.released = true;
    visit.reservation.finish();
  };
  const retire = (visit: Visit, message?: string) => {
    visit.active = false;
    visit.next = null;
    visit.dispose();
    if (!visit.pending) release(visit);
    if (owner.current === visit) {
      if (!visit.pending) owner.current = null;
      if (mounted.current) { setView(null); if (message) setNotice(message); }
    }
  };
  useLayoutEffect(() => {
    mounted.current = true;
    setView(null); setNotice(null);
    return () => {
      mounted.current = false;
      if (owner.current) retire(owner.current);
      owner.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The project visit owns cleanup; changing render-time ports must not retire an admitted read.
  }, [projectId]);

  const current = (visit: Visit) => {
    if (!mounted.current || owner.current !== visit || !visit.active) return false;
    if (!shown(projectId) || !visit.reservation.current()) { retire(visit); return false; }
    if (!resolveSource(visit.view.target)) { retire(visit, COPY.changed); return false; }
    return true;
  };
  const prepare = (visit: Visit, task: () => Promise<void>) => {
    if (!current(visit)) return;
    visit.next = task;
    if (visit.pending) return;
    visit.pending = true;
    void (async () => {
      try {
        while (current(visit) && visit.next) {
          const next = visit.next;
          visit.next = null;
          await next();
        }
      } catch {
        if (current(visit)) { visit.view = { ...visit.view, failed: true, Body: null }; setView(visit.view); }
      } finally {
        visit.pending = false;
        if (!visit.active) {
          release(visit);
          if (owner.current === visit) owner.current = null;
        }
      }
    })();
  };
  const handoff = (visit: Visit, id: string, kind: 'open' | 'restore') => {
    if (!current(visit) || visit.pending || visit.next) return;
    const choice = visit.view.target.versions.find(version => version.id === id);
    if (!choice || hasLinkedOriginal(choice)) return;
    const target = visit.view.target;
    const opener = visit.opener.deref();
    retire(visit);
    const source = resolveSource(target);
    const version = source?.ref.versions?.find(candidate => candidate.id === id);
    if (!source || !version || !shown(projectId)) { if (mounted.current) setNotice(COPY.changed); return; }
    const resolved = { ...source, version, description: choice.description };
    if (kind === 'restore') {
      rememberDialogOpener(opener ?? null);
      visit.restore(resolved, target);
    } else visit.open(resolved);
  };
  const begin = (refId: string, opener: HTMLButtonElement | null): boolean => {
    if (!mounted.current || owner.current || !shown(projectId) || !opener?.isConnected) return false;
    const projects = useLibraryStore.getState().projects.filter(project => project.id === projectId);
    const refs = projects.length === 1 ? projects[0].documents.filter(ref => ref.id === refId) : [];
    const ref = refs.length === 1 ? refs[0] : null;
    const versions = ref?.versions ?? [];
    if (!ref || ref.source.kind !== 'snapshot' || (versions.length === 0 && !hasLinkedOriginal(ref)) || versions.length > MAX_REVIEWABLE_VERSIONS
      || new Set(versions.map(version => version.id)).size !== versions.length) { setNotice(COPY.invalid); return false; }
    const reservation = bindings.reserve();
    if (!reservation) { setNotice(COPY.busy); return false; }
    let originalChoiceId = 'linked-original';
    while (versions.some(version => version.id === originalChoiceId)) originalChoiceId += '-original';
    const target: VersionReviewTarget = {
      projectId, createdAt: projects[0].createdAt, refId, identity: sourceIdentity(ref), addedAt: ref.addedAt,
      head: { tileDocumentId: ref.source.tileDocumentId, title: ref.title, width: ref.width, height: ref.height,
        revision: ref.revisionAtAdd, fidelity: ref.source.fidelity },
      versions: [...(hasLinkedOriginal(ref) ? [{ id: originalChoiceId, tileDocumentId: '', title: ref.title,
        ...(ref.originalHandle ? { originalHandle: ref.originalHandle }
          : ref.originalFolder ? { originalFolder: { grantId: ref.originalFolder.grantId, path: ref.originalFolder.path } } : {}),
        savedAt: ref.addedAt, description: COPY.original }] : []), ...[...versions].sort((a, b) => b.savedAt - a.savedAt || a.id.localeCompare(b.id)).map((version, index) => ({
        id: version.id, tileDocumentId: version.tileDocumentId, title: version.title ?? ref.title,
        width: version.width, height: version.height, revision: version.revisionAtSave, fidelity: version.fidelity,
        savedAt: version.savedAt, description: projectVersionDescription(version, index + 1, versions.length),
      }))],
    };
    const visit: Visit = { active: true, pending: true, released: false, reservation, next: null,
      open: bindings.open, restore: bindings.restore,
      opener: new WeakRef(opener), dispose: () => {},
      view: { target, Body: null, failed: false, current: () => current(visit), prepare: task => prepare(visit, task),
        openCopy: id => handoff(visit, id, 'open'), restore: id => handoff(visit, id, 'restore') } };
    owner.current = visit;
    const offLibrary = useLibraryStore.subscribe((next, previous) => {
      if (!libraryShown(projectId, next) || !libraryShown(projectId, previous) || !shown(projectId)) retire(visit);
      else if (!resolveSource(target, next) || !resolveSource(target, previous) || !resolveSource(target)) retire(visit, COPY.changed);
    });
    const offEditor = useEditorStore.subscribe((next, previous) => {
      if (!editorShown(next) || !editorShown(previous) || !shown(projectId)) retire(visit);
    });
    const depart = () => retire(visit);
    const visibility = () => { if (document.visibilityState !== 'visible') retire(visit); };
    window.addEventListener('pagehide', depart);
    document.addEventListener('visibilitychange', visibility);
    visit.dispose = () => {
      offLibrary(); offEditor();
      window.removeEventListener('pagehide', depart);
      document.removeEventListener('visibilitychange', visibility);
    };
    rememberDialogOpener(opener);
    setNotice(null); setView(visit.view);
    void import('@/ui/projects/version-review-lazy/ProjectVersionReviewDialog').then(module => {
      visit.pending = false;
      if (!current(visit)) { release(visit); return; }
      visit.view = { ...visit.view, Body: module.ProjectVersionReviewDialog };
      setView(visit.view);
    }).catch(() => {
      visit.pending = false;
      if (current(visit)) { visit.view = { ...visit.view, failed: true }; setView(visit.view); }
      else release(visit);
    }).finally(() => {
      if (!visit.active && owner.current === visit) owner.current = null;
    });
    return true;
  };
  return { view, notice, closeRef, begin, close: () => { if (owner.current) retire(owner.current); },
    isSourceCurrent: (target: VersionReviewTarget) => shown(target.projectId) && resolveSource(target) !== null };
}
