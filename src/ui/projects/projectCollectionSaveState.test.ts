import { afterEach, describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';
import { ALL_CHANNELS_TARGETED } from '@/model/EditorValueTypes';

import {
  collectProjectOwedTabIds,
  collectSavedProjectTabIds,
  documentShowsUnsaved,
  documentTabHasUnsavedWork,
  readHeldProjectSave,
  readProjectCollectionSave,
  recordProjectCollectionSave,
} from './projectCollectionSaveState';
import { resolveProjectCollectionSaveStatus } from './projectCollectionSaveStatus';
import { clearProjectDocumentLinks, projectDocumentLink, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { PROJECT_OPEN_SESSION_COPY, projectOpenSessionState } from './projectOpenSessionCopy';
import { projectOpenSessionIndex, projectOpenSessionTargetMatches } from './projectOpenSessionModel';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { createHistoryState } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';

function makeProject(ref: LibraryDocumentRef, name = 'Catalogue'): LibraryProject {
  return {
    id: 'proj-1',
    name,
    createdAt: 100,
    updatedAt: 200,
    documents: [ref],
  };
}

function makeRef(tileDocumentId = 'tile-v2', revisionAtAdd = 3): LibraryDocumentRef {
  return {
    id: 'ref-1',
    title: 'shoe.jpg',
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    addedAt: 100,
    revisionAtAdd,
    source: { kind: 'snapshot', tileDocumentId, fidelity: 'editable' },
  };
}

function makeTab(id: string, document: ReturnType<typeof createBlankDocument>): DocumentTabSession {
  return {
    ...createEmptyDocumentTab(id),
    kind: 'document',
    title: document.name,
    dirty: true,
    session: {
      document,
      dirty: true,
      savedProjectName: null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      activeLayerId: document.activeLayerId,
      selectedLayerIds: document.activeLayerId ? [document.activeLayerId] : [],
      history: createHistoryState(),
      layerThumbnails: {},
      pendingInitialFit: false,
      opacityDraft: null,
      effectDraft: null,
      selectedEffectId: null,
      activeEditTarget: null,
      quickMaskActive: false,
      channelTarget: ALL_CHANNELS_TARGETED,
      lastPickedColor: null,
      lastPickedColorContext: null,
      compareEffectsEnabled: false,
      compareEffectsSplit: 0.5,
      compareEffectsPeek: false,
      effectSoloTarget: null,
      documentStartContext: null,
    },
  };
}

afterEach(() => {
  clearProjectDocumentLinks();
});

describe('projectCollectionSaveState', () => {
  it('confirms an open session across a metadata refresh while rejecting a replaced photo or project', () => {
    const ref = makeRef();
    const project = makeProject(ref);
    const opened = createBlankDocument(100, 100, 'shoe.jpg');
    rememberProjectDocumentLink(opened.id, projectDocumentLink(project.id, ref, opened.revision, project.createdAt));
    const tabs = { tabs: [makeTab('tab-1', opened)], activeTabId: 'tab-1', savedDocumentByTabId: new Map() };
    const target = projectOpenSessionIndex(project, tabs, opened, true).get(ref.id)![0]!;
    const refreshed = { ...project, documents: [{ ...ref, openCount: 1 }] };
    expect(projectOpenSessionTargetMatches(target, [refreshed], tabs, opened)).toBe(true);
    expect(projectOpenSessionTargetMatches(target, [makeProject(makeRef('replaced'))], tabs, opened)).toBe(false);
    expect(projectOpenSessionTargetMatches(target, [{ ...refreshed, createdAt: 900 }], tabs, opened)).toBe(false);
    expect(projectOpenSessionTargetMatches(target, [refreshed], tabs, { ...opened })).toBe(false);
  });

  it('shows the exact opened project head as saved even while a tab still carries a dirty flag', () => {
    const project = makeProject(makeRef());
    const opened = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
    const prior = useEditorStore.getState();
    useEditorStore.setState({ document: opened });
    try {
      rememberProjectDocumentLink(opened.id, projectDocumentLink(project.id, project.documents[0]!, opened.revision, project.createdAt));
      const tabs = { tabs: [makeTab('tab-1', opened)], activeTabId: 'tab-1', savedDocumentByTabId: new Map() };
      expect(collectSavedProjectTabIds(tabs, opened, [project]).has('tab-1')).toBe(true);
      expect(projectOpenSessionIndex(project, tabs, opened, true).get('ref-1')?.[0]).toMatchObject({ dirty: false, savedInProject: true });
      expect(collectSavedProjectTabIds(tabs, { ...opened }, [project]).size).toBe(0);
      const replaced = makeProject(makeRef('replaced', opened.revision));
      expect(collectSavedProjectTabIds(tabs, opened, [replaced]).size).toBe(0);
    } finally {
      useEditorStore.setState({ document: prior.document });
    }
  });

  it('keeps a project photo unsaved after a file copy, but not after a click that only selects a layer', () => {
    const project = makeProject(makeRef());
    const opened = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
    const prior = useEditorStore.getState();
    useEditorStore.setState({ document: opened });
    try {
      rememberProjectDocumentLink(opened.id, projectDocumentLink(project.id, project.documents[0]!, opened.revision, project.createdAt));
      const edited = { ...opened, revision: 4 };
      const tab = { ...makeTab('tab-1', edited), dirty: false };
      const copied = { tabs: [tab], activeTabId: 'tab-1', savedDocumentByTabId: new Map([['tab-1', edited]]) };
      expect([...collectProjectOwedTabIds(copied, edited, [project])]).toEqual(['tab-1']);
      expect(documentTabHasUnsavedWork(tab, [project])).toBe(true);
      expect(documentShowsUnsaved(false, edited, true, [project])).toBe(true);
      // Undone to the photo exactly as the project holds it: nothing is owed.
      expect(collectProjectOwedTabIds(copied, opened, [project]).size).toBe(0);
      // No file copy: a clean new Document identity alone is not an edit.
      expect(collectProjectOwedTabIds({ ...copied, savedDocumentByTabId: new Map() }, { ...opened }, [project]).size).toBe(0);
      expect(documentShowsUnsaved(false, { ...opened }, false, [project])).toBe(false);
      // A loose file has no project to owe.
      const loose = createBlankDocument(8, 8, 'Loose');
      expect(documentShowsUnsaved(false, loose, true, [project])).toBe(false);
    } finally {
      useEditorStore.setState({ document: prior.document });
    }
  });

  it('marks the exact saved Document object as saved in the project and clears open-session dirty status', () => {
    const savedDoc = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
    const laterDoc = { ...savedDoc, revision: 4 };
    const sameRevisionBranch = { ...savedDoc, revision: 3 };
    rememberProjectDocumentLink(savedDoc.id, { projectId: 'proj-1', refId: 'ref-1', revisionAtOpen: 1 });

    const project = makeProject(makeRef('tile-v2', 3));
    recordProjectCollectionSave(savedDoc, {
      projectId: 'proj-1',
      projectName: project.name,
      refId: 'ref-1',
      tileDocumentId: 'tile-v2',
      fidelity: 'editable',
      savedAt: 500,
    });

    expect(resolveProjectCollectionSaveStatus(savedDoc, [project])).toEqual({
      state: 'saved',
      projectName: 'Catalogue',
    });
    expect(resolveProjectCollectionSaveStatus(laterDoc, [project])).toEqual({
      state: 'unsaved',
      projectName: 'Catalogue',
    });
    expect(resolveProjectCollectionSaveStatus(sameRevisionBranch, [project])).toEqual({
      state: 'unsaved',
      projectName: 'Catalogue',
    });

    const tab = makeTab('tab-1', savedDoc);
    expect(collectSavedProjectTabIds({ tabs: [tab], activeTabId: 'tab-1' }, savedDoc, [project]).has('tab-1')).toBe(true);
    expect(collectSavedProjectTabIds({ tabs: [tab], activeTabId: 'tab-1' }, laterDoc, [project]).has('tab-1')).toBe(false);

    const openIndex = projectOpenSessionIndex(
      project,
      { tabs: [tab], activeTabId: 'tab-1', savedDocumentByTabId: new Map() },
      savedDoc,
      true,
    );
    const savedTarget = openIndex.get('ref-1')?.[0];
    expect(savedTarget?.dirty).toBe(false);
    expect(savedTarget?.savedInProject).toBe(true);
    expect(projectOpenSessionState(savedTarget!)).toBe(
      `${PROJECT_OPEN_SESSION_COPY.current} · ${PROJECT_OPEN_SESSION_COPY.savedInProject}`,
    );

    const editedIndex = projectOpenSessionIndex(
      project,
      { tabs: [tab], activeTabId: 'tab-1', savedDocumentByTabId: new Map() },
      laterDoc,
      true,
    );
    const editedTarget = editedIndex.get('ref-1')?.[0];
    expect(editedTarget?.dirty).toBe(true);
    expect(editedTarget?.savedInProject).toBe(false);
    expect(projectOpenSessionState(editedTarget!)).toBe(
      `${PROJECT_OPEN_SESSION_COPY.current} · ${PROJECT_OPEN_SESSION_COPY.unsavedInProject}`,
    );
  });

  it('counts a save another window has saved over as saved for as long as the photo keeps it, and one step more as unsaved', () => {
    const saved = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
    rememberProjectDocumentLink(saved.id, projectDocumentLink('proj-1', makeRef('tile-v2', 3), 3, 100), false);
    recordProjectCollectionSave(saved, { projectId: 'proj-1', projectName: 'Catalogue', refId: 'ref-1', tileDocumentId: 'tile-v2', fidelity: 'editable', savedAt: 500 });
    const version = { id: 'v', tileDocumentId: 'tile-v2', savedAt: 500, estimatedBytes: 1, revisionAtSave: 3 };
    const kept = [makeProject({ ...makeRef('tile-v3', 4), versions: [version] })];
    const dropped = [makeProject(makeRef('tile-v3', 4))];
    const tabs = (document: typeof saved) => ({ tabs: [makeTab('tab-1', document)], activeTabId: 'tab-1' });
    expect(documentTabHasUnsavedWork(makeTab('tab-1', saved), kept)).toBe(false);
    expect(documentShowsUnsaved(true, saved, false, kept)).toBe(false);
    expect(collectSavedProjectTabIds(tabs(saved), saved, kept).size).toBe(1);
    expect(resolveProjectCollectionSaveStatus(saved, kept)?.state).toBe('saved');
    expect(documentTabHasUnsavedWork(makeTab('tab-1', saved), dropped)).toBe(true);
    // What Undo hands to the picture it brings back.
    expect(readHeldProjectSave(saved, kept)?.tileDocumentId).toBe('tile-v2');
    expect(readHeldProjectSave(saved, dropped)).toBeNull();
    const edited = { ...saved, revision: 4 };
    expect(documentTabHasUnsavedWork(makeTab('tab-1', edited), kept)).toBe(true);
    expect(resolveProjectCollectionSaveStatus(edited, kept)?.state).toBe('unsaved');
    // Undone past a later save of this tab: that is a change the project does not have.
    rememberProjectDocumentLink(saved.id, projectDocumentLink('proj-1', makeRef('tile-v3', 4), 4, 100), false);
    expect(documentTabHasUnsavedWork(makeTab('tab-1', saved), kept)).toBe(true);
  });

  it('fails closed when the project snapshot head moves to another version', () => {
    const savedDoc = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
    rememberProjectDocumentLink(savedDoc.id, { projectId: 'proj-1', refId: 'ref-1', revisionAtOpen: 1 });
    recordProjectCollectionSave(savedDoc, {
      projectId: 'proj-1',
      projectName: 'Catalogue',
      refId: 'ref-1',
      tileDocumentId: 'tile-v2',
      fidelity: 'editable',
      savedAt: 500,
    });

    const restoredProject = makeProject(makeRef('tile-restored-v1', 1));
    expect(readProjectCollectionSave(savedDoc, [restoredProject])).toBeNull();
    expect(resolveProjectCollectionSaveStatus(savedDoc, [restoredProject])).toEqual({
      state: 'unsaved',
      projectName: 'Catalogue',
    });
  });

  describe('close confirmation after a project save', () => {
    const save = (document: ReturnType<typeof createBlankDocument>, fidelity: 'editable' | 'flattened' = 'editable', tileDocumentId = 'tile-v2') =>
      recordProjectCollectionSave(document, { projectId: 'proj-1', projectName: 'Catalogue', refId: 'ref-1', tileDocumentId, fidelity, savedAt: 500 });
    const project = () => makeProject(makeRef('tile-v2', 3));

    it('skips the prompt only for the exact saved Document at the editable head', () => {
      const savedDoc = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
      save(savedDoc);
      expect(documentTabHasUnsavedWork(makeTab('tab-1', savedDoc), [project()])).toBe(false);
    });

    it('still asks after an edit, a layer or selection change, or a redo past the save', () => {
      const savedDoc = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
      save(savedDoc);
      const edited = { ...savedDoc, revision: 4 };
      const selection = { ...savedDoc, selection: null, revision: 4 };
      const layers = { ...savedDoc, layers: [...savedDoc.layers], revision: 5 };
      for (const document of [edited, selection, layers]) {
        expect(documentTabHasUnsavedWork(makeTab('tab-1', document), [project()])).toBe(true);
      }
    });

    it('still asks after Undo back to a Document from before the save', () => {
      const beforeSave = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 2 };
      const savedDoc = { ...beforeSave, revision: 3 };
      save(savedDoc);
      expect(documentTabHasUnsavedWork(makeTab('tab-1', beforeSave), [project()])).toBe(true);
    });

    it('still asks for a different Document instance with the same id and revision', () => {
      const savedDoc = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
      save(savedDoc);
      const twin = { ...savedDoc };
      expect(twin.id).toBe(savedDoc.id);
      expect(documentTabHasUnsavedWork(makeTab('tab-1', twin), [project()])).toBe(true);
    });

    it('still asks when the save failed or was refused before a receipt was written', () => {
      const unsavedDoc = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
      expect(documentTabHasUnsavedWork(makeTab('tab-1', unsavedDoc), [project()])).toBe(true);
    });

    it('still asks when the save was flattened, because layers are not in the project', () => {
      const savedDoc = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
      save(savedDoc, 'flattened');
      expect(documentTabHasUnsavedWork(makeTab('tab-1', savedDoc), [project()])).toBe(true);
      expect(collectSavedProjectTabIds({ tabs: [makeTab('tab-1', savedDoc)], activeTabId: 'tab-1' }, savedDoc, [project()]).size).toBe(0);
    });

    it('still asks when another save or a restore moved the photo head', () => {
      const savedDoc = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
      save(savedDoc);
      expect(documentTabHasUnsavedWork(makeTab('tab-1', savedDoc), [makeProject(makeRef('tile-v3', 4))])).toBe(true);
      expect(documentTabHasUnsavedWork(makeTab('tab-1', savedDoc), [])).toBe(true);
    });
  });
});
