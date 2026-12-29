// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_DOCUMENT_VERSIONS,
  loadProject,
  pushProjectDocumentVersionIfCapacityV1,
  saveProject,
} from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createProjectLookExecutableRecipeV1 } from '@/lib/automation/recipe/libraryVersionOutput';
import { AUTOMATION_MINTED_RECIPE_TAG } from '@/lib/automation/recipe/recipeValidation';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';

/**
 * The recipe runner is faked so this file can COUNT mutations.
 *
 * A minted step replays through the editor store, not through the injected
 * runtime, so a fixture that only inspected the runtime would assert on
 * something the product never calls — a vacuous green. The fake records one
 * call per run and drives the real capability, and the positive control below
 * proves the counter moves when a target legitimately runs.
 */
const runnerCalls = vi.hoisted(() => ({ runs: [] as string[] }));
vi.mock('@/lib/automation/recipe/projectLookRuntime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/recipe/projectLookRuntime')>();
  return {
    ...actual,
    runProjectLookExecutableRecipeV1: vi.fn(async (
      _executable: unknown,
      _runtime: unknown,
      lease: never,
      preparation: never,
      capability: { commitPreparedHead: (input: unknown) => Promise<unknown> },
    ) => {
      runnerCalls.runs.push('ran');
      const libraryVersion = await capability.commitPreparedHead({
        document: { documentId: 'transient-doc', revision: 2 }, lease, preparation,
      });
      return { run: { steps: [] }, libraryVersion };
    }),
  };
});

import {
  executeProjectLookRolloutTargetV1,
  type ProjectLookRolloutTargetPortV1,
} from './projectLookRolloutPlan';

/*
 * CR9 § 11 — the contract this whole lane exists to keep.
 *
 * A rollout target cannot change unless a NON-EVICTING Library version that
 * preserves the pre-run head already exists for it, and no CR9 route may reach
 * the evicting primitive that would trade an old restore point for a new one.
 *
 * The three arms are killed separately here because they fail differently:
 * M1 is "we ran without a way back", M2 is "the way back is not what it
 * claims", and M3 is "somebody used the other door".
 */

const MINTED_RECIPE: AutomationRecipe = {
  id: 'agent-run-minted',
  name: 'Minted look',
  description: 'One committed edit from a reviewed local run.',
  loop: 'product-cleanup',
  tags: ['agent-run', AUTOMATION_MINTED_RECIPE_TAG],
  steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 0.35 } }],
};

async function executable() {
  const result = await createProjectLookExecutableRecipeV1(MINTED_RECIPE);
  if (result.status !== 'accepted') throw new Error(`expected acceptance, got ${result.reason}`);
  return result.executable;
}

// ── Arm M1 — version-first admission ────────────────────────────────────────

interface RecordedCalls {
  readonly opened: string[];
  readonly mutations: string[];
  readonly captures: string[];
  readonly commits: string[];
  readonly receipts: string[];
}

