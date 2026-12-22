import { describe, expect, it } from 'vitest';

import {
  materializeProjectDocuments,
  runAutomationProjectBatch,
  runAutomationProjectBatchWhileExclusive,
  type AutomationRuntime,
  type ProjectDocumentMaterializationDeps,
} from './runtime';
import type { AutomationRecipe } from './recipeTypes';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/lookPresetSnapshots';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { captureSourceFileContentWitness } from '@/lib/automation/core/sourceFileWitness';

const TEST_MUTATION_AUTHORITY = Object.freeze({
  assertActive: () => undefined,
  isolationToken: Object.freeze({}) as never,
});

function handleRef(id: string, title: string, granted = true): LibraryDocumentRef {
  const file = new File(['handle-bytes:' + id], title, { type: 'image/png' });
  const handle = {
    kind: 'file' as const,
    name: title,
    getFile: async () => file,
    queryPermission: async () => (granted ? 'granted' : 'prompt'),
    requestPermission: async () => (granted ? 'granted' : 'denied'),
  } as unknown as FileSystemFileHandle;

  return {
    id,
    title,
    width: 10,
    height: 10,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'handle', handle },
    addedAt: 0,
  };
}

function snapshotRef(id: string, title: string): LibraryDocumentRef {
  return {
    id,
    title,
    width: 10,
    height: 10,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: 'tile-' + id },
    addedAt: 0,
  };
}

function snapshotDeps(available: Set<string>): ProjectDocumentMaterializationDeps {
  return {
    loadSnapshotFile: async (ref) => (
      available.has(ref.id) ? new File(['snapshot-bytes:' + ref.id], ref.title, { type: 'image/png' }) : null
    ),
  };
}

function makeRuntime(calls: string[]): AutomationRuntime {
  return {
    actions: {
      exportComposite: async (request) => {
        calls.push('export:' + request.fileName);
      },
      fitToWindow: () => calls.push('fit'),
      withTransientImageDocument: async (file, callback) => {
        calls.push('open:' + file.name);
        return callback({
          assertActive: () => undefined,
          documentId: 'document-' + file.name,
          leaseId: 'lease-' + file.name,
          mutationAuthority: TEST_MUTATION_AUTHORITY,
          sourceDocumentId: 'source-document',
          sourceTabId: 'source-tab',
          tabId: 'tab-' + file.name,
        });
      },
      withRevertedDocumentState: async (callback) => callback({
        assertActive: () => undefined,
        documentId: 'source-document',
        leaseId: 'variant-lease',
        sourceDocumentId: 'source-document',
        sourceTabId: 'source-tab',
        tabId: 'source-tab',
      }),
      resizeCanvas: () => { calls.push('resize'); },
      showToast: () => undefined,
    },
    editor: {
      addTextLayer: () => undefined,
      applyLayerStylePreset: () => undefined,
      applyLookPreset: (presetId) => calls.push('look:' + presetId),
      applyTextStylePreset: () => undefined,
      getDocumentName: () => 'Doc.png',
      hasDocument: () => true,
      setBackgroundColor: () => undefined,
      setForegroundColor: () => undefined,
    },
  };
}

const RECIPE: AutomationRecipe = {
  id: 'project-batch-look',
  name: 'Project Batch Look',
  description: 'Apply a look to every project document.',
  loop: 'product-cleanup',
  tags: ['test'],
  steps: [{ type: 'apply-look-preset', presetId: 'cinematic-teal' }, { type: 'export', export: { format: 'png', fileSuffix: 'edited' } }],
};

