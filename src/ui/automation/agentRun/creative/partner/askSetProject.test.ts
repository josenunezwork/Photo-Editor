// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import type { LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { openNextAskPhoto, planMatchPhotoToOthers } from './askSetProject';

const composites = vi.hoisted(() => new Map<string, { width: number; height: number; data: Uint8Array }>());

vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => composites.get(id) ?? null,
  }),
}));

function solidPhoto(r: number, g: number, b: number, width = 24, height = 24): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const wobble = ((i * 5) % 9) - 4;
    data[i * 4] = Math.max(0, Math.min(255, r + wobble));
    data[i * 4 + 1] = Math.max(0, Math.min(255, g + wobble));
    data[i * 4 + 2] = Math.max(0, Math.min(255, b + wobble));
    data[i * 4 + 3] = 255;
  }
  return data;
}

const project: LibraryProject = {
  id: 'catalogue',
  name: 'Catalogue',
  createdAt: 1,
  updatedAt: 1,
  documents: [
    { id: 'ref-1', title: 'Locker_1.jpg', width: 24, height: 24, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-1' } },
    { id: 'ref-2', title: 'Locker_2.jpg', width: 24, height: 24, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-2' } },
    { id: 'ref-3', title: 'Locker_3.jpg', width: 24, height: 24, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-3' } },
  ],
};

beforeEach(() => {
  composites.clear();
  clearProjectDocumentLinks();
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
});

afterEach(() => {
  clearProjectDocumentLinks();
  vi.restoreAllMocks();
});

describe('openNextAskPhoto', () => {
  it('opens the next photo in project order via openLibrarySnapshotInTab and links it without closing the current tab', async () => {
    const doc1 = createBlankDocument(24, 24, 'Locker_1.jpg');
    const doc2 = createBlankDocument(24, 24, 'Locker_2.jpg');
    useEditorStore.setState({ document: doc1 });
    const session1 = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.setState({
      activeTabId: 'tab-1',
      tabs: [{ ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'Locker_1.jpg', session: session1 }],
    });
    rememberProjectDocumentLink(doc1.id, { projectId: project.id, refId: 'ref-1' });

    const openLibrarySnapshotInTab = vi.fn(async (_tileId: string, title: string) => {
      useEditorStore.setState({ document: doc2 });
      const session2 = useEditorStore.getState().captureDocumentSession();
      useDocumentTabsStore.setState(state => ({
        activeTabId: 'tab-2',
        tabs: [...state.tabs, { ...createEmptyDocumentTab('tab-2'), kind: 'document', title, session: session2 }],
      }));
      return { opened: true };
    });

    const result = await openNextAskPhoto({ openLibrarySnapshotInTab } as unknown as CanvasActions);
    expect(result).toEqual({ status: 'opened', title: 'Locker_2.jpg', documentId: doc2.id });
    expect(openLibrarySnapshotInTab).toHaveBeenCalledWith('tile-2', 'Locker_2.jpg', { preserveHubOnOpen: true });
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(2);
  });

  it('reports the last photo cleanly instead of wrapping around', async () => {
    const doc3 = createBlankDocument(24, 24, 'Locker_3.jpg');
    useEditorStore.setState({ document: doc3 });
    rememberProjectDocumentLink(doc3.id, { projectId: project.id, refId: 'ref-3' });
    const result = await openNextAskPhoto({} as unknown as CanvasActions);
    expect(result).toEqual({ status: 'last', projectName: 'Catalogue' });
  });
});

describe('planMatchPhotoToOthers', () => {
  it('plans local exposure and white-balance deltas against the numbered product views', async () => {
    const darkWarmDoc = createBlankDocument(24, 24, 'Locker_1.jpg');
    useEditorStore.setState({ document: darkWarmDoc });
    rememberProjectDocumentLink(darkWarmDoc.id, { projectId: project.id, refId: 'ref-1' });

    composites.set('tile-2', { width: 24, height: 24, data: solidPhoto(170, 173, 176) });
    composites.set('tile-3', { width: 24, height: 24, data: solidPhoto(176, 179, 182) });

    const actions = {
      sampleAskSetDocument: vi.fn(async () => ({ width: 24, height: 24, data: solidPhoto(116, 114, 112) })),
    } as unknown as CanvasActions;

    const plan = await planMatchPhotoToOthers(darkWarmDoc, actions);
    expect(plan.status).toBe('ready');
    if (plan.status === 'ready') {
      expect(plan.sourceName).toBe('Catalogue');
      expect(plan.groupName).toBe('Locker');
      const exp = plan.operations.find(op => op.kind === 'exposure');
      expect(exp?.kind === 'exposure' && exp.exposureMilliEv).toBeGreaterThan(100);
      const temp = plan.operations.find(op => op.kind === 'temperature');
      expect(temp?.kind === 'temperature' && temp.temperaturePermille).toBeLessThan(0);
    }
  });

  it('reports already-matched when this photo already matches the peer median', async () => {
    const matchedDoc = createBlankDocument(24, 24, 'Locker_1.jpg');
    useEditorStore.setState({ document: matchedDoc });
    rememberProjectDocumentLink(matchedDoc.id, { projectId: project.id, refId: 'ref-1' });

    const grey = solidPhoto(150, 150, 150);
    composites.set('tile-2', { width: 24, height: 24, data: grey.slice() });
    composites.set('tile-3', { width: 24, height: 24, data: grey.slice() });

    const actions = {
      sampleAskSetDocument: vi.fn(async () => ({ width: 24, height: 24, data: grey.slice() })),
    } as unknown as CanvasActions;

    const plan = await planMatchPhotoToOthers(matchedDoc, actions);
    expect(plan).toEqual({ status: 'already-matched', sourceName: 'Catalogue', groupName: 'Locker' });
  });
});