function harness(overrides: Partial<ProjectLookRolloutTargetPortV1> = {}) {
  runnerCalls.runs.length = 0;
  const calls: RecordedCalls = { opened: [], mutations: runnerCalls.runs, captures: [], commits: [], receipts: [] };
  const runtime = {
    actions: {
      exportComposite: vi.fn(),
      fitToWindow: vi.fn(),
      resizeCanvas: vi.fn(),
      withTransientLibrarySnapshotDocument: async <T,>(
        request: { tileDocumentId: string; title: string },
        callback: (lease: never) => Promise<T>,
      ): Promise<T> => {
        calls.opened.push(request.tileDocumentId);
        return callback({
          documentId: 'transient-doc',
          leaseId: 'lease-1',
          sourceDocumentId: null,
          sourceTabId: 'tab-0',
          tabId: 'tab-1',
          assertActive: () => undefined,
          mutationAuthority: { isolationToken: {}, assertActive: () => undefined },
        } as never);
      },
    },
    editor: {
      addTextLayer: vi.fn(),
      applyLayerStylePreset: vi.fn(),
      applyLookPreset: vi.fn(),
      applyTextStylePreset: vi.fn(),
      getDocumentName: () => 'transient',
      getDocumentWitness: () => ({ documentId: 'transient-doc', revision: calls.mutations.length }),
      hasDocument: () => true,
      setBackgroundColor: vi.fn(),
      setForegroundColor: vi.fn(),
      applyMintedRecipeStep: vi.fn(),
    },
  } as unknown as AutomationRuntime;

  const port: ProjectLookRolloutTargetPortV1 = {
    readTargetRef: () => ({ isSnapshot: true, headTileDocumentId: 'library/head-a', versionCount: 1 }),
    mintTargetRestorePoint: async () => ({ status: 'refused', reason: 'version-slots-full' }),
    commitHead: async () => {
      calls.commits.push('commit');
      return { status: 'committed', projectUpdatedAt: 2_000 };
    },
    captureEditableSnapshot: async () => {
      calls.captures.push('capture');
      return { tileDocumentId: 'library/head-edited', estimatedBytes: 10, fidelity: 'editable' as const };
    },
    createVersionId: () => 'reserved-1',
    now: () => 5_000,
    ...overrides,
  };

  return { calls, runtime, port };
}

