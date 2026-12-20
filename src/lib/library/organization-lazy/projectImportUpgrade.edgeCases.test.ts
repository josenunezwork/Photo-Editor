import { describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ProjectMutationResult } from '@/lib/library/libraryDb';
import { replaceProjectImportUpgrades, undoProjectImportUpgrades, type ImportUpgradeActionPorts } from './projectImportUpgradeActions';
import { findImportUpgradeMatches, normalizePhotoUpgradeStem } from './projectImportUpgradeMatch';

function makeSnapshotRef(
  id: string,
  title: string,
  width: number,
  height: number,
  tileDocumentId: string,
): LibraryDocumentRef {
  return {
    id,
    title,
    width,
    height,
    layerCount: 1,
    thumbnail: 'data:image/png;base64,AA==',
    source: { kind: 'snapshot', tileDocumentId, fidelity: 'editable' },
    addedAt: 1_000,
    revisionAtAdd: 1,
    storageBytes: 1_024,
  };
}

function makeFolderRef(
  id: string,
  title: string,
  path: string,
  width: number,
  height: number,
): LibraryDocumentRef {
  return {
    id,
    title,
    width,
    height,
    layerCount: 1,
    thumbnail: 'data:image/png;base64,AA==',
    source: { kind: 'folder', grantId: '0123456789abcdef0123456789abcdef', path },
    addedAt: 1_000,
  };
}

function makeInMemoryPorts(initial: LibraryProject): {
  readonly current: () => LibraryProject;
  readonly ports: ImportUpgradeActionPorts;
} {
  let stored = structuredClone(initial);
  const ports: ImportUpgradeActionPorts = {
    loadProject: async (projectId) => (projectId === stored.id ? structuredClone(stored) : null),
    mutateTileReferences: async (projectId, mutate, _reason, _now, _guard, _expected, onCommit): Promise<ProjectMutationResult> => {
      if (projectId !== stored.id) return { status: 'missing' };
      const next = mutate(structuredClone(stored));
      if (!next) return { status: 'no-op', project: structuredClone(stored) };
      stored = structuredClone(next);
      onCommit?.(true);
      return { status: 'changed', project: structuredClone(stored) };
    },
    withPhotoWrite: async (_projectId, _docId, work) => work(),
    isPhotoOpenInCurrentTab: () => false,
    isCloudBacked: () => false,
    verifySnapshotExists: async () => true,
    resolveThumbnailDataUrl: async (value) => value,
    onProjectCommitted: (project) => { stored = structuredClone(project); },
    now: () => 2_000,
    pause: async () => undefined,
  };
  return { current: () => stored, ports };
}

describe('project import upgrade — real defects exposed by edge cases', () => {
  // DEFECT (projectImportUpgradeMatch.ts:255 + projectImportUpgradeActions.ts:288-291):
  // `findImportUpgradeMatches` pairs desktop folder-linked photos (`source.kind === 'folder'`) with
  // `defaultSelected: true`, so the Import Results banner offers "Replace N matching photos". When
  // the user clicks Replace, `replaceProjectImportUpgrades` unconditionally refuses every folder-
  // linked pair with `COPY.refusal.changed` ("Photo changed before replacing"), even though nothing
  // changed. Either the matcher must not offer folder-linked pairs or the action must replace them.
  it.fails('never offers a default-selected folder-linked upgrade pair that replaceProjectImportUpgrades refuses as "changed"', async () => {
    const existing = makeFolderRef('ex-1', 'SKU-4001', 'shoot/SKU-4001.jpg', 400, 400);
    const incoming = makeSnapshotRef('in-1', 'SKU-4001', 1600, 1600, 'tile-in-1');
    const project: LibraryProject = {
      id: 'proj-folder',
      name: 'Desktop folder project',
      createdAt: 100,
      updatedAt: 100,
      documents: [existing, incoming],
    };

    const pairs = await findImportUpgradeMatches({
      documents: project.documents,
      priorDocumentIds: new Set([existing.id]),
      written: [{ id: incoming.id, fileName: 'SKU-4001.jpg' }],
      evaluateVisualMismatches: async (candidates) => new Map(candidates.map((pair) => [pair.existingId, false])),
    });

    if (pairs.length > 0) {
      const { ports } = makeInMemoryPorts(project);
      const outcome = await replaceProjectImportUpgrades({
        projectId: project.id,
        projectCreatedAt: project.createdAt,
        pairs,
      }, ports);
      expect(outcome.replacedCount).toBe(pairs.length);
      expect(outcome.skipped).toEqual([]);
    }
  });

  // DEFECT (projectImportUpgradeMatch.ts:86):
  // `normalizePhotoUpgradeStem` rejects every filename without an ASCII `[a-z0-9]` character
  // (`if (stem.length < 2 || !/[a-z0-9]/u.test(stem)) return null`), so non-Latin Unicode product
  // names (Japanese, Cyrillic, Korean, Greek, Arabic) can never match for import upgrade.
  it.fails('matches non-Latin Unicode product filenames for import upgrade', async () => {
    expect(normalizePhotoUpgradeStem('商品正面.jpg')).toBe('商品正面');
    expect(normalizePhotoUpgradeStem('фотография.png')).toBe('фотография');
    expect(normalizePhotoUpgradeStem('사진.webp')).toBe('사진');

    const existing = makeSnapshotRef('ex-cjk', '商品正面', 500, 500, 'tile-ex-cjk');
    const incoming = makeSnapshotRef('in-cjk', '商品正面', 2000, 2000, 'tile-in-cjk');
    const pairs = await findImportUpgradeMatches({
      documents: [existing, incoming],
      priorDocumentIds: new Set([existing.id]),
      written: [{ id: incoming.id, fileName: '商品正面.jpg' }],
      evaluateVisualMismatches: async (candidates) => new Map(candidates.map((pair) => [pair.existingId, false])),
    });

    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.existingId).toBe('ex-cjk');
    expect(pairs[0]!.incomingId).toBe('in-cjk');
  });
});

