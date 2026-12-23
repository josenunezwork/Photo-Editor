import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { createBlankDocument } from '@/model/Document';
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';
import { openAskEntry, openAskOnEngineLinkArrival, openHubAskEntry, registerHubAskPhotoOpener, type HubAskPhotoOpenResult } from './askEntryRouting';
import { hubAskEnginePhotoUnchosen, hubAskPhotoTakesEngine, openHubAskPhotoForEngine } from './askEngineEntry';
import { ASK_ENTRY_COPY } from './askEntryCopy';
import { useAskWorkspaceDraftStore } from './askWorkspaceDraft';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { consumeEngineOfferFromLocation, takeEngineLinkArrival } from './engineOffer';

beforeEach(() => {
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false, editorPanelsVisible: false, projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null });
  useEditorStore.setState({ document: null, hubOpen: false });
  useLibraryStore.setState({ hubSection: 'projects', hubProjectId: null });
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

  it.each(['start', 'recents'] as const)('ignores a remembered hubProjectId when the Hub is on %s', (hubSection) => {
    const photo = createBlankDocument(8, 8, 'Open editor photo');
    useEditorStore.setState({ document: photo, hubOpen: true });
    useLibraryStore.setState({ hubSection, hubProjectId: 'p1' });

    expect(openHubAskEntry(true, 'p1')).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, surface: 'legacy', hubAskProjectId: null, projectScopeId: null });

    expect(openAskEntry(true)).toBe(true);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', hubAskProjectId: null, projectScopeId: null });
    expect(useEditorStore.getState().document).toBe(photo);
  });

  it('refuses openHubAskEntry when the Hub is closed or showing a different project', () => {
    useEditorStore.setState({ hubOpen: false });
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'p1' });
    expect(openHubAskEntry(true, 'p1')).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, hubAskProjectId: null, projectScopeId: null });

    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: 'p2' });
    expect(openHubAskEntry(true, 'p1')).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, hubAskProjectId: null, projectScopeId: null });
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
    const photoRef = (id: string) => ({ id, title: id, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
      source: id === 'placeholder' ? { kind: 'placeholder' as const } : { kind: 'snapshot' as const, tileDocumentId: `${id}-tile` } });
    type Project = ReturnType<typeof useLibraryStore.getState>['projects'][number];
    const projectWith = (ids: readonly string[]) => ({ id: 'hub-engine', name: 'Shop', createdAt: 1, updatedAt: 1, documents: ids.map(photoRef) }) as unknown as Project;
    const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
    let release: () => void = () => undefined;
    function page(result: HubAskPhotoOpenResult | 'throws' = 'opened') {
      const opened: string[] = [];
      const said: string[] = [];
      const photo = createBlankDocument(8, 8, 'held');
      release = registerHubAskPhotoOpener('hub-engine', {
        open: async refId => {
          opened.push(refId);
          if (result === 'throws') throw new Error('decode');
          if (result === 'opened') useEditorStore.setState({ document: photo, hubOpen: false });
          return result;
        },
        say: message => { said.push(message); },
      });
      return { opened, said, photo };
    }
    function seat(ids: readonly string[], selected: readonly string[]) {
      useLibraryStore.setState({ projects: [projectWith(ids)], hubSection: 'projects', hubProjectId: 'hub-engine' });
      useAskWorkspaceDraftStore.setState({ pending: null, composerOccupied: false });
      useEditorStore.setState({ hubOpen: true });
      useAgentWorkspaceStore.getState().openHubProjectAsk('hub-engine');
      rememberProjectPhotoSelection('hub-engine', selected);
    }
    const stayed = () => {
      expect(useAgentWorkspaceStore.getState().hubAskProjectId).toBe('hub-engine');
      expect(useAskWorkspaceDraftStore.getState().pending).toBeNull();
    };
    afterEach(() => { release(); rememberProjectPhotoSelection('hub-engine', []); useAgentWorkspaceStore.setState({ liveRunGuard: false }); });

    it('changes nothing when no project page can open a photo', () => {
      seat(['first', 'held'], ['held']);
      expect(openHubAskPhotoForEngine('hub-engine', 'replace the background')).toBe(false);
      stayed();
    });

    it('says, without opening or saying anything, whether the page takes the words (Ask\'s engine button reads it)', () => {
      seat(['first', 'held'], ['held']);
      expect(hubAskPhotoTakesEngine('hub-engine', 'replace the background')).toBe(false);
      const { opened, said } = page();
      expect(hubAskPhotoTakesEngine('hub-engine', 'replace the background')).toBe(true);
      expect(hubAskPhotoTakesEngine('hub-engine', '   ')).toBe(false);
      expect(hubAskPhotoTakesEngine('other-project', 'replace the background')).toBe(false);
      expect(opened).toEqual([]);
      expect(said).toEqual([]);
      stayed();
    });

    it('opens the one selected photo, seats Ask on it and leaves the words for its engine card', async () => {
      seat(['placeholder', 'first', 'held'], ['held']);
      const { opened, said, photo } = page();
      expect(openHubAskPhotoForEngine('hub-engine', 'replace the background')).toBe(true);
      await flush();
      expect(opened).toEqual(['held']);
      expect(said).toEqual([]);
      expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', hubAskProjectId: null, projectScopeId: null });
      expect(useAskWorkspaceDraftStore.getState().pending).toMatchObject({ text: 'replace the background', intent: 'engine', documentId: photo.id });
    });

    it('opens a project’s only photo when none is selected', async () => {
      seat(['placeholder', 'only'], []);
      const { opened } = page();
      openHubAskPhotoForEngine('hub-engine', 'replace the background');
      await flush();
      expect(opened).toEqual(['only']);
    });

    it.each([
      ['several selected', ['first', 'held'], ['first', 'held'], ASK_ENTRY_COPY.engineChoosePhoto],
      ['none selected among several', ['first', 'held'], [], ASK_ENTRY_COPY.engineChoosePhoto],
      ['the selected photo gone', ['first', 'held'], ['deleted'], ASK_ENTRY_COPY.enginePhotoGone],
      ['the selected photo now a placeholder', ['placeholder', 'held'], ['placeholder'], ASK_ENTRY_COPY.enginePhotoGone],
    ] as const)('opens nothing and says why with %s', async (_case, ids, selected, message) => {
      seat(ids, selected);
      const { opened, said } = page();
      expect(openHubAskPhotoForEngine('hub-engine', 'replace the background')).toBe(true);
      await flush();
      expect(opened).toEqual([]);
      expect(said).toEqual([message]);
      stayed();
    });

    it('says when it cannot tell which photo is meant, and opens the one the person then chose', async () => {
      seat(['placeholder', 'first', 'held'], []);
      expect(hubAskEnginePhotoUnchosen('hub-engine')).toBe(false);
      const { opened, said } = page();
      expect(hubAskEnginePhotoUnchosen('hub-engine')).toBe(true);
      rememberProjectPhotoSelection('hub-engine', ['first']);
      expect(hubAskEnginePhotoUnchosen('hub-engine')).toBe(false);
      rememberProjectPhotoSelection('hub-engine', ['deleted']);
      expect(hubAskEnginePhotoUnchosen('hub-engine')).toBe(false);
      rememberProjectPhotoSelection('hub-engine', ['first', 'held']);
      expect(openHubAskPhotoForEngine('hub-engine', 'replace the background', 'held')).toBe(true);
      await flush();
      expect(opened).toEqual(['held']);
      expect(said).toEqual([]);
    });

    it('says a chosen photo is gone instead of opening another', async () => {
      seat(['first', 'held'], ['held']);
      const { opened, said } = page();
      expect(openHubAskPhotoForEngine('hub-engine', 'replace the background', 'deleted')).toBe(true);
      await flush();
      expect(opened).toEqual([]);
      expect(said).toEqual([ASK_ENTRY_COPY.enginePhotoGone]);
    });

    it('checks for a live run before opening anything', async () => {
      seat(['first', 'held'], ['held']);
      useAgentWorkspaceStore.setState({ liveRunGuard: true });
      const { opened, said } = page();
      openHubAskPhotoForEngine('hub-engine', 'replace the background');
      await flush();
      expect(opened).toEqual([]);
      expect(said).toEqual([ASK_ENTRY_COPY.engineRunLive]);
      expect(useAgentWorkspaceStore.getState().hubAskProjectId).toBe('hub-engine');
    });

    it.each([
      ['failed', [ASK_ENTRY_COPY.engineOpenFailed]],
      ['gone', [ASK_ENTRY_COPY.enginePhotoGone]],
      ['throws', [ASK_ENTRY_COPY.engineOpenFailed]],
      // The page already said why (a toast or its open status), so it is not said twice.
      ['reported', []],
    ] as const)('says why once when the open ends %s, and Ask stays beside the page', async (result, messages) => {
      seat(['first', 'held'], ['held']);
      const { opened, said } = page(result);
      openHubAskPhotoForEngine('hub-engine', 'replace the background');
      await flush();
      expect(opened).toEqual(['held']);
      expect(said).toEqual(messages);
      stayed();
    });

    it('says so when the words cannot be carried to the opened photo', async () => {
      seat(['first', 'held'], ['held']);
      useAskWorkspaceDraftStore.getState().publish('a palette draft');
      const { said } = page();
      openHubAskPhotoForEngine('hub-engine', 'replace the background');
      await flush();
      expect(said).toEqual([ASK_ENTRY_COPY.engineWordsNotCarried]);
      expect(useAskWorkspaceDraftStore.getState().pending?.text).toBe('a palette draft');
    });
  });
});
