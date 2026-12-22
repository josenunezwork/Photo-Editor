import type { ComponentType } from 'react';
import type { SnapshotFidelity } from '@/lib/library/types';
import type { OpenLibrarySnapshotResult } from '@/ui/canvas/CanvasActionsContext';
import type { DocumentTabsState } from '@/state/documentTabsStore';
import type { useEditorStore } from '@/state/editorStore';
import type { OpenProjectPhotoTab } from '@/ui/projects/openProjectPhotoTab';

export interface SnapshotOpenTarget {
  id: string;
  title: string;
  identity: string;
  kind: 'snapshot' | 'handle' | 'placeholder' | 'missing';
  tileDocumentId: string | null;
  revisionAtAdd?: number;
  fidelity?: SnapshotFidelity;
}
export interface SnapshotOpenRow {
  target: SnapshotOpenTarget;
  status: 'not-started' | 'opening' | 'opened' | 'refused' | 'unconfirmed';
  reason?: string;
  tabId?: string;
  documentId?: string;
  fidelity?: SnapshotFidelity;
}
export interface SnapshotOpenView {
  projectName: string;
  hidden: number;
  count: number;
  phase: 'loading' | 'review' | 'running' | 'settled';
  rows: readonly SnapshotOpenRow[];
  message: string;
  stopped: boolean;
  Body: ComponentType<SnapshotOpenBodyProps> | null;
}
export interface SnapshotOpenBodyProps {
  view: SnapshotOpenView;
  start: () => void;
  stop: () => void;
  continueEditing: () => void;
}
export type SnapshotEditorState = ReturnType<typeof useEditorStore.getState>;
export interface SnapshotPublicationObserver {
  editor: (next: SnapshotEditorState, previous: SnapshotEditorState) => void;
  tabs: (next: DocumentTabsState, previous: DocumentTabsState) => void;
}
export interface SnapshotOpenRunPorts {
  current: () => boolean;
  sourcesCurrent: () => boolean;
  stopped: () => boolean;
  observe: (observer: SnapshotPublicationObserver | null) => void;
  publish: (rows: readonly SnapshotOpenRow[]) => void;
  /** The tab already holding this photo, which is shown instead of opening the photo again. */
  openTab: (target: SnapshotOpenTarget) => OpenProjectPhotoTab | null;
  open: (target: SnapshotOpenTarget) => Promise<OpenLibrarySnapshotResult>;
  linked: (target: SnapshotOpenTarget, documentId: string) => Promise<void>;
}
