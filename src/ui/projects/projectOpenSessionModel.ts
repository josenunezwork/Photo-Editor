import type { Document } from '@/model/Document';
import type { DocumentTabsState } from '@/state/documentTabsStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { readProjectCollectionSave } from './projectCollectionSaveState';
import { getProjectDocumentLink, type ProjectDocumentLink } from './projectDocumentLinkage';

/** Origin links identify a session, never equality with a saved Library head. */
export interface ProjectOpenSessionTarget {
  readonly projectId: string;
  readonly refId: string;
  readonly tabId: string;
  readonly title: string;
  readonly position: number;
  readonly current: boolean;
  readonly dirty: boolean;
  readonly savedInProject?: boolean;
  readonly document: WeakRef<Document>;
  readonly reference: WeakRef<LibraryDocumentRef>;
  readonly link: WeakRef<ProjectDocumentLink>;
}

export function projectOpenSessionIndex(
  project: LibraryProject,
  tabs: Pick<DocumentTabsState, 'tabs' | 'activeTabId' | 'savedDocumentByTabId'>,
  liveDocument: Document | null,
  liveDirty: boolean,
): ReadonlyMap<string, readonly ProjectOpenSessionTarget[]> {
  const refs = new Map<string, LibraryDocumentRef | null>();
  for (const ref of project.documents) refs.set(ref.id, refs.has(ref.id) ? null : ref);
  const index = new Map<string, ProjectOpenSessionTarget[]>();
  tabs.tabs.forEach((tab, offset) => {
    if (tab.kind !== 'document') return;
    const current = tab.id === tabs.activeTabId;
    const document = current ? liveDocument : tab.session?.document;
    if (!document) return;
    const link = getProjectDocumentLink(document.id);
    const reference = link?.projectId === project.id ? refs.get(link.refId) : null;
    if (!link || !reference) return;
    const rawDirty = current ? liveDirty && tabs.savedDocumentByTabId.get(tab.id) !== document : tab.dirty;
    const savedReceipt = readProjectCollectionSave(document, [project]);
    const savedInProject = (savedReceipt?.refId === reference.id)
      || (!rawDirty && document.revision === (reference.revisionAtAdd ?? link.revisionAtOpen ?? document.revision));
    const target: ProjectOpenSessionTarget = {
      projectId: project.id, refId: reference.id, tabId: tab.id,
      title: current ? document.name.trim() || tab.title : tab.title,
      position: offset + 1, current,
      dirty: savedInProject ? false : rawDirty,
      savedInProject,
      document: new WeakRef(document), reference: new WeakRef(reference), link: new WeakRef(link),
    };
    const matches = index.get(reference.id);
    if (matches) matches.push(target);
    else index.set(reference.id, [target]);
  });
  return index;
}

export function projectOpenSessionTargetMatches(
  target: ProjectOpenSessionTarget,
  projects: readonly LibraryProject[],
  tabs: Pick<DocumentTabsState, 'tabs' | 'activeTabId'>,
  liveDocument: Document | null,
): boolean {
  const matchingProjects = projects.filter(project => project.id === target.projectId);
  const refs = matchingProjects.length === 1
    ? matchingProjects[0].documents.filter(ref => ref.id === target.refId) : [];
  const matchingTabs = tabs.tabs.filter(tab => tab.id === target.tabId && tab.kind === 'document');
  if (refs.length !== 1 || refs[0] !== target.reference.deref() || matchingTabs.length !== 1) return false;
  const document = target.tabId === tabs.activeTabId ? liveDocument : matchingTabs[0].session?.document;
  const expected = target.document.deref();
  const link = expected ? getProjectDocumentLink(expected.id) : undefined;
  return !!expected && document === expected && !!link && link === target.link.deref()
    && link.projectId === target.projectId && link.refId === target.refId;
}