describe('M1 — a target with no way back never runs', () => {
  it('performs zero mutation, capture, and commit calls when the reservation refuses', async () => {
    const { calls, runtime, port } = harness();
    const result = await executeProjectLookRolloutTargetV1(
      {
        executable: await executable(),
        binding: { jobId: 'job-1', ordinal: 0, projectId: 'project-1', documentRefId: 'doc-a' },
        title: 'Hero',
        expectedHeadTileDocumentId: 'library/head-a',
        expectedProjectUpdatedAt: 1_000,
        recordIntent: async (receipt) => { calls.receipts.push(receipt.state); },
        recordPrepared: async (receipt) => { calls.receipts.push(receipt.state); },
      },
      port,
      { runtime },
    );

    expect(result).toEqual({ status: 'skipped', reason: 'version-slots-full' });
    // The counted, load-bearing assertion: the look never touched the photo.
    expect(calls.mutations).toEqual([]);
    expect(calls.captures).toEqual([]);
    expect(calls.commits).toEqual([]);
    // Intent was recorded (so a crash names its own side); prepared was not.
    expect(calls.receipts).toEqual(['intent']);
  });

  it('refuses a full ref before the transient document is even hydrated', async () => {
    const { calls, runtime, port } = harness({
      readTargetRef: () => ({ isSnapshot: true, headTileDocumentId: 'library/head-a', versionCount: MAX_DOCUMENT_VERSIONS }),
    });

    const result = await executeProjectLookRolloutTargetV1(
      {
        executable: await executable(),
        binding: { jobId: 'job-1', ordinal: 0, projectId: 'project-1', documentRefId: 'doc-a' },
        title: 'Hero',
        expectedHeadTileDocumentId: 'library/head-a',
        expectedProjectUpdatedAt: 1_000,
        recordIntent: async (receipt) => { calls.receipts.push(receipt.state); },
        recordPrepared: async (receipt) => { calls.receipts.push(receipt.state); },
      },
      port,
      { runtime },
    );

    expect(result.status).toBe('skipped');
    expect(calls.opened).toEqual([]);
    expect(calls.mutations).toEqual([]);
    expect(calls.commits).toEqual([]);
    expect(calls.receipts).toEqual([]);
  });

  it('does not skip as full when pinned versions keep the unpinned count below the limit', async () => {
    const versions = Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, i) => ({
      id: `v-${i}`, tileDocumentId: `library/v-${i}`, savedAt: i + 1, estimatedBytes: 1, revisionAtSave: 1,
      ...(i < 5 ? { pinned: true } : {}),
    }));
    const { calls, runtime, port } = harness({
      readTargetRef: () => ({
        isSnapshot: true,
        headTileDocumentId: 'library/head-a',
        versionCount: MAX_DOCUMENT_VERSIONS,
        versions,
      }),
    });

    await executeProjectLookRolloutTargetV1(
      {
        executable: await executable(),
        binding: { jobId: 'job-1', ordinal: 0, projectId: 'project-1', documentRefId: 'doc-a' },
        title: 'Hero',
        expectedHeadTileDocumentId: 'library/head-a',
        expectedProjectUpdatedAt: 1_000,
        recordIntent: async (receipt) => { calls.receipts.push(receipt.state); },
        recordPrepared: async (receipt) => { calls.receipts.push(receipt.state); },
      },
      port,
      { runtime },
    );

    expect(calls.receipts).toEqual(['intent']);
  });

  it('the positive control: a granted target DOES run, capture, and commit', async () => {
    const { calls, runtime, port } = harness({
      mintTargetRestorePoint: async () => ({
        status: 'minted',
        preparation: {
          version: 1, state: 'prepared', projectId: 'project-1', documentRefId: 'doc-a',
          versionId: 'reserved-1', priorTileId: 'library/head-a',
          versionCountAfter: 2, projectUpdatedAtAfter: 1_500, preparedAt: 4_000,
        },
      }),
    });

    const result = await executeProjectLookRolloutTargetV1(
      {
        executable: await executable(),
        binding: { jobId: 'job-1', ordinal: 0, projectId: 'project-1', documentRefId: 'doc-a' },
        title: 'Hero',
        expectedHeadTileDocumentId: 'library/head-a',
        expectedProjectUpdatedAt: 1_000,
        recordIntent: async (receipt) => { calls.receipts.push(receipt.state); },
        recordPrepared: async (receipt) => { calls.receipts.push(receipt.state); },
      },
      port,
      { runtime },
    );

    expect(result.status).toBe('committed');
    expect(calls.mutations).toEqual(['ran']);
    expect(calls.captures).toEqual(['capture']);
    expect(calls.commits).toEqual(['commit']);
    // And the reservation was recorded on both sides of the mutation.
    expect(calls.receipts).toEqual(['intent', 'prepared']);
  });

  it('refuses without a snapshot lifecycle rather than flattening the source', async () => {
    const { calls, port } = harness();
    const runtimeWithoutSnapshotLease = {
      actions: { exportComposite: vi.fn(), fitToWindow: vi.fn(), resizeCanvas: vi.fn() },
      editor: { hasDocument: () => true, getDocumentName: () => 'x' },
    } as unknown as AutomationRuntime;

    const result = await executeProjectLookRolloutTargetV1(
      {
        executable: await executable(),
        binding: { jobId: 'job-1', ordinal: 0, projectId: 'project-1', documentRefId: 'doc-a' },
        title: 'Hero',
        expectedHeadTileDocumentId: 'library/head-a',
        expectedProjectUpdatedAt: 1_000,
        recordIntent: async (receipt) => { calls.receipts.push(receipt.state); },
        recordPrepared: async (receipt) => { calls.receipts.push(receipt.state); },
      },
      port,
      { runtime: runtimeWithoutSnapshotLease },
    );

    expect(result.status).toBe('skipped');
    expect(calls.opened).toEqual([]);
    expect(calls.commits).toEqual([]);
  });
});

// ── Arm M2 — non-eviction and the compare-and-swap ──────────────────────────

