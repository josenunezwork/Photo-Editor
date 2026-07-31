import { describe, expect, it } from 'vitest';

import {
  materializeProjectDocuments,
  runAutomationProjectBatch,
  runAutomationProjectBatchWhileExclusive,
  type AutomationRuntime,
  type ProjectDocumentMaterializationDeps,
} from './runtime';
import type { AutomationRecipe } from './recipes';
import { captureLookPresetSnapshotV1 } from '../project/lookPresetSnapshots';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { captureSourceFileContentWitness } from '../core/sourceFileWitness';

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
      resizeCanvas: () => calls.push('resize'),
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
  steps: [{ type: 'apply-look-preset', presetId: 'cinematic-teal' }],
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

    expect(calls).toEqual(['open:first.png', 'look:cinematic-teal', 'open:second.png', 'look:cinematic-teal']);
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

    expect(calls).toEqual(['open:first.png', 'captured:Reviewed Teal:brightness-contrast']);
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
