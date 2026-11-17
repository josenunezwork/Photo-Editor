import { afterEach, describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';

import {
  collectSavedProjectTabIds,
  readProjectCollectionSave,
  recordProjectCollectionSave,
  resolveProjectCollectionSaveStatus,
} from './projectCollectionSaveState';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { PROJECT_OPEN_SESSION_COPY, projectOpenSessionState } from './projectOpenSessionCopy';
import { projectOpenSessionIndex } from './projectOpenSessionModel';
import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { createHistoryState } from '@/state/history';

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
      savedAt: 500,
    });

    expect(resolveProjectCollectionSaveStatus(savedDoc, true, [project])).toEqual({
      state: 'saved',
      projectName: 'Catalogue',
    });
    expect(resolveProjectCollectionSaveStatus(laterDoc, true, [project])).toEqual({
      state: 'unsaved',
      projectName: 'Catalogue',
    });
    expect(resolveProjectCollectionSaveStatus(sameRevisionBranch, true, [project])).toEqual({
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

  it('fails closed when the project snapshot head moves to another version', () => {
    const savedDoc = { ...createBlankDocument(100, 100, 'shoe.jpg'), revision: 3 };
    rememberProjectDocumentLink(savedDoc.id, { projectId: 'proj-1', refId: 'ref-1', revisionAtOpen: 1 });
    recordProjectCollectionSave(savedDoc, {
      projectId: 'proj-1',
      projectName: 'Catalogue',
      refId: 'ref-1',
      tileDocumentId: 'tile-v2',
      savedAt: 500,
    });

    const restoredProject = makeProject(makeRef('tile-restored-v1', 1));
    expect(readProjectCollectionSave(savedDoc, [restoredProject])).toBeNull();
    expect(resolveProjectCollectionSaveStatus(savedDoc, true, [restoredProject])).toEqual({
      state: 'unsaved',
      projectName: 'Catalogue',
    });
  });
});
