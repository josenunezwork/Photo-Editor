import { useCallback, useMemo } from 'react';
import { create } from 'zustand';

import type { LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { DocumentIdentityWeakMap } from '@/model/selectionMask8';
import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { StoredVersion } from '@/ui/canvas/hooks/photoAtSave';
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
export interface ProjectCollectionSaveReceipt extends StoredVersion {
  readonly projectId: string;
  readonly projectName: string;
  readonly refId: string;
  readonly tileDocumentId: string;
  readonly fidelity: SnapshotFidelity;
  readonly savedAt: number;
}

const receipts = new DocumentIdentityWeakMap<Readonly<ProjectCollectionSaveReceipt>>();
export type LinkedProjectSaveAttempt = { state: 'saving' } | { state: 'failed'; reason: string };
/** By document, what its latest library copy lacks and holds. */
const storedVersions = new DocumentIdentityWeakMap<StoredVersion>();
const attempts = new DocumentIdentityWeakMap<LinkedProjectSaveAttempt>();
const documentsBeingWritten = new Set<Document>();
/** Documents saved with edits the photo did not have when it was opened. */
const savedWithEdits = new DocumentIdentityWeakMap<boolean>();
/** By document id, the project version that holds such edits: a tab without edits then shows an older photo. */
const versionsWithEdits = new Map<string, string>();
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
  recordDocumentWriting(document, attempt?.state === 'saving');
}

/** A save to a file or a project started or ended; a file copy of a project photo has no attempt of its own. */
export function recordDocumentWriting(document: Document, writing: boolean): void {
  if (writing) documentsBeingWritten.add(document);
  else documentsBeingWritten.delete(document);
  useProjectCollectionSaveStore.setState(state => ({ epoch: state.epoch + 1 }));
}

/** By id, because the person may have edited the photo since its save started. */
export function documentIsBeingWritten(documentId: string): boolean {
  for (const document of documentsBeingWritten) if (document.id === documentId) return true;
  return false;
}

export function recordProjectCollectionSave(
  document: Document,
  receipt: Omit<ProjectCollectionSaveReceipt, keyof StoredVersion>,
): void {
  // Kept with the version: a later capture notes its own before its row is written, and may fail.
  receipts.set(document, Object.freeze({ ...receipt, ...storedVersions.get(document) }));
  const live = useEditorStore.getState();
  // Undo and Redo record the same version again for the picture they bring back; the first word on it stands.
  if (versionsWithEdits.get(document.id) !== receipt.tileDocumentId) {
    if (savedWithEdits.get(document) ?? (live.document === document && live.dirty)) versionsWithEdits.set(document.id, receipt.tileDocumentId);
    else versionsWithEdits.delete(document.id);
  }
  useProjectCollectionSaveStore.setState((state) => ({ epoch: state.epoch + 1 }));
}

/** Told when Save is chosen: by the time the version is stored the photo on screen may be another one. */
export function noteSaveHoldsEdits(document: Document, holdsEdits: boolean): void {
  savedWithEdits.set(document, holdsEdits);
}

/** Called by each library capture, before its receipt is recorded. */
export function noteStoredVersion(document: Document, version: StoredVersion): void {
  storedVersions.set(document, version);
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
  if (!receipt || receipt.fidelity !== 'editable' || receipt.leftMaskOut || storedVersions.get(document)?.leftMaskOut) return null;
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
 * This tab's last save, whole, that another window has since saved over: the project keeps it as one of the photo's
 * versions, so the work is not unsaved. An undo past a later save of this tab is not that: its link names the later one.
 */
function isKeptAsVersion(document: Document, projects: readonly LibraryProject[]): boolean {
  const saved = receipts.get(document);
  const link = getProjectDocumentLink(document.id);
  if (!saved || !link || saved.fidelity !== 'editable' || saved.leftMaskOut || storedVersions.get(document)?.leftMaskOut
    || saved.projectId !== link.projectId || saved.refId !== link.refId || link.head?.tileDocumentId !== saved.tileDocumentId) return false;
  const ref = linkedProjectPhoto(projects.find(project => project.id === link.projectId), link);
  return ref?.versions?.some(version => version.tileDocumentId === saved.tileDocumentId) ?? false;
}

/**
 * Exactly the photo as this tab opened it, also when another window has saved it since. A clean tab then has no work the
 * project could lack; a tab with a dirty mark still has something to ask about.
 */
export function showsPhotoAsOpened(document: Document, projects: readonly LibraryProject[]): boolean {
  const link = getProjectDocumentLink(document.id);
  const opened = projectDocumentsAtOpen.get(document)?.head;
  return !!link?.head && opened?.tileDocumentId === link.head.tileDocumentId && opened.revisionAtAdd === link.head.revisionAtAdd
    && !!linkedProjectPhoto(projects.find(project => project.id === link.projectId), link);
}

/** The save of exactly this picture for as long as the project holds it. Undo back to the picture takes it over. */
export function readHeldProjectSave(document: Document, projects: readonly LibraryProject[]): Readonly<ProjectCollectionSaveReceipt> | null {
  return readProjectCollectionSave(document, projects) ?? (isKeptAsVersion(document, projects) ? receipts.get(document) ?? null : null);
}

/** Whether the project holds all of this tab's work, in front or as one of the photo's versions. */
export function projectHoldsWork(document: Document | null, projects: readonly LibraryProject[]): boolean {
  return projectCollectionSavepointMatches(document, projects)
    || (document !== null && isKeptAsVersion(document, projects));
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
  return Boolean(tab.dirty || editedProjectPhoto) && readProjectCollectionSave(document, projects) === null
    && !(document && isKeptAsVersion(document, projects));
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
    if (projectHoldsWork(doc, projects)) {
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
 * project has them. An undo past a project save marks the tab too. Otherwise a clean tab without a file copy is never
 * marked: selecting a layer publishes a new clean Document, and documentTabHasUnsavedWork alone would mark it.
 */
export function documentShowsUnsaved(
  dirty: boolean,
  document: Document | null,
  savedToFile: boolean,
  projects: readonly LibraryProject[],
): boolean {
  if (projectHoldsWork(document, projects)) return false;
  return dirty || showsPhotoFromBeforeSave(document)
    || (savedToFile && documentTabHasUnsavedWork({ dirty, session: { document } }, projects));
}

/** For a tab without edits: undone past a save, so the project holds a later photo than the tab. */
function showsPhotoFromBeforeSave(document: Document | null): boolean {
  const saved = document && getProjectDocumentLink(document.id)?.head?.tileDocumentId;
  return !!saved && versionsWithEdits.get(document.id) === saved;
}

/** Clean tabs that do not show what their project holds: edits that reached only a file copy, or a save since undone. */
export function collectProjectOwedTabIds(
  tabsState: Pick<DocumentTabsState, 'tabs' | 'activeTabId' | 'savedDocumentByTabId'>,
  liveDocument: Document | null,
  projects: readonly LibraryProject[],
): ReadonlySet<string> {
  const owed = tabsState.tabs.filter(tab => tab.kind === 'document' && documentShowsUnsaved(false,
    tab.id === tabsState.activeTabId ? liveDocument : tab.session?.document ?? null, tabsState.savedDocumentByTabId.has(tab.id), projects));
  return owed.length === 0 ? EMPTY_TAB_IDS : new Set(owed.map(tab => tab.id));
}

/** Whether a photo is being written to its file or project now. */
export function useDocumentIsBeingWritten(): (documentId: string | null | undefined) => boolean {
  useProjectCollectionSaveStore(state => state.epoch);
  return documentId => !!documentId && documentIsBeingWritten(documentId);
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
