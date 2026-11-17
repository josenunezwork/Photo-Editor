import { useMemo } from 'react';
import { create } from 'zustand';

import type { ProjectCollectionSaveStatus } from '@/lib/document/documentStats';
import type { LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { getProjectDocumentLink } from './projectDocumentLinkage';

/**
 * Tracks exact immutable {@link Document} savepoints committed to a local
 * Library project collection via `saveProjectEdit`, separately from `.gimpshop`
 * file saves (`savedProjectName` / `savedDocumentByTabId`).
 *
 * Keying by `Document` identity preserves exactness across Undo and divergent
 * edit branches that reuse a revision number. Every read re-verifies that the
 * target project and snapshot `tileDocumentId` still hold the head in
 * `useLibraryStore`, failing closed if the photo was restored, replaced, or
 * removed after the save. Only an editable save counts: a flattened save drops
 * layers, so closing a tab on it must still ask.
 */
export interface ProjectCollectionSaveReceipt {
  readonly projectId: string;
  readonly projectName: string;
  readonly refId: string;
  readonly tileDocumentId: string;
  readonly fidelity: SnapshotFidelity;
  readonly savedAt: number;
}

const receipts = new WeakMap<Document, Readonly<ProjectCollectionSaveReceipt>>();
const EMPTY_TAB_IDS: ReadonlySet<string> = new Set();

export const useProjectCollectionSaveStore = create<{ readonly epoch: number }>(() => ({
  epoch: 0,
}));

export function recordProjectCollectionSave(
  document: Document,
  receipt: ProjectCollectionSaveReceipt,
): void {
  receipts.set(document, Object.freeze({ ...receipt }));
  useProjectCollectionSaveStore.setState((state) => ({ epoch: state.epoch + 1 }));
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
  if (!receipt || receipt.fidelity !== 'editable') return null;
  const project = projects.find((entry) => entry.id === receipt.projectId);
  const ref = project?.documents.find((entry) => entry.id === receipt.refId);
  if (
    !project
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
 * Whether closing this tab may lose work: it is dirty and its exact Document is
 * not the editable head of its project photo. Close confirmation reads this.
 */
export function documentTabHasUnsavedWork(
  tab: { readonly dirty: boolean; readonly session?: { readonly document: Document | null } | null },
  projects: readonly LibraryProject[],
): boolean {
  return tab.dirty && readProjectCollectionSave(tab.session?.document, projects) === null;
}

export function resolveProjectCollectionSaveStatus(
  document: Document | null,
  dirty: boolean,
  projects: readonly LibraryProject[],
): ProjectCollectionSaveStatus | null {
  if (!document) return null;
  const link = getProjectDocumentLink(document.id);
  if (!link) return null;
  const project = projects.find((entry) => entry.id === link.projectId);
  const ref = project?.documents.find((entry) => entry.id === link.refId);
  if (!project || !ref || ref.source.kind === 'placeholder') return null;
  const receipt = readProjectCollectionSave(document, projects);
  if (receipt && receipt.projectId === project.id && receipt.refId === ref.id) {
    return { state: 'saved', projectName: project.name };
  }
  const cleanAtHead =
    !dirty
    && document.revision === (ref.revisionAtAdd ?? link.revisionAtOpen ?? document.revision);
  return {
    state: cleanAtHead ? 'saved' : 'unsaved',
    projectName: project.name,
  };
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
    if (readProjectCollectionSave(doc, projects)) {
      matched ??= new Set<string>();
      matched.add(tab.id);
    }
  }
  return matched ?? EMPTY_TAB_IDS;
}

export function useSavedProjectTabIds(): ReadonlySet<string> {
  const epoch = useProjectCollectionSaveStore((state) => state.epoch);
  const tabs = useDocumentTabsStore((state) => (epoch > 0 ? state.tabs : null));
  const activeTabId = useDocumentTabsStore((state) => (epoch > 0 ? state.activeTabId : null));
  const liveDocument = useEditorStore((state) => (epoch > 0 ? state.document : null));
  const projects = useLibraryStore((state) => (epoch > 0 ? state.projects : null));
  return useMemo(() => {
    if (epoch === 0 || !tabs || !projects) return EMPTY_TAB_IDS;
    return collectSavedProjectTabIds({ tabs, activeTabId }, liveDocument, projects);
  }, [activeTabId, epoch, liveDocument, projects, tabs]);
}
