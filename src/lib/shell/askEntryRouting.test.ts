import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { createBlankDocument } from '@/model/Document';
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';
import { openAskEntry, openAskOnEngineLinkArrival } from './askEntryRouting';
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
});
