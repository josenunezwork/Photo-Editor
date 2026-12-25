import type { ProjectCollectionSaveStatus } from '@/lib/document/documentStats';
import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { documentSaveStatusMeta } from '@/lib/document/documentStatusCopy';
import type { LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

/** What the project screens know of a photo opened from a project. AppShell passes it in, since they stand above the editor. */
interface ProjectSaveRules {
  readonly showsUnsaved: (dirty: boolean, document: Document | null, savedToFile: boolean, projects: readonly LibraryProject[]) => boolean;
  readonly status: (document: Document | null, projects: readonly LibraryProject[]) => ProjectCollectionSaveStatus | null;
}

let projectRules: ProjectSaveRules = { showsUnsaved: (dirty) => dirty, status: () => null };

export function provideProjectSaveRules(rules: ProjectSaveRules): void {
  projectRules = rules;
}

/** Whether an open photo is saved, by the tab dot's rule and in the status bar's words. Reads the stores as they are now. */
export function readDocumentTabSave(tab: Pick<DocumentTabSummary, 'id' | 'dirty'>): { readonly unsaved: boolean; readonly text: string } {
  const { activeTabId, savedDocumentByTabId, tabs } = useDocumentTabsStore.getState();
  const { projects } = useLibraryStore.getState();
  const editor = useEditorStore.getState();
  const { dirty, document, savedProjectDestination, savedProjectName } = tab.id === activeTabId ? editor
    : tabs.find((candidate) => candidate.id === tab.id)?.session ?? { dirty: tab.dirty, document: null, savedProjectDestination: null, savedProjectName: null };
  const unsaved = projectRules.showsUnsaved(dirty, document, savedDocumentByTabId.has(tab.id), projects);
  const text = documentSaveStatusMeta(document, unsaved, savedProjectName, savedProjectDestination ?? null,
    projectRules.status(document, projects), savesGoStraightToDownloads()).label;
  return { unsaved, text };
}