describe('project import upgrade — stop midway, second replace, and partial Undo', () => {
  it('stops midway on AbortSignal, leaves remaining pairs untouched, and Undo restores replaced pairs in original order', async () => {
    const ex1 = makeSnapshotRef('ex-1', 'SKU-100', 400, 400, 'tile-ex-1');
    const ex2 = makeSnapshotRef('ex-2', 'SKU-200', 400, 400, 'tile-ex-2');
    const in1 = makeSnapshotRef('in-1', 'SKU-100', 1600, 1600, 'tile-in-1');
    const in2 = makeSnapshotRef('in-2', 'SKU-200', 1600, 1600, 'tile-in-2');
    const initial: LibraryProject = {
      id: 'proj-1',
      name: 'Shop',
      createdAt: 100,
      updatedAt: 100,
      documents: [ex1, ex2, in1, in2],
    };

    const pairs = await findImportUpgradeMatches({
      documents: initial.documents,
      priorDocumentIds: new Set([ex1.id, ex2.id]),
      written: [{ id: in1.id, fileName: 'SKU-100.jpg' }, { id: in2.id, fileName: 'SKU-200.jpg' }],
      evaluateVisualMismatches: async (candidates) => new Map(candidates.map((pair) => [pair.existingId, false])),
    });
    expect(pairs).toHaveLength(2);

    const controller = new AbortController();
    const { current, ports } = makeInMemoryPorts(initial);
    const replaced = await replaceProjectImportUpgrades({
      projectId: initial.id,
      projectCreatedAt: initial.createdAt,
      pairs,
      signal: controller.signal,
      onProgress: (done) => {
        if (done === 1) controller.abort();
      },
    }, ports);

    expect(replaced.stopped).toBe(true);
    expect(replaced.replacedCount).toBe(1);
    expect(replaced.undoReceipt).not.toBeNull();
    // ex-1 upgraded and in-1 removed; ex-2 and in-2 untouched.
    expect(current().documents.map((d) => d.id)).toEqual(['ex-1', 'ex-2', 'in-2']);
    expect(current().documents[0]!.width).toBe(1600);

    const undone = await undoProjectImportUpgrades(replaced.undoReceipt!, ports);
    expect(undone.status).toBe('undone');
    if (undone.status === 'undone') {
      expect(undone.restoredCount).toBe(1);
      expect(undone.remainingReceipt).toBeNull();
    }
    expect(current().documents.map((d) => d.id)).toEqual(['ex-1', 'ex-2', 'in-1', 'in-2']);
    expect(current().documents[0]!.width).toBe(400);
    expect(current().documents[0]!.source).toEqual(ex1.source);
  });

  it('supports a second upgrade replace on the same photo and Undo restores the first upgraded state and epoch', async () => {
    const ex = makeSnapshotRef('ex-1', 'SKU-500', 400, 400, 'tile-v0');
    const in1 = makeSnapshotRef('in-1', 'SKU-500', 1000, 1000, 'tile-v1');
    const initial: LibraryProject = {
      id: 'proj-1',
      name: 'Shop',
      createdAt: 100,
      updatedAt: 100,
      documents: [ex, in1],
    };
    const { current, ports } = makeInMemoryPorts(initial);

    // First upgrade: 400 -> 1000
    const pairs1 = await findImportUpgradeMatches({
      documents: current().documents,
      priorDocumentIds: new Set([ex.id]),
      written: [{ id: in1.id, fileName: 'SKU-500.jpg' }],
      evaluateVisualMismatches: async (c) => new Map(c.map((p) => [p.existingId, false])),
    });
    const run1 = await replaceProjectImportUpgrades({
      projectId: initial.id,
      projectCreatedAt: initial.createdAt,
      pairs: pairs1,
    }, ports);
    expect(run1.replacedCount).toBe(1);

    // Second import arrives at 2400x2400 and upgrades the already-upgraded photo.
    const in2 = makeSnapshotRef('in-2', 'SKU-500', 2400, 2400, 'tile-v2');
    const withSecondIncoming: LibraryProject = {
      ...current(),
      updatedAt: current().updatedAt + 1,
      documents: [...current().documents, in2],
    };
    ports.onProjectCommitted?.(withSecondIncoming);

    const pairs2 = await findImportUpgradeMatches({
      documents: current().documents,
      priorDocumentIds: new Set([ex.id]),
      written: [{ id: in2.id, fileName: 'SKU-500.jpg' }],
      evaluateVisualMismatches: async (c) => new Map(c.map((p) => [p.existingId, false])),
    });
    expect(pairs2).toHaveLength(1);
    expect(pairs2[0]!.hasEdits).toBe(false);

    const run2 = await replaceProjectImportUpgrades({
      projectId: initial.id,
      projectCreatedAt: initial.createdAt,
      pairs: pairs2,
    }, ports);
    expect(run2.replacedCount).toBe(1);
    expect(current().documents[0]!.width).toBe(2400);
    expect(current().documents[0]!.versions).toHaveLength(2);

    // Undo the second upgrade: head returns to 1000x1000 (tile-v1) with 1 version (tile-v0), and in-2 returns.
    const undone = await undoProjectImportUpgrades(run2.undoReceipt!, ports);
    expect(undone.status).toBe('undone');
    expect(current().documents.map((d) => d.id)).toEqual(['ex-1', 'in-2']);
    expect(current().documents[0]!.width).toBe(1000);
    expect(current().documents[0]!.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'tile-v1' });
    expect(current().documents[0]!.versions).toHaveLength(1);
  });

  it('undoes untouched replacements while skipping and naming a photo edited after replace', async () => {
    const ex1 = makeSnapshotRef('ex-1', 'Alpha-10', 400, 400, 'tile-ex-1');
    const ex2 = makeSnapshotRef('ex-2', 'Beta-20', 400, 400, 'tile-ex-2');
    const in1 = makeSnapshotRef('in-1', 'Alpha-10', 1200, 1200, 'tile-in-1');
    const in2 = makeSnapshotRef('in-2', 'Beta-20', 1200, 1200, 'tile-in-2');
    const initial: LibraryProject = {
      id: 'proj-1',
      name: 'Shop',
      createdAt: 100,
      updatedAt: 100,
      documents: [ex1, ex2, in1, in2],
    };
    const { current, ports } = makeInMemoryPorts(initial);
    const pairs = await findImportUpgradeMatches({
      documents: initial.documents,
      priorDocumentIds: new Set([ex1.id, ex2.id]),
      written: [{ id: in1.id, fileName: 'Alpha-10.jpg' }, { id: in2.id, fileName: 'Beta-20.jpg' }],
      evaluateVisualMismatches: async (c) => new Map(c.map((p) => [p.existingId, false])),
    });
    const replaced = await replaceProjectImportUpgrades({
      projectId: initial.id,
      projectCreatedAt: initial.createdAt,
      pairs,
    }, ports);
    expect(replaced.replacedCount).toBe(2);

    // User edits Alpha-10 (new tileDocumentId) before clicking Undo.
    const editedProject: LibraryProject = {
      ...current(),
      documents: current().documents.map((doc) => (
        doc.id === 'ex-1'
          ? { ...doc, source: { kind: 'snapshot', tileDocumentId: 'tile-user-edit' }, revisionAtAdd: 2 }
          : doc
      )),
    };
    ports.onProjectCommitted?.(editedProject);

    const undone = await undoProjectImportUpgrades(replaced.undoReceipt!, ports);
    expect(undone.status).toBe('undone');
    if (undone.status === 'undone') {
      expect(undone.restoredCount).toBe(1);
      expect(undone.skippedTitles).toEqual(['Alpha-10']);
      expect(undone.openTitles).toEqual([]);
      expect(undone.remainingReceipt).toBeNull();
    }
    expect(current().documents.find((d) => d.id === 'ex-1')!.source).toMatchObject({ tileDocumentId: 'tile-user-edit' });
    expect(current().documents.find((d) => d.id === 'ex-2')!.source).toMatchObject({ tileDocumentId: 'tile-ex-2' });
    expect(current().documents.some((d) => d.id === 'in-2')).toBe(true);
    expect(current().documents.some((d) => d.id === 'in-1')).toBe(false);
    vi.restoreAllMocks();
  });
});
