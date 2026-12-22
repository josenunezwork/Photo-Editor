import { afterEach, expect, it } from 'vitest';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { consumeProjectVersionInspectionRequest, getProjectVersionInspectionRequest, requestProjectVersionInspection } from './projectVersionInspectionRequest';

const editor = useEditorStore.getState();
const library = useLibraryStore.getState();
const studio = useCreativeStudioLayoutStore.getState();
afterEach(() => {
  const pending = getProjectVersionInspectionRequest();
  if (pending) consumeProjectVersionInspectionRequest(pending);
  useEditorStore.setState(editor); useLibraryStore.setState(library); useCreativeStudioLayoutStore.setState(studio);
});
it.each([['the editor', false], ['the project page', true]] as const)('opens saved project versions from the Ask thread on %s when no editor photo is open', (_where, hubOpen) => {
  useEditorStore.setState({ document: null, hubOpen });
  useCreativeStudioLayoutStore.setState({ open: false });
  useLibraryStore.setState({ projects: [{ id: 'project', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: [{ id: 'photo', title: 'Saved photo', addedAt: 1, thumbnail: null, width: 4000, height: 3000, layerCount: 1, source: { kind: 'snapshot', tileDocumentId: 'saved' } }] }],
    hubSection: 'projects', hubProjectId: 'project', cullRequest: null, projectAutomationProjectId: null });
  const history = useEditorStore.getState().history;
  expect(requestProjectVersionInspection('project', 'photo')).toBe(true);
  expect(getProjectVersionInspectionRequest()).toEqual({ projectId: 'project', refId: 'photo' });
  expect(useEditorStore.getState().hubOpen).toBe(true);
  expect(useEditorStore.getState().document).toBeNull();
  expect(useEditorStore.getState().history).toBe(history);
});
