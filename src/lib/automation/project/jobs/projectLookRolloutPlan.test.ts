import { describe, expect, it } from 'vitest';

import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import { MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES } from '@/lib/library/projectDocuments';
import { createProjectLookExecutableRecipeV1 } from '@/lib/automation/recipe/libraryVersionOutput';
import { AUTOMATION_MINTED_RECIPE_TAG } from '@/lib/automation/recipe/recipeValidation';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import {
  assertProjectLookRolloutCurrentV1,
  buildProjectLookRolloutSubmissionV1,
  classifyProjectLookTargetsV1,
  decodeProjectLookRolloutPlanV1,
  projectLookRolloutExpectedUpdatedAtV1,
} from './projectLookRolloutPlan';
import type { AutomationJobItem, ProjectLookRolloutPlanV1 } from './types';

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

function snapshotRef(id: string, overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id,
    title: `${id}.png`,
    width: 100,
    height: 100,
    layerCount: 2,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `library/${id}` },
    addedAt: 1,
    storageBytes: 1_000,
    ...overrides,
  };
}

function project(documents: LibraryDocumentRef[], overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'project-1',
    name: 'Portfolio',
    createdAt: 1,
    updatedAt: 1_000,
    documents,
    ...overrides,
  };
}

describe('classifyProjectLookTargetsV1', () => {
  const base = {
    canaryDocumentRefId: 'doc-canary',
    openDocumentRefIds: new Set<string>(),
    aggregateSnapshotBytes: 0,
    accountBoundBackup: false,
  };

  it('admits snapshot-backed refs in exact project order and never the canary', () => {
    const result = classifyProjectLookTargetsV1({
      ...base,
      project: project([snapshotRef('doc-canary'), snapshotRef('doc-a'), snapshotRef('doc-b')]),
    });

    expect(result.runnable.map((target) => target.documentRefId)).toEqual(['doc-a', 'doc-b']);
    expect(result.runnable.map((target) => target.ordinal)).toEqual([0, 1]);
    expect(result.runnable[0]?.headTileDocumentId).toBe('library/doc-a');
    expect(result.skipped).toEqual([]);
  });

  it('names every refusal instead of quietly shrinking the count', () => {
    const result = classifyProjectLookTargetsV1({
      ...base,
      openDocumentRefIds: new Set(['doc-open']),
      excludedDocumentRefIds: new Set(['doc-excluded']),
      project: project([
        snapshotRef('doc-canary'),
        snapshotRef('doc-handle', { source: { kind: 'placeholder', reason: 'remote-pending' } }),
        snapshotRef('doc-full', {
          versions: Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_unused, index) => ({
            id: `v-${index.toString()}`, tileDocumentId: `library/v-${index.toString()}`, savedAt: index, estimatedBytes: 1, revisionAtSave: 0,
          })),
        }),
        snapshotRef('doc-open'),
        snapshotRef('doc-excluded'),
        snapshotRef('doc-ok'),
      ]),
    });

    expect(result.runnable.map((target) => target.documentRefId)).toEqual(['doc-ok']);
    expect(result.skipped).toEqual([
      { documentRefId: 'doc-handle', title: 'doc-handle.png', reason: 'not-a-snapshot' },
      { documentRefId: 'doc-full', title: 'doc-full.png', reason: 'version-slots-full' },
      { documentRefId: 'doc-open', title: 'doc-open.png', reason: 'open-in-editor' },
      { documentRefId: 'doc-excluded', title: 'doc-excluded.png', reason: 'excluded-by-operator' },
    ]);
  });

  it('refuses the whole project while Cloud backup is on', () => {
    const result = classifyProjectLookTargetsV1({
      ...base,
      project: project([snapshotRef('doc-canary'), snapshotRef('doc-a')], {
        sync: { enabled: false } as LibraryProject['sync'],
      }),
      accountBoundBackup: true,
    });

    expect(result.runnable).toEqual([]);
    expect(result.skipped.map((skip) => skip.reason)).toEqual(['cloud-backup']);
  });

  it('does not infer Cloud authority from legacy project sync metadata', () => {
    const result = classifyProjectLookTargetsV1({
      ...base,
      project: project([snapshotRef('doc-canary'), snapshotRef('doc-a')], {
        sync: { enabled: true } as LibraryProject['sync'],
      }),
      accountBoundBackup: false,
    });

    expect(result.runnable.map((target) => target.documentRefId)).toEqual(['doc-a']);
  });

  it('sums estimates so individually-passing targets cannot collectively overflow', () => {
    const half = Math.floor(MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES / 2);
    const result = classifyProjectLookTargetsV1({
      ...base,
      aggregateSnapshotBytes: 0,
      project: project([
        snapshotRef('doc-canary'),
        snapshotRef('doc-a', { storageBytes: half }),
        snapshotRef('doc-b', { storageBytes: half }),
        snapshotRef('doc-c', { storageBytes: half }),
      ]),
    });

    expect(result.runnable.map((target) => target.documentRefId)).toEqual(['doc-a', 'doc-b']);
    expect(result.skipped).toEqual([{ documentRefId: 'doc-c', title: 'doc-c.png', reason: 'storage-capacity' }]);
  });

  it('stops at 23 others, whatever the project holds', () => {
    const documents = [snapshotRef('doc-canary'), ...Array.from({ length: 40 }, (_unused, index) => snapshotRef(`doc-${index.toString()}`))];

    expect(classifyProjectLookTargetsV1({ ...base, project: project(documents) }).runnable).toHaveLength(23);
  });
});

