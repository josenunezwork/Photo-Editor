import { useMemo } from 'react';

import type { LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { projectUnsavedPhotoIds } from './projectEditorSession';

/** The project's photos open in the editor with changes the project does not hold yet. */
export function useUnsavedProjectPhotoIds(project: LibraryProject): ReadonlySet<string> {
  const tabs = useDocumentTabsStore(state => state.tabs);
  const activeTabId = useDocumentTabsStore(state => state.activeTabId);
  const live = useEditorStore(state => state.document);
  const dirty = useEditorStore(state => state.dirty);
  return useMemo(() => projectUnsavedPhotoIds(project, tabs, activeTabId, live, dirty), [activeTabId, dirty, live, project, tabs]);
}