describe('project document materialization', () => {
  it('materializes handle and snapshot refs in project document order', async () => {
    const documents = [handleRef('a', 'first.png'), snapshotRef('b', 'second.png'), handleRef('c', 'third.png')];

    const materialization = await materializeProjectDocuments(documents, snapshotDeps(new Set(['b'])));

    expect(materialization.errors).toEqual([]);
    expect(materialization.files.map((file) => file.name)).toEqual(['first.png', 'second.png', 'third.png']);
  });

  it('collects a per-ref error when a handle is not re-granted, keeping the rest', async () => {
    const documents = [handleRef('a', 'first.png'), handleRef('b', 'blocked.png', false), handleRef('c', 'third.png')];

    const materialization = await materializeProjectDocuments(documents);

    expect(materialization.files.map((file) => file.name)).toEqual(['first.png', 'third.png']);
    expect(materialization.errors).toHaveLength(1);
    expect(materialization.errors[0]).toMatchObject({ documentId: 'b', title: 'blocked.png' });
    expect(materialization.errors[0]?.message).toContain('permission');
  });

  it('collects a per-ref error when a snapshot cannot be reconstructed', async () => {
    const documents = [snapshotRef('a', 'kept.png'), snapshotRef('b', 'evicted.png')];

    const materialization = await materializeProjectDocuments(documents, snapshotDeps(new Set(['a'])));

    expect(materialization.files.map((file) => file.name)).toEqual(['kept.png']);
    expect(materialization.errors).toHaveLength(1);
    expect(materialization.errors[0]).toMatchObject({ documentId: 'b', title: 'evicted.png' });
  });

  it('collects a per-ref error when getFile throws', async () => {
    const throwingHandle = {
      kind: 'file' as const,
      name: 'broken.png',
      getFile: async () => {
        throw new Error('handle gone');
      },
      queryPermission: async () => 'granted',
    } as unknown as FileSystemFileHandle;
    const documents: LibraryDocumentRef[] = [
      { id: 'a', title: 'broken.png', width: 1, height: 1, layerCount: 1, thumbnail: null, source: { kind: 'handle', handle: throwingHandle }, addedAt: 0 },
    ];

    const materialization = await materializeProjectDocuments(documents);

    expect(materialization.files).toEqual([]);
    expect(materialization.errors[0]?.message).toContain('handle gone');
  });

  it('skips a changed durable handle before it can enter the batch input', async () => {
    const document = handleRef('a', 'original.png');
    const materialization = await materializeProjectDocuments([document], {
      handleWitnesses: { a: { kind: 'file-metadata-v1', byteLength: 999, lastModified: 0 } },
      requireHandleWitness: true,
    });
    expect(materialization.files).toEqual([]);
    expect(materialization.errors[0]).toMatchObject({ documentId: 'a' });
    expect(materialization.errors[0]?.message).toMatch(/changed after/i);
  });

  it('rejects a same-size, same-mtime durable handle replacement before it can enter the batch input', async () => {
    const replacement = new File(['bbbb'], 'original.png', { lastModified: 42 });
    const document: LibraryDocumentRef = {
      ...handleRef('a', 'original.png'),
      source: { kind: 'handle', handle: { getFile: async () => replacement } as unknown as FileSystemFileHandle },
    };
    const materialization = await materializeProjectDocuments([document], {
      handleWitnesses: { a: await captureSourceFileContentWitness(new File(['aaaa'], 'original.png', { lastModified: 42 })) },
      requireHandleWitness: true,
    });
    expect(materialization.files).toEqual([]);
    expect(materialization.errors[0]?.message).toMatch(/changed after/i);
  });

  it('fails closed for a metadata-only legacy durable handle witness', async () => {
    const document = handleRef('a', 'original.png');
    const file = await (document.source.kind === 'handle' ? document.source.handle.getFile() : Promise.reject(new Error('expected handle')));
    const materialization = await materializeProjectDocuments([document], {
      handleWitnesses: { a: { kind: 'file-metadata-v1', byteLength: file.size, lastModified: file.lastModified } },
      requireHandleWitness: true,
    });
    expect(materialization.files).toEqual([]);
    expect(materialization.errors[0]?.message).toMatch(/changed after/i);
  });

  it('fails closed for a legacy durable handle without a witness', async () => {
    const materialization = await materializeProjectDocuments([handleRef('a', 'original.png')], { requireHandleWitness: true });
    expect(materialization.files).toEqual([]);
    expect(materialization.errors[0]?.message).toMatch(/changed after/i);
  });
});

