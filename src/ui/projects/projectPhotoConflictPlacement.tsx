import { createContext, lazy, Suspense, useSyncExternalStore } from 'react';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { EDITOR_NOTICE_CLASS, EDITOR_NOTICE_MESSAGE_CLASS } from '@/ui/layout/EditorNoticeSeat';
import { LazySurfaceBoundary } from '@/ui/layout/LazySurfaceBoundary';
import type { ProjectPhotoConflictNoticeProps } from './ProjectPhotoConflictNotice';
import { getProjectDocumentLink, projectPhotoConflictOrigin, projectPhotoIsStale, useProjectDocumentLinkStore } from './projectDocumentLinkState';
import { projectPhotoConflictMessage, PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { getProjectVersionWorkLease, subscribeProjectVersionWorkLease } from './projectVersionWorkLease';
import { SECONDARY } from './projectButtonStyles';

export const RELOAD_BUTTON_ID = 'project-photo-conflict-reload';
export const ProjectPhotoConflictCanvasContext = createContext(false);
let canvasConflictTarget: HTMLElement | null = null;
const targetListeners = new Set<() => void>();

export function setCanvasConflictTarget(target: HTMLElement | null): void {
  canvasConflictTarget = target;
  for (const listener of targetListeners) listener();
}

function subscribeCanvasConflictTarget(listener: () => void): () => void {
  targetListeners.add(listener);
  return () => { targetListeners.delete(listener); };
}

const readCanvasConflictTarget = () => canvasConflictTarget;

export function useCanvasConflictTarget(): HTMLElement | null {
  return useSyncExternalStore(subscribeCanvasConflictTarget, readCanvasConflictTarget);
}

const EditorConflictRecovery = lazy(async () => ({
  default: (await import('./ProjectPhotoConflictNotice')).EditorConflictRecovery,
}));
const ConflictRecovery = lazy(async () => ({
  default: (await import('./ProjectPhotoConflictNotice')).ProjectPhotoConflictNotice,
}));

function ConflictNoticeFallback({ project, photo, document, editor }: Pick<ProjectPhotoConflictNoticeProps, 'project' | 'photo' | 'document' | 'editor'>) {
  return <div role="alert" data-project-photo-conflict="true"
    className={editor ? EDITOR_NOTICE_CLASS + ' focus-ring border-danger bg-danger-surface' : 'text-[12px]'}
    ref={editor ? setCanvasConflictTarget : undefined} tabIndex={editor ? -1 : undefined}>
    <p className={editor ? EDITOR_NOTICE_MESSAGE_CLASS : undefined}>{projectPhotoConflictMessage(projectPhotoConflictOrigin(project, photo, document))} {COPY.conflictRecoveryUnavailable}</p>
  </div>;
}

export function ProjectPhotoConflictNotice(props: ProjectPhotoConflictNoticeProps) {
  if (!props.document || !props.tabId || !projectPhotoHead(props.photo)) return null;
  const fallback = <ConflictNoticeFallback {...props} />;
  return <LazySurfaceBoundary name={COPY.reviewSaveConflict} loadFailure={fallback}>
    <Suspense fallback={fallback}><ConflictRecovery {...props} /></Suspense>
  </LazySurfaceBoundary>;
}

export function ProjectPhotoConflictLink({ className = SECONDARY }: { className?: string }) {
  const busy = useSyncExternalStore(subscribeProjectVersionWorkLease, getProjectVersionWorkLease) !== null;
  return <button type="button" className={className} disabled={busy}
    onClick={() => canvasConflictTarget?.focus()}>{COPY.reviewSaveConflict}</button>;
}

/** Only a stale linked photo needs the save and reload workflow. */
export function ProjectEditorPhotoConflictNotice({ actions }: { actions: CanvasActions | null }) {
  const document = useEditorStore(state => state.document);
  const tabId = useDocumentTabsStore(state => state.activeTabId);
  const link = useProjectDocumentLinkStore(() => document && getProjectDocumentLink(document.id));
  const isFollowing = useProjectDocumentLinkStore(state => document !== null && state.followingId === document.id);
  const project = useLibraryStore(state => state.projects.find(item => item.id === link?.projectId && item.deletedAt === undefined));
  const photo = project?.documents.find(item => item.id === link?.refId);
  if (isFollowing || !actions || !document || !tabId || !project || !photo || !projectPhotoIsStale(document, project, photo)) return null;
  const fallback = <ConflictNoticeFallback document={document} editor photo={photo} project={project} />;
  return <LazySurfaceBoundary key={tabId + ':' + document.id} name={COPY.reviewSaveConflict} loadFailure={fallback}>
    <Suspense fallback={fallback}>
      <EditorConflictRecovery actions={actions} document={document} photo={photo} project={project} tabId={tabId} />
    </Suspense>
  </LazySurfaceBoundary>;
}
