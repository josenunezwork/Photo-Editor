import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as parameterCandidates from '@/lib/automation/project/parameterCandidates';
import { AutomationExecutionGate, type AutomationLockManager } from '@/lib/automation/recipe/executionGate';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { createActiveLayerOpacityCandidateSession } from './parameterCandidateCoordinator';

function documentFixture() {
  const layer = createRasterLayer({ id: 'candidate-layer', name: 'Candidate', width: 20, height: 20 });
  const document = createDocument({ id: 'candidate-document', name: 'Candidate', width: 20, height: 20, layers: [layer], activeLayerId: layer.id });
  document.revision = 4;
  return document;
}

function runtime(options: { readonly failSnapshotAt?: number } = {}) {
  let generation = 7;
  let branches = 0;
  let restores = 0;
  let snapshots = 0;
  let held = 0;
  const gate = {
    runExclusive: async <T>(work: () => Promise<T> | T) => {
      held += 1;
      try { return await work(); } finally { held -= 1; }
    },
  };
  return {
    actions: {
      snapshotComposite: async () => {
        snapshots += 1;
        if (options.failSnapshotAt === snapshots) throw new Error('capture failed');
        const current = useEditorStore.getState().document;
        if (!current) return null;
        return { blob: new Blob([new Uint8Array([snapshots])], { type: 'image/png' }), dataUrl: '', height: 16, sourceHeight: 20, sourceWidth: 20, width: 16 };
      },
      withRevertedDocumentState: async <T>(work: (lease: never) => Promise<T>) => {
        branches += 1;
        const source = useEditorStore.getState().document;
        const history = useEditorStore.getState().history;
        try { return await work(undefined as never); } finally {
          useEditorStore.setState({ document: source, history });
          restores += 1;
        }
      },
    },
    gate,
    readGeneration: () => generation,
    held: () => held,
    branches: () => branches,
    restores: () => restores,
    snapshots: () => snapshots,
    makeStale: () => { generation += 1; },
  };
}

beforeEach(() => useEditorStore.getState().setDocument(null));
afterEach(() => vi.restoreAllMocks());

