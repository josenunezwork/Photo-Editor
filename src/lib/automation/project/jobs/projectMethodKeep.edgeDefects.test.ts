import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import type * as snapshots from '@/lib/library/projectDocuments';
import { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import {
  keepProjectMethodResults,
  projectMethodRunLookRefusal,
  reconcileProjectMethodUndo,
  type ProjectMethodStaleLookReason,
} from './projectMethodKeep';
import { lookWithBackground, tenPhotoKeepProject } from './projectMethodKeepTestFixtures';
import { createProjectMethodLibraryPorts } from './projectMethodLibrary';
import { methodJobTestSetup } from './projectMethodTestFixtures';

const initialEditorState = useEditorStore.getState();

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  useEditorStore.setState(initialEditorState, true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  installPlatformHost(webPlatformHost);
});

describe('Keep stale-look check on unavailable saved-looks storage', () => {
  // DEFECT: projectMethodKeep.ts:340-358 (`savedLookRefusal`, line 349) checks `stored.status === 'corrupt'`
  // but ignores `stored.status === 'unavailable'` (which `readProjectMethods` returns whenever
  // IndexedDB throws). Both `projectMethodRunLookRefusal` and `keepProjectMethodResults` fail OPEN
  // and allow keeping a draft made with an outdated Look instead of refusing with `'look-unreadable'` / `'stale-look'`.
  it.fails('projectMethodRunLookRefusal refuses with look-unreadable when readProjectMethods returns unavailable', async () => {
    const { saveProvenProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
    const s = await tenPhotoKeepProject(saveProvenProjectMethod);
    const v1 = await sampleTestVersion();
    await s.save(v1);
    await s.run('run-1', v1, [0, 1]);
    await s.save(await lookWithBackground(v1, '#808080'));

    const { plan } = (await s.database.load('run-1')).job!;
    const refusal = await projectMethodRunLookRefusal(plan, async () => ({ status: 'unavailable' }));
    expect(refusal).toBe('look-unreadable');
  });

  // DEFECT: Same root cause in `savedLookRefusal` (projectMethodKeep.ts:349) exercised through
  // `keepProjectMethodResults`: if reading saved looks from IndexedDB fails (returns `{ status: 'unavailable' }`),
  // Keep publishes the outdated draft instead of refusing with `'stale-look'` (`'look-unreadable'`).
  it.fails('keepProjectMethodResults refuses with stale-look when saved looks storage is unavailable', async () => {
    const { saveProvenProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
    const s = await tenPhotoKeepProject(saveProvenProjectMethod);
    const v1 = await sampleTestVersion();
    await s.save(v1);
    const ordinals = await s.run('run-1', v1, [0]);
    await s.save(await lookWithBackground(v1, '#808080'));

    // Break IndexedDB for the saved-look read while keeping the jobs DB and project in memory.
    vi.stubGlobal('indexedDB', {
      open() { throw new DOMException('IDB unavailable', 'UnknownError'); },
    });

    const reasons: [number, ProjectMethodStaleLookReason][] = [];
    const outcomes = await keepProjectMethodResults(
      'run-1',
      ordinals,
      { ...s.ports, onStaleLook: (ordinal, reason) => reasons.push([ordinal, reason]) },
      undefined,
      'ready-only',
    );
    expect(outcomes).toEqual(['stale-look']);
    expect(reasons).toEqual([[0, 'look-unreadable']]);
    expect(s.publication.publish).not.toHaveBeenCalled();
  });
});

describe('reconcileProjectMethodUndo for linked photos restored onto archived original', () => {
  // DEFECT: projectMethodKeep.ts:748-749 (`reconcileProjectMethodUndo`) only checks
  // `matchesKeptHead` and `projectMethodTargetCurrent`, omitting `restoredArchivedOriginal`
  // (unlike `undoOne` at projectMethodKeep.ts:708). When a linked photo's file disappeared or
  // changed after Keep and Undo restored its archived original snapshot, an interrupted journal
  // settlement (`undo-intent`) is stranded in `'uncertain'` forever instead of settling to `'undone'`.
  it.fails('reconcileProjectMethodUndo settles undo-intent to undone when a linked photo restored its archived original snapshot', async () => {
    const s = await methodJobTestSetup(undefined, 'folder');
    await s.coordinator.runNext();
    const sample = s.sources[0]!;
    const before = createDocument({
      name: 'Photo',
      width: sample.width,
      height: sample.height,
      layers: [createRasterLayer({ name: 'Original', width: sample.width, height: sample.height })],
    });
    before.revision = 1;
    await saveProject(s.project);
    useEditorStore.getState().setDocument(before);

    const renderer = {
      readCompositePixelsSrgb: vi.fn(() => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() })),
      readEarlierCompositePixelsSrgb: () => ({ width: sample.width, height: sample.height, data: sample.rgba.slice() }),
      uploadAndVerifyPixelsToLayerChecked: vi.fn(() => true),
      uploadMaskDataTopDown: () => undefined,
      disposeLayerResource: vi.fn(),
      invalidate: () => undefined,
    };
    const captureSnapshot = vi.fn(async (): Promise<snapshots.AuthoritativeSavedProjectDocumentSnapshot> => ({
      tileDocumentId: String(crypto.randomUUID()),
      estimatedBytes: 1000,
      fidelity: 'editable',
    }));

    const ports = createProjectMethodLibraryPorts({
      database: s.database,
      readSource: s.publication.readSource,
      getProject: id => loadProject(id),
      withPhoto: async (_projectId, _refId, run) => run({
        document: useEditorStore.getState().document!,
        renderer,
        assertActive: () => true,
        captureSnapshot,
        captureThumbnail: async () => null,
      }),
      openPhotoHistory: () => ({ document: useEditorStore.getState().document!, history: useEditorStore.getState().history }),
      onProjectChanged: vi.fn(),
      cloudBackupEnabled: () => false,
    });

    // Keep the folder-linked photo: archives original pixels as snapshot version and moves link to originalFolder.
    expect(await keepProjectMethodResults('method-job', [0], ports)).toEqual(['kept']);
    const keptItem = (await s.database.loadItemWithJob('method-job', 0)).item!;
    const keptJournal = keptItem.methodKeep!;
    expect(keptJournal.state).toBe('kept');

    // Simulate the state when the folder file disappeared after Keep, Undo restored the archived original
    // snapshot into the Library (keeping originalFolder), and the tab closed before the Jobs DB settled
    // `undo-intent` -> `undone` (the exact crash window `reconcileProjectMethodUndo` exists to recover).
    const keptProject = (await loadProject(s.project.id))!;
    const keptRow = keptProject.documents[0]!;
    const archived = keptRow.versions!.at(-1)!;
    const undoIntent = { ...keptJournal, state: 'undo-intent' as const };
    expect(
      (await s.database.writeMethodKeepJournal('method-job', 0, keptJournal, undoIntent)).status,
    ).toBe('updated');
    await saveProject({
      ...keptProject,
      updatedAt: keptProject.updatedAt + 1,
      documents: keptProject.documents.map((doc, idx) => idx !== 0 ? doc : {
        ...doc,
        source: { kind: 'snapshot', tileDocumentId: archived.tileDocumentId, fidelity: 'editable' },
        storageBytes: archived.estimatedBytes,
        revisionAtAdd: archived.revisionAtSave,
        versions: [],
      }),
    });

    const itemToReconcile = (await s.database.loadItemWithJob('method-job', 0)).item!;
    expect(itemToReconcile.methodKeep?.state).toBe('undo-intent');

    const settled = await reconcileProjectMethodUndo('method-job', itemToReconcile, {
      database: s.database,
      getProject: id => loadProject(id),
    });
    expect(settled).toBe('undone');
  });
});

describe('Keep malformed ordinal edge cases', () => {
  it('rejects empty, duplicate, and negative ordinals in keepProjectMethodResults without publishing', async () => {
    const { saveProvenProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
    const s = await tenPhotoKeepProject(saveProvenProjectMethod);
    const v1 = await sampleTestVersion();
    await s.save(v1);
    await s.run('run-edges', v1, [0, 1]);

    expect(await keepProjectMethodResults('run-edges', [], s.ports)).toEqual(['unavailable']);
    expect(await keepProjectMethodResults('run-edges', [0, 0], s.ports)).toEqual(['unavailable']);
    expect(await keepProjectMethodResults('run-edges', [-1], s.ports)).toEqual(['unavailable']);
    expect(s.publication.publish).not.toHaveBeenCalled();
  });
});
