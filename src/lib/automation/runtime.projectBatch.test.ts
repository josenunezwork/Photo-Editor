import { describe, expect, it } from 'vitest';

import {
  materializeProjectDocuments,
  runAutomationProjectBatch,
  type AutomationRuntime,
  type ProjectDocumentMaterializationDeps,
} from './runtime';
import type { AutomationRecipe } from './recipes';
import type { LibraryDocumentRef } from '@/lib/library/types';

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
      openImageFile: async (file) => {
        calls.push('open:' + file.name);
      },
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

  it('throws when the project has no documents', async () => {
    await expect(
      runAutomationProjectBatch(RECIPE, [], makeRuntime([]), {}),
    ).rejects.toThrow(/no documents/);
  });
});
