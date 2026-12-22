import { useLayoutEffect, useRef, useState } from 'react';
import type { LibraryDocumentRef, LibraryDocumentVersion, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';

/**
 * Owns Library Open presentation independently of admitted native opening.
 * A navigation departure permanently retires the automatic Hub exit and late
 * feedback. The request retains metadata and a weak linked-file witness only;
 * ProjectDetail owns the permission, hydration and bookkeeping paths.
 */
interface ProjectDocumentOpenTarget {
  readonly projectId: string;
  readonly projectName: string;
  readonly refId: string;
  readonly title: string;
  readonly refIdentity: string;
  readonly handleWitness?: WeakRef<FileSystemFileHandle>;
  readonly versionId?: string;
  readonly versionIdentity?: string;
  readonly versionDescription?: string;
  /** Open Saved Version: a retry must open the saved copy again, not show the photo's open tab. */
  readonly savedCopy?: boolean;
}

export interface ProjectDocumentOpenAttempt {
  readonly target: ProjectDocumentOpenTarget;
  pending: boolean;
  autoExit: boolean;
  presentation: boolean;
  unsubscribe: () => void;
}

export interface ProjectDocumentOpenStatusValue {
  readonly target: ProjectDocumentOpenTarget;
  readonly phase: 'pending' | 'refused' | 'not-opened' | 'unavailable';
  readonly reason?: string;
}

function refIdentity(ref: LibraryDocumentRef): string {
  return JSON.stringify([
    ref.id, ref.title, ref.addedAt, ref.width, ref.height, ref.layerCount,
    ref.revisionAtAdd, ref.source.kind,
    ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
    ref.source.kind === 'snapshot' ? ref.source.fidelity : null,
  ]);
}

function versionIdentity(version: LibraryDocumentVersion): string {
  return JSON.stringify([
    version.id, version.tileDocumentId, version.savedAt, version.revisionAtSave,
    version.estimatedBytes, version.fidelity, version.title, version.width,
    version.height, version.layerCount,
  ]);
}

function isProjectView(library: Pick<ReturnType<typeof useLibraryStore.getState>, 'hubSection' | 'hubProjectId' | 'cullRequest' | 'projectAutomationProjectId'>, projectId: string): boolean {
  return library.hubSection === 'projects'
    && library.hubProjectId === projectId
    && library.cullRequest === null
    && library.projectAutomationProjectId === null;
}

function isShown(projectId: string): boolean {
  return useEditorStore.getState().hubOpen && isProjectView(useLibraryStore.getState(), projectId);
}

export function useProjectDocumentOpenWorkflow(projectId: string) {
  const mountedRef = useRef(false);
  const attemptRef = useRef<ProjectDocumentOpenAttempt | null>(null);
  const [status, setStatus] = useState<ProjectDocumentOpenStatusValue | null>(null);

  useLayoutEffect(() => {
    mountedRef.current = true;
    setStatus(null);
    return () => {
      mountedRef.current = false;
      const attempt = attemptRef.current;
      if (attempt) {
        attempt.autoExit = false;
        attempt.presentation = false;
        attempt.unsubscribe();
      }
    };
  }, [projectId]);

  const begin = (project: LibraryProject, ref: LibraryDocumentRef, version?: LibraryDocumentVersion, versionDescription?: string,
    savedCopy = false) => {
    if (!mountedRef.current || attemptRef.current?.pending) return null;
    attemptRef.current?.unsubscribe();
    const target: ProjectDocumentOpenTarget = {
      projectId: project.id,
      projectName: project.name,
      refId: ref.id,
      title: ref.title,
      refIdentity: refIdentity(ref),
      ...(ref.source.kind === 'handle' ? { handleWitness: new WeakRef(ref.source.handle) } : {}),
      ...(version ? { versionId: version.id, versionIdentity: versionIdentity(version), versionDescription } : {}),
      ...(savedCopy ? { savedCopy } : {}),
    };
    const shown = isShown(project.id);
    const attempt: ProjectDocumentOpenAttempt = {
      target, pending: true, autoExit: shown, presentation: shown, unsubscribe: () => {},
    };
    attemptRef.current = attempt;
    const retire = () => {
      attempt.autoExit = false;
      attempt.presentation = false;
      attempt.unsubscribe();
      if (mountedRef.current && attemptRef.current === attempt) setStatus(null);
    };
    const unsubscribeLibrary = useLibraryStore.subscribe((current, previous) => {
      if (!isProjectView(current, target.projectId) || !isProjectView(previous, target.projectId) || !isShown(target.projectId)) {
        retire();
      } else if (current.hubSearchHitRefId !== null && current.hubSearchHitRefId !== previous.hubSearchHitRefId) {
        attempt.autoExit = false;
      }
    });
    const unsubscribeEditor = useEditorStore.subscribe((current, previous) => {
      if (!current.hubOpen || !previous.hubOpen || !isShown(target.projectId)) retire();
    });
    attempt.unsubscribe = () => {
      unsubscribeLibrary();
      unsubscribeEditor();
    };
    setStatus(shown ? { target, phase: 'pending' } : null);
    return attempt;
  };

  const report = (attempt: ProjectDocumentOpenAttempt, phase: 'refused' | 'not-opened', reason?: string) => {
    if (mountedRef.current && attemptRef.current === attempt && attempt.presentation && isShown(attempt.target.projectId)) {
      setStatus({ target: attempt.target, phase, reason });
      return true;
    }
    return false;
  };

  const opened = (attempt: ProjectDocumentOpenAttempt) => {
    const exit = mountedRef.current && attemptRef.current === attempt && attempt.pending
      && attempt.autoExit && isShown(attempt.target.projectId);
    attempt.autoExit = false;
    attempt.presentation = false;
    attempt.unsubscribe();
    if (mountedRef.current && attemptRef.current === attempt) setStatus(null);
    if (exit) {
      try {
        useEditorStore.getState().setHubOpen(false);
      } catch {
        // The tab is published; a Hub subscriber cannot turn it into a failed Open.
      }
    }
  };

  const finish = (attempt: ProjectDocumentOpenAttempt): boolean => {
    attempt.pending = false;
    return mountedRef.current && attemptRef.current === attempt;
  };

  const dismiss = () => {
    const attempt = attemptRef.current;
    if (attempt?.pending) return;
    attempt?.unsubscribe();
    attemptRef.current = null;
    setStatus(null);
  };

  const resolveRetry = () => {
    const attempt = attemptRef.current;
    if (!attempt || attempt.pending || !mountedRef.current || !attempt.presentation || !isShown(attempt.target.projectId)) return null;
    const target = attempt.target;
    const project = useLibraryStore.getState().projects.find((entry) => entry.id === target.projectId);
    const ref = project?.documents.find((entry) => entry.id === target.refId);
    if (!project || !ref || ref.source.kind === 'placeholder') {
      setStatus({ target, phase: 'unavailable', reason: PROJECT_DETAIL_COPY.openTargetUnavailable });
      return null;
    }
    const version = target.versionId ? ref.versions?.find((entry) => entry.id === target.versionId) : undefined;
    const available = refIdentity(ref) === target.refIdentity
      && (!target.handleWitness || (ref.source.kind === 'handle' && target.handleWitness.deref() === ref.source.handle))
      && (!target.versionId || (version && target.versionDescription && versionIdentity(version) === target.versionIdentity));
    if (!available) {
      setStatus({ target, phase: 'unavailable', reason: PROJECT_DETAIL_COPY.openTargetUnavailable });
      return null;
    }
    return { project, ref, version, versionDescription: target.versionDescription, savedCopy: target.savedCopy === true };
  };

  return { begin, report, opened, finish, dismiss, resolveRetry, status: status?.target.projectId === projectId ? status : null };
}