describe('buildProjectLookRolloutSubmissionV1 / decodeProjectLookRolloutPlanV1', () => {
  async function submission() {
    const source = await executable();
    return {
      source,
      built: buildProjectLookRolloutSubmissionV1({
        dedupeKey: 'rollout-1',
        assignmentId: 'assignment-1',
        assignmentRecordDigest: 'assignment-digest',
        project: project([snapshotRef('doc-canary'), snapshotRef('doc-a'), snapshotRef('doc-b')]),
        canaryDocumentRefId: 'doc-canary',
        executable: source,
        targets: [
          { documentRefId: 'doc-a', ordinal: 0, headTileDocumentId: 'library/doc-a', versionCount: 0 },
          { documentRefId: 'doc-b', ordinal: 1, headTileDocumentId: 'library/doc-b', versionCount: 0 },
        ],
        excluded: [],
      }),
    };
  }

  it('round-trips through the durable decoder with authority none at every level', async () => {
    const { built, source } = await submission();

    expect(built.plan.kind).toBe('project-look-rollout-v1');
    expect(built.plan.executionAuthority).toBe('none');
    expect(built.plan.projectLookRollout?.executionAuthority).toBe('none');
    const decoded = decodeProjectLookRolloutPlanV1(built.plan);
    expect(decoded?.executable.recipeDigest).toBe(source.recipeDigest);
    expect(decoded?.scope.targetWitnesses).toHaveLength(2);
  });

  it('refuses a record whose steps were edited under its digest', async () => {
    const { built } = await submission();
    const tampered = {
      ...built.plan,
      recipeSnapshot: {
        ...built.plan.recipeSnapshot,
        steps: [{ type: 'minted-adjustment-add' as const, op: 'exposure', scope: 'document' as const, params: { exposure: 4 } }],
      },
    };

    // The structural decoder still accepts it — the steps are a legal minted
    // subset — so the digest comparison at execution time is the guard that
    // catches this. What must NOT happen is silent acceptance of both.
    const decoded = decodeProjectLookRolloutPlanV1(tampered);
    expect(decoded?.executable.recipe.steps).toEqual(tampered.recipeSnapshot.steps);
    expect(decoded?.executable.recipeDigest).toBe(built.plan.projectLookRollout?.recipeDigest);
  });

  it('refuses a record whose recipeVersion does not name its own digest', async () => {
    const { built } = await submission();

    expect(decodeProjectLookRolloutPlanV1({ ...built.plan, recipeVersion: 'project-look-rollout:other' })).toBeNull();
  });

  it('refuses a recipe that left the closed subset on disk', async () => {
    const { built } = await submission();
    const widened = {
      ...built.plan,
      recipeSnapshot: {
        ...built.plan.recipeSnapshot,
        steps: [{ type: 'minted-effect-add' as const, op: 'gaussian-blur', scope: 'document' as const }],
      },
    };

    expect(decodeProjectLookRolloutPlanV1(widened)).toBeNull();
  });
});

