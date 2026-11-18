import { createContext, lazy, Suspense, useSyncExternalStore } from 'react';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { getProjectDocumentLink, projectPhotoIsStale, useProjectDocumentLinkStore } from './projectDocumentLinkState';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';
import { getProjectVersionWorkLease, subscribeProjectVersionWorkLease } from './projectVersionWorkLease';

export const RELOAD_BUTTON_ID = 'project-photo-conflict-reload';
export const ProjectPhotoConflictCanvasContext = createContext(false);
let canvasReloadButton: HTMLButtonElement | null = null;
const targetListeners = new Set<() => void>();

export function setCanvasConflictReloadButton(button: HTMLButtonElement | null): void {
  canvasReloadButton = button;
  for (const listener of targetListeners) listener();
}

function subscribeCanvasConflictTarget(listener: () => void): () => void {
  targetListeners.add(listener);
  return () => { targetListeners.delete(listener); };
}

const readCanvasConflictTarget = () => canvasReloadButton;

export function useCanvasConflictTarget(): HTMLButtonElement | null {
  return useSyncExternalStore(subscribeCanvasConflictTarget, readCanvasConflictTarget);
}

const EditorConflictRecovery = lazy(async () => ({
  default: (await import('./ProjectPhotoConflictNotice')).EditorConflictRecovery,
}));
const BUTTON = 'focus-ring min-h-8 rounded border border-border bg-input px-2 py-1 text-[11px] text-primary hover:bg-hover disabled:opacity-50';

export function ProjectPhotoConflictLink({ className = BUTTON }: { className?: string }) {
  const busy = useSyncExternalStore(subscribeProjectVersionWorkLease, getProjectVersionWorkLease) !== null;
  return <button type="button" className={className} disabled={busy}
    onClick={() => canvasReloadButton?.focus()}>{COPY.reviewSaveConflict}</button>;
}

/** Only a stale linked photo needs the save and reload workflow. */
export function ProjectEditorPhotoConflictNotice({ actions }: { actions: CanvasActions | null }) {
  const document = useEditorStore(state => state.document);
  const tabId = useDocumentTabsStore(state => state.activeTabId);
  const link = useProjectDocumentLinkStore(() => document && getProjectDocumentLink(document.id));
  const project = useLibraryStore(state => state.projects.find(item => item.id === link?.projectId && item.deletedAt === undefined));
  const photo = project?.documents.find(item => item.id === link?.refId);
  if (!actions || !document || !tabId || !project || !photo || !projectPhotoIsStale(document, project, photo)) return null;
  return <Suspense fallback={null}>
    <EditorConflictRecovery key={tabId + ':' + document.id} actions={actions} document={document} photo={photo} project={project} tabId={tabId} />
  </Suspense>;
}
