import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { createBlankDocument } from '@/model/Document';
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';
import { openAskEntry, openAskOnEngineLinkArrival, openHubAskPhotoForEngine, registerHubAskPhotoOpener } from './askEntryRouting';
import { useAskWorkspaceDraftStore } from './askWorkspaceDraft';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { consumeEngineOfferFromLocation, takeEngineLinkArrival } from './engineOffer';

beforeEach(() => {
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false, editorPanelsVisible: false, projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null });
  useEditorStore.setState({ document: null, hubOpen: false });
  useLibraryStore.setState({ hubProjectId: null });
});

describe('Ask entry routing', () => {
  it('opens the existing Ask surface without requiring a document', () => {
    expect(openAskEntry(true)).toBe(true);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', editorPanelsVisible: false });
  });

  it('captures project scope from the Hub while retaining the previous editor photo', () => {
    const photo = createBlankDocument(8, 8, 'Previous photo');
    useEditorStore.setState({ document: photo, hubOpen: true });
    useLibraryStore.setState({ hubProjectId: 'selected-project' });
    expect(openAskEntry(true)).toBe(true);
    expect(useAgentWorkspaceStore.getState().projectScopeId).toBe('selected-project');
    expect(useEditorStore.getState().document).toBe(photo);
    useEditorStore.setState({ hubOpen: false });
    openAskEntry(true);
    expect(useAgentWorkspaceStore.getState().projectScopeId).toBeNull();
    useAgentWorkspaceStore.setState({ projectScopeId: 'selected-project' });
    useAgentWorkspaceStore.getState().reservePhoto(photo.id);
    expect(useAgentWorkspaceStore.getState().projectScopeId).toBeNull();
  });

  it('leaves the current surface intact for absent artifacts or a live legacy run', () => {
    expect(openAskEntry(false)).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, surface: 'legacy' });
    useAgentWorkspaceStore.setState({ open: true, liveRunGuard: true });
    expect(openAskEntry(true)).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'legacy' });
  });

  it('opens Ask once for an engine-link arrival and never for an ordinary load (UX10 F2)', () => {
    takeEngineLinkArrival();
    expect(openAskOnEngineLinkArrival(true)).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, surface: 'legacy' });

    window.history.replaceState(null, '', '/#engine=' + '0a'.repeat(32));
    expect(consumeEngineOfferFromLocation()).toBe(true);
    expect(openAskOnEngineLinkArrival(true)).toBe(true);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask' });

    useAgentWorkspaceStore.setState({ open: false, surface: 'legacy' });
    expect(openAskOnEngineLinkArrival(true)).toBe(false);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
    sessionStorage.clear();
  });

  it('spends the arrival without opening Ask when Ask is absent from the build', () => {
    window.history.replaceState(null, '', '/#engine=' + '0a'.repeat(32));
    consumeEngineOfferFromLocation();
    expect(openAskOnEngineLinkArrival(false)).toBe(false);
    expect(useAgentWorkspaceStore.getState().open).toBe(false);
    expect(takeEngineLinkArrival()).toBe(false);
    sessionStorage.clear();
  });

  describe('an engine request from Ask beside a project page', () => {
    const project = { id: 'hub-engine', name: 'Shop', createdAt: 1, updatedAt: 1, documents: ['placeholder', 'first', 'held'].map(id => ({
      id, title: id, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
      source: id === 'placeholder' ? { kind: 'placeholder' as const } : { kind: 'snapshot' as const, tileDocumentId: `${id}-tile` },
    })) } as unknown as ReturnType<typeof useLibraryStore.getState>['projects'][number];
    beforeEach(() => {
      useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id });
      useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
      useEditorStore.setState({ hubOpen: true });
      useAgentWorkspaceStore.getState().openHubProjectAsk(project.id);
      rememberProjectPhotoSelection(project.id, []);
    });

    it('changes nothing when no project page can open a photo', () => {
      rememberProjectPhotoSelection(project.id, ['held']);
      expect(openHubAskPhotoForEngine(project.id, 'replace the background')).toBe(false);
      expect(useAgentWorkspaceStore.getState().hubAskProjectId).toBe(project.id);
      expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
    });

    it('opens the selected photo, seats Ask on it and leaves the words for its engine card', async () => {
      const photo = createBlankDocument(8, 8, 'held');
      const opened: string[] = [];
      const release = registerHubAskPhotoOpener(project.id, async refId => {
        opened.push(refId);
        useEditorStore.setState({ document: photo, hubOpen: false });
        return true;
      });
      try {
        rememberProjectPhotoSelection(project.id, ['held']);
        expect(openHubAskPhotoForEngine(project.id, 'replace the background')).toBe(true);
        await Promise.resolve(); await Promise.resolve();
        expect(opened).toEqual(['held']);
        expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', hubAskProjectId: null, projectScopeId: null });
        expect(useAskWorkspaceDraftStore.getState().pending).toMatchObject({ text: 'replace the background', intent: 'engine', documentId: photo.id });
      } finally { release(); }
    });

    it('opens the project’s first photo when none is selected, and publishes nothing when the open fails', async () => {
      const opened: string[] = [];
      const release = registerHubAskPhotoOpener(project.id, async refId => { opened.push(refId); return false; });
      try {
        expect(openHubAskPhotoForEngine(project.id, 'replace the background')).toBe(true);
        await Promise.resolve(); await Promise.resolve();
        expect(opened).toEqual(['first']);
        expect(useAgentWorkspaceStore.getState().hubAskProjectId).toBe(project.id);
        expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
      } finally { release(); }
    });
  });
});