describe('M2 — the reserved version is the pre-run head, and the commit proves it', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  function ref(versionCount: number): LibraryDocumentRef {
    return {
      id: 'doc-1',
      title: 'hero.png',
      width: 100,
      height: 100,
      layerCount: 2,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'library/head-0' },
      addedAt: 1,
      storageBytes: 10,
      versions: Array.from({ length: versionCount }, (_unused, index) => ({
        id: `existing-${index.toString()}`,
        tileDocumentId: `library/existing-${index.toString()}`,
        savedAt: 100 + index,
        estimatedBytes: 10,
        revisionAtSave: index,
      })),
    };
  }

  function seeded(versionCount: number): LibraryProject {
    return { id: 'project-1', name: 'Portfolio', createdAt: 1, updatedAt: 1_000, documents: [ref(versionCount)] };
  }

  async function reserve(project: LibraryProject) {
    return pushProjectDocumentVersionIfCapacityV1(
      'project-1', 'doc-1',
      // Every field except the tile id is deliberately WRONG. A reservation
      // does not move the head, so none of them may reach it — and a mode that
      // silently fell through to the archiving branch would adopt all of them.
      { tileDocumentId: 'library/head-0', estimatedBytes: 999_999, title: 'renamed-by-mistake', revision: 77 },
      'reserved-1', 5_000,
      {
        mode: 'preserve-head',
        expectedHeadTileDocumentId: 'library/head-0',
        expectedVersionCount: project.documents[0]?.versions?.length ?? 0,
        expectedProjectUpdatedAt: project.updatedAt,
      },
    );
  }

  it('M2a — the reservation points at the tile that is STILL the head, and archives it once', async () => {
    const project = seeded(2);
    await saveProject(project);

    expect((await reserve(project)).status).toBe('changed');

    const stored = await loadProject('project-1');
    const head = stored?.documents[0]?.source;
    const reserved = stored?.documents[0]?.versions?.find((version) => version.id === 'reserved-1');
    // The head did not move, and none of its metadata was adopted from the
    // caller's `next`.
    expect(head).toEqual({ kind: 'snapshot', tileDocumentId: 'library/head-0' });
    expect(stored?.documents[0]?.storageBytes).toBe(10);
    expect(stored?.documents[0]?.title).toBe('hero.png');
    // The reservation points AT that head.
    expect(reserved?.tileDocumentId).toBe('library/head-0');
    // And the head is archived exactly once, not twice.
    expect(stored?.documents[0]?.versions?.filter((version) => version.tileDocumentId === 'library/head-0')).toHaveLength(1);
    // Nothing was evicted.
    expect(stored?.documents[0]?.versions?.map((version) => version.id)).toEqual(
      expect.arrayContaining(['existing-0', 'existing-1', 'reserved-1']),
    );
  });

  it('M2b — a commit against a head, count, or chain that moved refuses and changes nothing', async () => {
    const project = seeded(1);
    await saveProject(project);
    expect((await reserve(project)).status).toBe('changed');
    const prepared = await loadProject('project-1');
    const versionCount = prepared?.documents[0]?.versions?.length ?? 0;

    const base = {
      mode: 'install-head' as const,
      reservedVersionId: 'reserved-1',
      expectedHeadTileDocumentId: 'library/head-0',
      expectedVersionCount: versionCount,
      expectedProjectUpdatedAt: prepared?.updatedAt ?? 0,
    };
    const edited = { tileDocumentId: 'library/head-edited', estimatedBytes: 22 };

    for (const [label, options] of [
      ['head', { ...base, expectedHeadTileDocumentId: 'library/somebody-else' }],
      ['count', { ...base, expectedVersionCount: versionCount + 1 }],
      ['chain', { ...base, expectedProjectUpdatedAt: (prepared?.updatedAt ?? 0) + 500 }],
      ['reservation', { ...base, reservedVersionId: 'never-existed' }],
    ] as const) {
      const refused = await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', edited, 'x', 6_000, options);
      expect(refused.status, label).toBe('refused');
      const after = await loadProject('project-1');
      // Every original id, the head tile, and the project chain are unchanged.
      expect(after, label).toEqual(prepared);
    }

    // The matching commit still works, and adds no second version.
    const committed = await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', edited, 'x', 6_000, base);
    expect(committed.status).toBe('changed');
    const final = await loadProject('project-1');
    expect(final?.documents[0]?.source).toMatchObject({ tileDocumentId: 'library/head-edited' });
    expect(final?.documents[0]?.versions).toHaveLength(versionCount);
    expect(final?.documents[0]?.versions?.find((version) => version.id === 'reserved-1')?.tileDocumentId)
      .toBe('library/head-0');
  });

  it('never exceeds five versions across a full reserve-and-commit pair', async () => {
    const project = seeded(MAX_DOCUMENT_VERSIONS - 1);
    await saveProject(project);
    expect((await reserve(project)).status).toBe('changed');
    const prepared = await loadProject('project-1');
    expect(prepared?.documents[0]?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS);

    const committed = await pushProjectDocumentVersionIfCapacityV1(
      'project-1', 'doc-1', { tileDocumentId: 'library/head-edited', estimatedBytes: 22 }, 'x', 6_000,
      {
        mode: 'install-head',
        reservedVersionId: 'reserved-1',
        expectedHeadTileDocumentId: 'library/head-0',
        expectedVersionCount: MAX_DOCUMENT_VERSIONS,
        expectedProjectUpdatedAt: prepared?.updatedAt ?? 0,
      },
    );

    expect(committed.status).toBe('changed');
    expect((await loadProject('project-1'))?.documents[0]?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS);
  });
});