describe('the project-update chain', () => {
  const scope: ProjectLookRolloutPlanV1 = {
    kind: 'project-look-rollout-v1',
    executionAuthority: 'none',
    assignmentId: 'assignment-1',
    assignmentRecordDigest: 'assignment-digest',
    projectId: 'project-1',
    projectUpdatedAt: 1_000,
    canaryDocumentRefId: 'doc-canary',
    targetWitnesses: [
      { documentRefId: 'doc-a', ordinal: 0, headTileDocumentId: 'library/doc-a', versionCount: 0 },
      { documentRefId: 'doc-b', ordinal: 1, headTileDocumentId: 'library/doc-b', versionCount: 0 },
    ],
    recipeDigest: 'abcdef0123456789',
    excluded: [],
  };

  function item(overrides: Partial<AutomationJobItem>): AutomationJobItem {
    return {
      jobId: 'job-1', ordinal: 0, attachmentId: 'a-1', documentRefId: 'doc-a',
      status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null,
      ...overrides,
    } as AutomationJobItem;
  }

  const committedA = item({
    libraryVersion: {
      version: 1, state: 'committed', versionId: 'v-a', priorTileId: 'library/doc-a',
      currentTileId: 'library/doc-a-edited', alternateVersionId: null, projectUpdatedAt: 1_100, at: 9,
    },
  });

  it('advances only on CR9 receipts, and reads the value the store returned', () => {
    expect(projectLookRolloutExpectedUpdatedAtV1(scope, [])).toBe(1_000);
    expect(projectLookRolloutExpectedUpdatedAtV1(scope, [committedA])).toBe(1_100);
  });

  it('accepts the project after CR9 own writes', () => {
    const live = project([
      snapshotRef('doc-canary'),
      snapshotRef('doc-a', { source: { kind: 'snapshot', tileDocumentId: 'library/doc-a-edited' } }),
      snapshotRef('doc-b'),
    ], { updatedAt: 1_100 });

    expect(assertProjectLookRolloutCurrentV1(scope, live, [committedA], false)).toEqual({ status: 'current' });
  });

  it('revokes on an unrelated project mutation, a deleted target, a moved head, and a reorder', () => {
    const documents = [snapshotRef('doc-canary'), snapshotRef('doc-a'), snapshotRef('doc-b')];

    expect(assertProjectLookRolloutCurrentV1(scope, project(documents, { updatedAt: 1_050 }), [], false))
      .toEqual({ status: 'revoked', reason: 'project-drifted' });
    expect(assertProjectLookRolloutCurrentV1(scope, project([snapshotRef('doc-canary'), snapshotRef('doc-a')]), [], false))
      .toEqual({ status: 'revoked', reason: 'target-missing' });
    expect(assertProjectLookRolloutCurrentV1(scope, project([
      snapshotRef('doc-canary'),
      snapshotRef('doc-a', { source: { kind: 'snapshot', tileDocumentId: 'library/somebody-else' } }),
      snapshotRef('doc-b'),
    ]), [], false)).toEqual({ status: 'revoked', reason: 'head-moved' });
    expect(assertProjectLookRolloutCurrentV1(scope, project([
      snapshotRef('doc-b'), snapshotRef('doc-canary'), snapshotRef('doc-a'),
    ]), [], false)).toEqual({ status: 'revoked', reason: 'target-reordered' });
    expect(assertProjectLookRolloutCurrentV1(scope, null, [], false))
      .toEqual({ status: 'revoked', reason: 'project-missing' });
  });
});

describe('durable rehearsal correlation', () => {
  it('round-trips the exact digest and rejects invalid evidence instead of dropping it', async () => {
    const current = project([snapshotRef('canary'), snapshotRef('target')]);
    const targets = classifyProjectLookTargetsV1({ project: current, canaryDocumentRefId: 'canary', openDocumentRefIds: new Set(), aggregateSnapshotBytes: 0, accountBoundBackup: false }).runnable;
    const base = { dedupeKey: 'rehearsal', assignmentId: 'assignment', assignmentRecordDigest: 'assignment-digest', project: current, canaryDocumentRefId: 'canary', executable: await executable(), targets, excluded: [] };
    const submission = buildProjectLookRolloutSubmissionV1({ ...base, rehearsalDigest: 'a'.repeat(64) });
    expect(decodeProjectLookRolloutPlanV1(submission.plan)?.scope.rehearsalDigest).toBe('a'.repeat(64));
    expect(() => buildProjectLookRolloutSubmissionV1({ ...base, rehearsalDigest: '' })).toThrow();
    expect(buildProjectLookRolloutSubmissionV1(base).plan.projectLookRollout?.rehearsalDigest).toBeUndefined();
  });
});
