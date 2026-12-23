import { useCallback, useMemo } from 'react';
import { create } from 'zustand';

import type { LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { DocumentIdentityWeakMap } from '@/model/selectionMask8';
import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { detachedProjectPhotos, getProjectDocumentLink, linkedProjectPhoto, projectDocumentMatchesOpenHead, projectDocumentsAtOpen, useProjectDocumentLinkStore } from './projectDocumentLinkState';

/**
 * Tracks exact immutable {@link Document} savepoints committed to a local
 * Library project collection via `saveProjectEdit`, separately from `.gimpshop`
 * file saves (`savedProjectName` / `savedDocumentByTabId`).
 *
 * Keying by `Document` identity preserves exactness across Undo and divergent
 * edit branches that reuse a revision number. Every read re-verifies that the
 * target project and snapshot `tileDocumentId` still hold the head in
 * `useLibraryStore`, failing closed if the photo was restored, replaced, or
 * removed after the save. Only a whole editable save counts: a flattened save
 * drops layers, and one that could not read a mask drops the mask, so closing a
 * tab on either must still ask.
 *
 * Boot-resident: close confirmation and the tab strips import this, so it must
 * not reach `projectDocumentLinkage` (Rollup co-locates that with the lazy
 * AutomationRoot chunk). The linked-photo status lives in
 * `projectCollectionSaveStatus.ts`.
 */
export interface ProjectCollectionSaveReceipt {
  readonly projectId: string;
  readonly projectName: string;
  readonly refId: string;
  readonly tileDocumentId: string;
  readonly fidelity: SnapshotFidelity;
  readonly savedAt: number;
  /** Set here, never by callers: this version lacks a mask, whatever a later capture of the same document could read. */
  readonly leftMaskOut?: true;
  /** Set here, never by callers: every layer is saved but not the picture, so saving again is not "already saved". */
  readonly leftPictureOut?: true;
}

const receipts = new DocumentIdentityWeakMap<Readonly<ProjectCollectionSaveReceipt>>();
export type LinkedProjectSaveAttempt = { state: 'saving' } | { state: 'failed'; reason: string };
/** Documents whose latest library copy left out a mask that could not be read. */
const savedWithoutMask = new DocumentIdentityWeakMap<true>();
/** Documents whose latest library copy has its layers but no picture. */
const savedWithoutPicture = new DocumentIdentityWeakMap<true>();
const attempts = new DocumentIdentityWeakMap<LinkedProjectSaveAttempt>();
const EMPTY_TAB_IDS: ReadonlySet<string> = new Set();

export const useProjectCollectionSaveStore = create<{ readonly epoch: number }>(() => ({
  epoch: 0,
}));

export function readLinkedProjectSaveAttempt(document: Document): LinkedProjectSaveAttempt | undefined {
  return attempts.get(document);
}

export function recordLinkedProjectSaveAttempt(document: Document, attempt: LinkedProjectSaveAttempt | null): void {
  if (attempt) attempts.set(document, attempt);
  else attempts.delete(document);
  useProjectCollectionSaveStore.setState(state => ({ epoch: state.epoch + 1 }));
}

export function recordProjectCollectionSave(
  document: Document,
  receipt: ProjectCollectionSaveReceipt,
): void {
  // Kept with the version: a later whole capture clears the document's flag before its own row is written, and may fail.
  receipts.set(document, Object.freeze({ ...receipt, ...(savedWithoutMask.has(document) ? { leftMaskOut: true as const } : {}),
    ...(savedWithoutPicture.has(document) ? { leftPictureOut: true as const } : {}) }));
  useProjectCollectionSaveStore.setState((state) => ({ epoch: state.epoch + 1 }));
}

/** Called by each library capture, before its receipt is recorded. */
export function noteSaveLeftMaskOut(document: Document, leftOut: boolean): void {
  if (leftOut) savedWithoutMask.set(document, true);
  else savedWithoutMask.delete(document);
}

/** Called by each library capture, before its receipt is recorded. */
export function noteSaveLeftPictureOut(document: Document, leftOut: boolean): void {
  if (leftOut) savedWithoutPicture.set(document, true);
  else savedWithoutPicture.delete(document);
}

/** The raw receipt for one photo, at any fidelity; callers compare it with the head they hold. */
export function readProjectCollectionSaveReceipt(
  document: Document,
  projectId: string,
  refId: string,
): Readonly<ProjectCollectionSaveReceipt> | null {
  const receipt = receipts.get(document);
  return receipt && receipt.projectId === projectId && receipt.refId === refId ? receipt : null;
}

export function readProjectCollectionSave(
  document: Document | null | undefined,
  projects: readonly LibraryProject[],
): Readonly<ProjectCollectionSaveReceipt> | null {
  if (!document) return null;
  const receipt = receipts.get(document);
  if (!receipt || receipt.fidelity !== 'editable' || receipt.leftMaskOut || savedWithoutMask.has(document)) return null;
  const project = projects.find((entry) => entry.id === receipt.projectId);
  const ref = project?.documents.find((entry) => entry.id === receipt.refId);
  if (
    !project || project.deletedAt !== undefined
    || !ref
    || ref.source.kind !== 'snapshot'
    || ref.source.tileDocumentId !== receipt.tileDocumentId
  ) {
    return null;
  }
  return receipt.projectName === project.name
    ? receipt
    : Object.freeze({ ...receipt, projectName: project.name });
}

/**
 * A file copy can clear native file dirtiness while the project edits remain.
 */
export function documentTabHasUnsavedWork(
  tab: { readonly dirty: boolean; readonly session?: { readonly document: Document | null } | null },
  projects: readonly LibraryProject[],
): boolean {
  const document = tab.session?.document;
  const link = document && (getProjectDocumentLink(document.id) ?? detachedProjectPhotos.get(document.id));
  const opened = document && projectDocumentsAtOpen.get(document);
  const returnedToOlderHead = !!(link?.head && opened?.head) && (link.head.tileDocumentId !== opened.head.tileDocumentId
    || link.head.revisionAtAdd !== opened.head.revisionAtAdd);
  const editedProjectPhoto = link && (!opened || returnedToOlderHead);
  return Boolean(tab.dirty || editedProjectPhoto) && readProjectCollectionSave(document, projects) === null;
}

export function collectSavedProjectTabIds(
  tabsState: Pick<DocumentTabsState, 'tabs' | 'activeTabId'>,
  liveDocument: Document | null,
  projects: readonly LibraryProject[],
): ReadonlySet<string> {
  let matched: Set<string> | null = null;
  for (const tab of tabsState.tabs) {
    if (tab.kind !== 'document') continue;
    const doc = tab.id === tabsState.activeTabId ? liveDocument : tab.session?.document ?? null;
    if (projectCollectionSavepointMatches(doc, projects)) {
      matched ??= new Set<string>();
      matched.add(tab.id);
    }
  }
  return matched ?? EMPTY_TAB_IDS;
}

/** An opening and a later editable save each identify the exact project head they loaded or wrote. */
export function projectCollectionSavepointMatches(document: Document | null, projects: readonly LibraryProject[]): boolean {
  if (!document) return false;
  const link = getProjectDocumentLink(document.id);
  const saved = readProjectCollectionSave(document, projects);
  if (saved && (!link || saved.projectId === link.projectId && saved.refId === link.refId)) return true;
  if (!link || !projectDocumentsAtOpen.has(document)) return false;
  const project = projects.find(item => item.id === link.projectId);
  const ref = linkedProjectPhoto(project, link);
  return !!project && !!ref && projectDocumentMatchesOpenHead(document, project, ref);
}

/**
 * What the tab dot, the finder, the hub's Continue cards and the window title call unsaved. A file copy clears
 * `dirty` while the project photo still lacks the edits, and closing then still asks, so the mark stays until the
 * project has them. Limited to tabs with a file copy: selecting a layer publishes a new clean Document, and
 * documentTabHasUnsavedWork alone would mark a project photo unsaved on a click in Layers.
 */
export function documentShowsUnsaved(
  dirty: boolean,
  document: Document | null,
  savedToFile: boolean,
  projects: readonly LibraryProject[],
): boolean {
  if (projectCollectionSavepointMatches(document, projects)) return false;
  return dirty || (savedToFile && documentTabHasUnsavedWork({ dirty, session: { document } }, projects));
}

/** Clean tabs whose edits reached a file copy but not their project. */
export function collectProjectOwedTabIds(
  tabsState: Pick<DocumentTabsState, 'tabs' | 'activeTabId' | 'savedDocumentByTabId'>,
  liveDocument: Document | null,
  projects: readonly LibraryProject[],
): ReadonlySet<string> {
  if (tabsState.savedDocumentByTabId.size === 0) return EMPTY_TAB_IDS;
  const owed = tabsState.tabs.filter(tab => tab.kind === 'document' && tabsState.savedDocumentByTabId.has(tab.id)
    && documentShowsUnsaved(false, tab.id === tabsState.activeTabId ? liveDocument : tab.session?.document ?? null, true, projects));
  return owed.length === 0 ? EMPTY_TAB_IDS : new Set(owed.map(tab => tab.id));
}

/** The one unsaved answer for every list of open documents. */
export function useDocumentTabUnsaved(): (tab: { readonly id: string; readonly dirty: boolean }) => boolean {
  const saved = useSavedProjectTabIds();
  const linkEpoch = useProjectDocumentLinkStore(state => state.epoch);
  const saveEpoch = useProjectCollectionSaveStore(state => state.epoch);
  const linked = linkEpoch > 0;
  const tabs = useDocumentTabsStore(state => linked ? state.tabs : null);
  const activeTabId = useDocumentTabsStore(state => linked ? state.activeTabId : null);
  const savedDocumentByTabId = useDocumentTabsStore(state => linked ? state.savedDocumentByTabId : null);
  const liveDocument = useEditorStore(state => linked ? state.document : null);
  const projects = useLibraryStore(state => linked ? state.projects : null);
  const owed = useMemo(() => {
    // The epochs are the change signal for the module-level link and receipt maps read below.
    if (linkEpoch + saveEpoch === 0 || !tabs || !savedDocumentByTabId || !projects) return EMPTY_TAB_IDS;
    return collectProjectOwedTabIds({ tabs, activeTabId, savedDocumentByTabId }, liveDocument, projects);
  }, [activeTabId, linkEpoch, liveDocument, projects, saveEpoch, savedDocumentByTabId, tabs]);
  return useCallback(tab => (tab.dirty && !saved.has(tab.id)) || owed.has(tab.id), [owed, saved]);
}

export function useSavedProjectTabIds(): ReadonlySet<string> {
  const saveEpoch = useProjectCollectionSaveStore((state) => state.epoch);
  const linkEpoch = useProjectDocumentLinkStore(state => state.epoch);
  const hasProjectState = saveEpoch > 0 || linkEpoch > 0;
  const tabs = useDocumentTabsStore(state => hasProjectState ? state.tabs : null);
  const activeTabId = useDocumentTabsStore(state => hasProjectState ? state.activeTabId : null);
  const liveDocument = useEditorStore(state => hasProjectState ? state.document : null);
  const projects = useLibraryStore(state => hasProjectState ? state.projects : null);
  return useMemo(() => {
    if ((saveEpoch === 0 && linkEpoch === 0) || !tabs || !projects) return EMPTY_TAB_IDS;
    return collectSavedProjectTabIds({ tabs, activeTabId }, liveDocument, projects);
  }, [activeTabId, linkEpoch, liveDocument, projects, saveEpoch, tabs]);
}