describe('parameter candidate coordinator', () => {
  it('renders 2–6 transient local previews under one gate and does not mutate before Apply Selected', async () => {
    const source = documentFixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime();
    const session = await createActiveLayerOpacityCandidateSession(subject, { values: [0.4, 0.6, 0.8, 1] });

    expect(subject.held()).toBe(0);
    expect(subject.branches()).toBe(4);
    expect(subject.restores()).toBe(4);
    expect(subject.snapshots()).toBe(4);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().document?.layers[0]?.opacity).toBe(1);
    expect(session.previews).toHaveLength(4);
    expect(session.previews.every((preview) => preview.bytes.byteLength === 1)).toBe(true);

    const applied = await session.applySelected(1);
    expect(applied).toEqual({ code: 'applied', opacity: 0.6, revisionAfter: 5 });
    expect(useEditorStore.getState().document?.layers[0]?.opacity).toBe(0.6);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('fails closed when the original document generation is stale before a human selection is consumed', async () => {
    const source = documentFixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime();
    const session = await createActiveLayerOpacityCandidateSession(subject, { values: [0.4, 0.8] });
    subject.makeStale();

    await expect(session.applySelected(0)).resolves.toEqual({ code: 'selection-stale' });
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('consumes a current-value choice without changing the document or history', async () => {
    const source = documentFixture();
    useEditorStore.getState().setDocument(source);
    const history = useEditorStore.getState().history;
    const subject = runtime();
    const session = await createActiveLayerOpacityCandidateSession(subject, { values: [0.4, 1] });

    expect(session.contactSheet.previews[1]?.value).toBe(1);
    await expect(session.applySelected(1)).resolves.toEqual({ code: 'no-op' });
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().document?.layers[0]?.opacity).toBe(1);
    expect(useEditorStore.getState().history).toBe(history);
    expect(history.undoStack).toHaveLength(0);
    await expect(session.applySelected(0)).resolves.toEqual({ code: 'selection-stale' });
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history).toBe(history);
    expect(subject.held()).toBe(0);
  });

  it('reports an uncertain publication as commit-failed while retaining the edit and Undo', async () => {
    const source = documentFixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime();
    const session = await createActiveLayerOpacityCandidateSession(subject, { values: [0.4, 1] });
    const commit = useEditorStore.getState().commitDocumentChange;
    let publicationCalls = 0;
    useEditorStore.setState({
      commitDocumentChange: (...args: Parameters<typeof commit>) => {
        publicationCalls += 1;
        commit(...args);
        throw new Error('publication witness unavailable');
      },
    });
    try {
      await expect(session.applySelected(0)).resolves.toEqual({ code: 'commit-failed' });
      expect(publicationCalls).toBe(1);
      expect(useEditorStore.getState().document).not.toBe(source);
      expect(useEditorStore.getState().document?.layers[0]?.opacity).toBe(0.4);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      await expect(session.applySelected(1)).resolves.toEqual({ code: 'selection-stale' });
      expect(publicationCalls).toBe(1);
      expect(useEditorStore.getState().document?.layers[0]?.opacity).toBe(0.4);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(subject.held()).toBe(0);
    } finally {
      useEditorStore.setState({ commitDocumentChange: commit });
    }
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(source);
  });

  it.each(['before-entry', 'after-callback'] as const)(
    'settles a held %s lock rejection and retires the spent selection',
    async (phase) => {
      const source = documentFixture();
      useEditorStore.getState().setDocument(source);
      const history = useEditorStore.getState().history;
      const subject = runtime();
      const renderSpy = vi.spyOn(parameterCandidates, 'renderParameterCandidates');
      let requests = 0;
      let applicationCallbacks = 0;
      let releaseApplication: () => void = () => undefined;
      const applicationRelease = new Promise<void>((resolve) => {
        releaseApplication = resolve;
      });
      let announceApplicationRequest: () => void = () => undefined;
      const applicationRequested = new Promise<void>((resolve) => {
        announceApplicationRequest = resolve;
      });
      const lockManager: AutomationLockManager = {
        request: async <T>(
          _name: string,
          _options: { mode: 'exclusive'; signal?: AbortSignal },
          callback: () => Promise<T> | T,
        ): Promise<T> => {
          requests += 1;
          if (requests === 1) return callback();
          if (phase === 'after-callback') {
            applicationCallbacks += 1;
            await callback();
          }
          announceApplicationRequest();
          await applicationRelease;
          throw new Error('application lock request rejected');
        },
      };
      const gate = new AutomationExecutionGate({ lockManager });
      const session = await createActiveLayerOpacityCandidateSession(
        { ...subject, gate },
        { values: [0.4, 1] },
      );
      expect(renderSpy).toHaveBeenCalledOnce();
      const renderedResult = renderSpy.mock.results[0];
      if (!renderedResult || renderedResult.type !== 'return') {
        throw new Error('Candidate generation did not return its real result.');
      }
      const rendered = await renderedResult.value;
      expect(parameterCandidates.readParameterCandidatePreviewBytes(
        rendered.selectionToken, 0,
      )).toEqual(new Uint8Array([1]));
      expect(subject.branches()).toBe(2);
      expect(subject.restores()).toBe(2);
      expect(useEditorStore.getState().document).toBe(source);
      expect(useEditorStore.getState().history).toBe(history);
      let settled = false;
      const application = session.applySelected(0).then((result) => {
        settled = true;
        return result;
      });
      try {
        await applicationRequested;
        expect(settled).toBe(false);
        expect(requests).toBe(2);
        expect(applicationCallbacks).toBe(phase === 'before-entry' ? 0 : 1);
        if (phase === 'before-entry') {
          expect(parameterCandidates.readParameterCandidatePreviewBytes(
            rendered.selectionToken, 0,
          )).toEqual(new Uint8Array([1]));
          expect(useEditorStore.getState().document).toBe(source);
          expect(useEditorStore.getState().history).toBe(history);
          expect(history.undoStack).toHaveLength(0);
        } else {
          expect(useEditorStore.getState().document?.layers[0]?.opacity).toBe(0.4);
          expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
        }
        releaseApplication();
        await expect(application).resolves.toEqual({ code: 'commit-failed' });
        expect(parameterCandidates.readParameterCandidatePreviewBytes(
          rendered.selectionToken, 0,
        )).toBeNull();
        expect(parameterCandidates.revokeParameterCandidateSelection(
          rendered.selectionToken,
        )).toBe(false);
        await expect(session.applySelected(1)).resolves.toEqual({ code: 'selection-stale' });
        session.discard();
        expect(requests).toBe(2);
        expect(applicationCallbacks).toBe(phase === 'before-entry' ? 0 : 1);
        if (phase === 'before-entry') {
          expect(useEditorStore.getState().document).toBe(source);
          expect(useEditorStore.getState().history).toBe(history);
        } else {
          expect(useEditorStore.getState().document).not.toBe(source);
          expect(useEditorStore.getState().document?.layers[0]?.opacity).toBe(0.4);
          expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
          useEditorStore.getState().undo();
          expect(useEditorStore.getState().document).toBe(source);
        }
      } finally {
        releaseApplication();
        await application.catch(() => undefined);
        parameterCandidates.revokeParameterCandidateSelection(rendered.selectionToken);
      }
    },
  );

  it('restores every disposable branch when capture fails and never leaves a usable session', async () => {
    const source = documentFixture();
    useEditorStore.getState().setDocument(source);
    const subject = runtime({ failSnapshotAt: 2 });

    await expect(createActiveLayerOpacityCandidateSession(subject, { values: [0.4, 0.8] })).rejects.toThrow('capture failed');
    expect(subject.branches()).toBe(2);
    expect(subject.restores()).toBe(2);
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