describe('runAutomationProjectBatch', () => {
  it('opens each materialized file and runs the recipe over it', async () => {
    const calls: string[] = [];
    const documents = [handleRef('a', 'first.png'), snapshotRef('b', 'second.png')];

    const { result, materialization } = await runAutomationProjectBatch(
      RECIPE,
      documents,
      makeRuntime(calls),
      {},
      snapshotDeps(new Set(['b'])),
    );

    expect(calls).toEqual(['open:first.png', 'look:cinematic-teal', 'export:Doc-edited.png', 'open:second.png', 'look:cinematic-teal', 'export:Doc-edited.png']);
    expect(result.processedFileCount).toBe(2);
    expect(result.files.map((file) => file.name)).toEqual(['first.png', 'second.png']);
    expect(materialization.errors).toEqual([]);
  });

  it('applies a captured look definition instead of resolving a live preset ID after preflight', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    const captured = captureLookPresetSnapshotV1({ id: 'cinematic-teal', label: 'Reviewed Teal', nodes: [{ type: 'brightness-contrast' as const, params: { contrast: 0.25 } }] });
    runtime.editor.applyCapturedLookPreset = (preset) => calls.push(`captured:${preset.label}:${preset.nodes[0]?.type}`);
    runtime.editor.applyLookPreset = () => calls.push('live-id-lookup');

    await runAutomationProjectBatch(
      RECIPE,
      [snapshotRef('a', 'first.png')],
      runtime,
      {},
      snapshotDeps(new Set(['a'])),
      undefined,
      undefined,
      undefined,
      [captured],
    );

    expect(calls).toEqual(['open:first.png', 'captured:Reviewed Teal:brightness-contrast', 'export:Doc-edited.png']);
  });

  it('fails before export when a witnessed project mutation is a no-op', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    runtime.editor.getDocumentWitness = () => ({ documentId: 'project-document', revision: 4 });
    runtime.editor.applyCapturedLookPreset = (preset) => calls.push('captured:' + preset.id);

    await expect(runAutomationProjectBatch({
      ...RECIPE,
      steps: [
        { type: 'apply-look-preset', presetId: 'cinematic-teal' },
        { type: 'export', export: { fileSuffix: 'after-look', format: 'png' } },
      ],
    }, [snapshotRef('a', 'first.png')], runtime, {}, snapshotDeps(new Set(['a'])), undefined, undefined, undefined, [
      captureLookPresetSnapshotV1({ id: 'cinematic-teal', label: 'Reviewed Teal', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.25 } }] }),
    ])).rejects.toThrow(/Apply look preset did not change the editor/i);

    expect(calls).toEqual(['open:first.png', 'captured:cinematic-teal']);
  });

  it('fails before export when a project mutation swaps the active document', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    let documentId = 'project-document';
    runtime.editor.getDocumentWitness = () => ({ documentId, revision: 4 });
    runtime.editor.applyCapturedLookPreset = (preset) => {
      calls.push('captured:' + preset.id);
      documentId = 'other-document';
    };

    await expect(runAutomationProjectBatch({
      ...RECIPE,
      steps: [
        { type: 'apply-look-preset', presetId: 'cinematic-teal' },
        { type: 'export', export: { fileSuffix: 'after-look', format: 'png' } },
      ],
    }, [snapshotRef('a', 'first.png')], runtime, {}, snapshotDeps(new Set(['a'])), undefined, undefined, undefined, [
      captureLookPresetSnapshotV1({ id: 'cinematic-teal', label: 'Reviewed Teal', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.25 } }] }),
    ])).rejects.toThrow(/changed the active document/i);

    expect(calls).toEqual(['open:first.png', 'captured:cinematic-teal']);
  });

  it('fails closed when a captured project look is missing instead of resolving live state', async () => {
    const calls: string[] = [];
    await expect(runAutomationProjectBatch(RECIPE, [snapshotRef('a', 'first.png')], makeRuntime(calls), {}, snapshotDeps(new Set(['a'])), undefined, undefined, undefined, [])).rejects.toThrow(/snapshots must cover/i);
    expect(calls).toEqual([]);
  });

  it('runs over openable documents while reporting the skipped ones', async () => {
    const calls: string[] = [];
    const documents = [handleRef('a', 'first.png'), snapshotRef('b', 'evicted.png')];

    const { result, materialization } = await runAutomationProjectBatch(
      RECIPE,
      documents,
      makeRuntime(calls),
      {},
      snapshotDeps(new Set()),
    );

    expect(result.processedFileCount).toBe(1);
    expect(materialization.errors.map((error) => error.documentId)).toEqual(['b']);
  });

  it('throws with the first skip reason when nothing can be materialized', async () => {
    const documents = [snapshotRef('a', 'evicted.png')];

    await expect(
      runAutomationProjectBatch(RECIPE, documents, makeRuntime([]), {}, snapshotDeps(new Set())),
    ).rejects.toThrow(/evicted\.png/);
  });

  it('returns a zero-file durable target result before opening or mutating when its ordinary source is unavailable', async () => {
    const calls: string[] = [];

    const run = await runAutomationProjectBatchWhileExclusive(
      RECIPE,
      [snapshotRef('a', 'evicted.png')],
      makeRuntime(calls),
      {},
      snapshotDeps(new Set()),
      undefined,
      undefined,
      undefined,
      undefined,
      { allowEmptyMaterializationResult: true },
    );

    expect(run.materialization.errors).toMatchObject([{ documentId: 'a', title: 'evicted.png' }]);
    expect(run.result).toEqual({
      exportFiles: [], files: [], notes: [], processedFileCount: 0,
      recipeId: RECIPE.id, recipeName: RECIPE.name,
    });
    expect(calls).toEqual([]);
  });

  it('still aborts a required canary source before any target opens', async () => {
    const calls: string[] = [];

    await expect(runAutomationProjectBatchWhileExclusive(
      RECIPE,
      [snapshotRef('a', 'evicted-canary.png')],
      makeRuntime(calls),
      {},
      { ...snapshotDeps(new Set()), requiredDocumentIds: ['a'] },
      undefined,
      undefined,
      undefined,
      undefined,
      { allowEmptyMaterializationResult: true },
    )).rejects.toThrow(/evicted-canary\.png/);

    expect(calls).toEqual([]);
  });

  it('does not let the internal empty-result option soften an unavailable multi-target batch', async () => {
    await expect(runAutomationProjectBatchWhileExclusive(
      RECIPE,
      [snapshotRef('a', 'first-missing.png'), snapshotRef('b', 'second-missing.png')],
      makeRuntime([]),
      {},
      snapshotDeps(new Set()),
      undefined,
      undefined,
      undefined,
      undefined,
      { allowEmptyMaterializationResult: true },
    )).rejects.toThrow(/first-missing\.png/);
  });

  it('throws when the project has no documents', async () => {
    await expect(
      runAutomationProjectBatch(RECIPE, [], makeRuntime([]), {}),
    ).rejects.toThrow(/no documents/);
  });
});