// ── Arm M3 — nobody uses the evicting door ──────────────────────────────────

/**
 * The CR9 production modules that could reach a Library write.
 *
 * A module joins this list when it is created, not when someone remembers.
 * The list is asserted to exist so a rename silently emptying the scan is a
 * failure rather than a pass.
 */
const CR9_SINK_MODULES: readonly string[] = [
  'src/lib/automation/recipe/libraryVersionOutput.ts',
  'src/lib/automation/recipe/runtime.ts',
  'src/lib/automation/project/jobs/projectLookRolloutPlan.ts',
  'src/lib/automation/project/jobs/projectBatchExecutor.ts',
  'src/lib/automation/project/jobs/coordinator.ts',
  'src/ui/automation/agentRun/run/agentRunRestorePointMint.ts',
];

/** The evicting primitive and its store method, by every name they are reachable under. */
const FORBIDDEN_LIBRARY_WRITERS: readonly string[] = [
  'pushProjectDocumentVersion',
  'pushDocumentVersion',
];

/**
 * Strips comments and string literals before scanning.
 *
 * A guard that matched raw text would be satisfied by deleting a sentence from
 * a comment, and would fire on this file's own prose. What must be caught is a
 * real import specifier or a real call.
 */
function executableSource(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

describe('M3 — no CR9 route reaches the evicting primitive', () => {
  const root = resolve(__dirname, '../../../../..');

  it('scans a non-empty list of modules that all exist', () => {
    expect(CR9_SINK_MODULES.length).toBeGreaterThan(0);
    for (const relative of CR9_SINK_MODULES) {
      expect(() => readFileSync(resolve(root, relative), 'utf8'), relative).not.toThrow();
    }
  });

  it('finds no import of, and no call to, the evicting Library writers', () => {
    const offenders: string[] = [];
    for (const relative of CR9_SINK_MODULES) {
      const source = executableSource(readFileSync(resolve(root, relative), 'utf8'));
      for (const forbidden of FORBIDDEN_LIBRARY_WRITERS) {
        // A named import, an aliased import, a property access, or a call.
        const pattern = new RegExp(`\\b${forbidden}\\b(?!IfCapacityV1)(?!ModeV1)`, 'g');
        if (pattern.test(source)) offenders.push(`${relative} references ${forbidden}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('proves the scan can actually fail', () => {
    const planted = executableSource(`
      import { pushProjectDocumentVersion } from '@/lib/library/libraryDb';
      export async function sink() { await pushProjectDocumentVersion('p', 'd', {}, 'v', 1); }
    `);

    expect(/\bpushProjectDocumentVersion\b(?!IfCapacityV1)/.test(planted)).toBe(true);
  });

  it('does not fire on the capacity-safe primitive CR9 is required to use', () => {
    const allowed = executableSource(`
      import { pushProjectDocumentVersionIfCapacityV1 } from '@/lib/library/libraryDb';
      export const use = pushProjectDocumentVersionIfCapacityV1;
    `);

    expect(/\bpushProjectDocumentVersion\b(?!IfCapacityV1)(?!ModeV1)/.test(allowed)).toBe(false);
  });
});