// ADR 0030 — the batch runner executes a minted recipe end-to-end at the unit
// level: minted steps replay through the exact store command path against the
// (transient) editor document, then the ordinary export step runs.
describe('project batch minted-step execution (ADR 0030)', () => {
  async function seededStoreDocument() {
    const { createDocument } = await import('@/model/Document');
    const { createRasterLayer } = await import('@/model/Layer');
    const { useEditorStore } = await import('@/state/editorStore');
    const raster = createRasterLayer({ id: 'raster-batch-id', name: 'Batch raster', width: 10, height: 10 });
    const document = createDocument({ id: 'document-batch-id', name: 'Batch doc', width: 10, height: 10, layers: [raster], activeLayerId: raster.id });
    document.revision = 3;
    useEditorStore.getState().setDocument(document);
    return useEditorStore;
  }

  function mintedRecipe(tags: string[]): AutomationRecipe {
    return {
      id: 'agent-run-minted-batch-recipe',
      name: 'Reviewed Agent Run Result',
      description: 'Replay reviewed agent-run edits, then export.',
      loop: 'product-cleanup',
      tags,
      steps: [
        { type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { stdDevX: 2, stdDevY: 2 } },
        { type: 'minted-layer-property', opacityBps: 8000, blendMode: 'multiply' },
        { type: 'export', export: { fileSuffix: 'minted', format: 'png' } },
      ],
    };
  }

  function storeBackedRuntime(calls: string[], store: Awaited<ReturnType<typeof seededStoreDocument>>): AutomationRuntime {
    return {
      actions: {
        exportComposite: async (request) => {
          calls.push('export:' + request.fileName);
        },
        fitToWindow: () => calls.push('fit'),
        resizeCanvas: () => { calls.push('resize'); },
        showToast: () => undefined,
        withTransientImageDocument: async (file, callback) => {
          calls.push('open:' + file.name);
          return callback({
            assertActive: () => undefined,
            documentId: 'document-batch-id',
            leaseId: 'lease-' + file.name,
            // No live isolation session exists in this unit environment; an
            // undefined token keeps the real store's isolation gate inactive.
            mutationAuthority: Object.freeze({
              assertActive: () => undefined,
              isolationToken: undefined as never,
            }),
            sourceDocumentId: 'source-document',
            sourceTabId: 'source-tab',
            tabId: 'tab-' + file.name,
          });
        },
      },
      editor: {
        addTextLayer: () => undefined,
        applyLayerStylePreset: () => undefined,
        applyLookPreset: () => undefined,
        applyTextStylePreset: () => undefined,
        getDocumentName: () => store.getState().document?.name ?? null,
        getDocumentWitness: () => {
          const document = store.getState().document;
          return document ? { documentId: document.id, revision: document.revision } : null;
        },
        hasDocument: () => store.getState().document !== null,
        setBackgroundColor: () => undefined,
        setForegroundColor: () => undefined,
      },
    };
  }

  it('replays minted steps against the transient document, witnesses the revisions, and exports', async () => {
    const store = await seededStoreDocument();
    const calls: string[] = [];
    const result = await runAutomationProjectBatch(
      mintedRecipe(['agent-run', 'agent-run-recipe-mint-v1']),
      [snapshotRef('a', 'shoot-1.png')],
      storeBackedRuntime(calls, store),
      {},
      snapshotDeps(new Set(['a'])),
    );

    expect(calls).toEqual(['open:shoot-1.png', 'export:Batch doc-minted.png']);
    expect(result.result.processedFileCount).toBe(1);
    const steps = result.result.files[0]!.result.steps;
    expect(steps.map((step) => [step.type, step.status])).toEqual([
      ['minted-effect-add', 'ran'],
      ['minted-layer-property', 'ran'],
      ['export', 'ran'],
    ]);
    expect(steps[0]!.outcome).toMatchObject({ status: 'applied', documentRevisionBefore: 3, documentRevisionAfter: 4 });
    expect(steps[1]!.outcome).toMatchObject({ status: 'applied', documentRevisionBefore: 4, documentRevisionAfter: 5 });
    const after = store.getState().document!;
    const layer = after.layers.find((candidate) => candidate.id === after.activeLayerId)!;
    expect(layer.effects[0]!.type).toBe('gaussian-blur');
    expect(layer.opacity).toBeCloseTo(0.8);
    expect(layer.blendMode).toBe('multiply');
  });

  it('refuses to replay a minted recipe whose mint provenance tag was stripped', async () => {
    const store = await seededStoreDocument();
    const calls: string[] = [];
    await expect(
      runAutomationProjectBatch(
        mintedRecipe(['agent-run']),
        [snapshotRef('a', 'shoot-1.png')],
        storeBackedRuntime(calls, store),
        {},
        snapshotDeps(new Set(['a'])),
      ),
    ).rejects.toThrow(/agent-run-recipe-mint-v1/);
    expect(calls).not.toContain('export:Batch doc-minted.png');
  });
});
