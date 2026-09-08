import { describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { buildProjectLookRolloutSubmissionV1 } from '@/lib/automation/project/jobs/projectLookRolloutPlan';
import { createProjectLookExecutableRecipeV1 } from '@/lib/automation/recipe/libraryVersionOutput';
import { AUTOMATION_MINTED_RECIPE_TAG } from '@/lib/automation/recipe/recipeValidation';

import { createBlankDocument } from '@/model/Document';
import {
  createAgentProjectLookGrantRegistryV1,
  createAgentProjectLookGrantV1,
} from '@/lib/automation/agent/project/agentProjectLookGrant';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import {
  isCreativeSeriesOwnedTransientV1,
  registerCreativeSeriesExecutionV1,
  createProjectLookRolloutGateV1,
  submitAgentProjectLookRolloutV1,
  projectLookCommitSentenceV1,
  projectLookReservationSentenceV1,
  type ProjectLookRolloutPortDepsV1,
} from './agentProjectLookRolloutController';
import { liveCaptureLibrarySnapshot } from './AutomationJobCoordinatorProvider';

const NOW = 1_724_800_000_000;

function project(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'project-1',
    name: 'Portfolio',
    createdAt: 1,
    updatedAt: 1_000,
    documents: [
      {
        id: 'doc-a', title: 'a.png', width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
        storageBytes: 10, source: { kind: 'snapshot', tileDocumentId: 'library/head-a' },
      },
      {
        id: 'doc-remote', title: 'remote.png', width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1,
        source: { kind: 'placeholder', reason: 'remote-pending' },
      },
    ],
    ...overrides,
  };
}

function grantFor(registry: ReturnType<typeof createAgentProjectLookGrantRegistryV1>, jobId: string): void {
  const result = createAgentProjectLookGrantV1({
    runId: 'run-1',
    runSource: 'local-planner',
    canaryKeepWitness: 'keep-1',
    assignmentId: 'assignment-1',
    assignmentRecordDigest: 'digest-1',
    projectId: 'project-1',
    projectUpdatedAt: 1_000,
    orderedTargetIds: ['doc-a'],
    recipeDigest: 'abcdef0123456789',
    displayedCount: 1,
  }, NOW);
  if (result.status !== 'granted') throw new Error('fixture grant must succeed');
  registry.register(jobId, result.grant);
}

function deps(overrides: Partial<ProjectLookRolloutPortDepsV1> = {}): ProjectLookRolloutPortDepsV1 {
  return {
    readProjects: () => [project()],
    readDocument: () => createBlankDocument(10, 10, 'transient'),
    pushVersionMode: vi.fn(async () => ({ status: 'changed' as const, project: project({ updatedAt: 2_000 }) })),
    captureLibrarySnapshot: vi.fn(async () => ({
      tileDocumentId: 'library/head-edited', estimatedBytes: 12, fidelity: 'editable' as const,
    })),
    assessCapacity: (async () => ({ decision: 'save-requested' })) as unknown as ProjectLookRolloutPortDepsV1['assessCapacity'],
    now: () => NOW,
    createVersionId: () => 'reserved-1',
    ...overrides,
  };
}

describe('the rollout gate', () => {
  it('reports no live grant, and serves no port, without one', () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    const gate = createProjectLookRolloutGateV1({ ...deps(), registry });

    expect(gate.hasLiveGrant('job-1')).toBe(false);
    expect(gate.createTargetPort('job-1')).toBeNull();
  });

  it('serves a port only while the grant is live, and spends one count per target', () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    grantFor(registry, 'job-1');
    const gate = createProjectLookRolloutGateV1({ ...deps(), registry });

    expect(gate.hasLiveGrant('job-1')).toBe(true);
    expect(gate.createTargetPort('job-1')).not.toBeNull();
    expect(gate.claimTarget('job-1', 'doc-a')).toBe(true);

    // Spent. The port goes away with the grant it belonged to.
    expect(gate.hasLiveGrant('job-1')).toBe(false);
    expect(gate.createTargetPort('job-1')).toBeNull();
    expect(gate.claimTarget('job-1', 'doc-a')).toBe(false);
  });

  it('refuses a port when the host cannot capture an editable snapshot', () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    grantFor(registry, 'job-1');
    const gate = createProjectLookRolloutGateV1({ ...deps({ captureLibrarySnapshot: null }), registry });

    // No capture means no way to install a result, and no way back either.
    // Parking is the honest outcome; running is not.
    expect(gate.createTargetPort('job-1')).toBeNull();
  });

  it('uses the replacement Canvas capture after a target port has already been created', async () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    grantFor(registry, 'job-1');
    const source = {} as CanvasActions & { readonly receiver?: CanvasActions };
    const first = vi.fn(async function (this: CanvasActions) {
      return { tileDocumentId: 'first', estimatedBytes: 1, fidelity: 'editable' as const };
    });
    const second = vi.fn(async function (this: CanvasActions) {
      expect(this).toBe(source);
      return { tileDocumentId: 'second', estimatedBytes: 2, fidelity: 'editable' as const };
    });
    source.captureLibrarySnapshot = first;
    const gate = createProjectLookRolloutGateV1({
      ...deps(),
      get captureLibrarySnapshot() {
        return liveCaptureLibrarySnapshot(() => source);
      },
      registry,
    });
    const port = gate.createTargetPort('job-1');
    source.captureLibrarySnapshot = second;

    await expect(port?.captureEditableSnapshot()).resolves.toEqual({
      tileDocumentId: 'second', estimatedBytes: 2, fidelity: 'editable',
    });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith('editable');
  });

  it('every coordinator revocation reason ends the grant', () => {
    for (const reason of ['project-drifted', 'project-missing', 'target-missing', 'target-reordered', 'head-moved', 'anything-else']) {
      const registry = createAgentProjectLookGrantRegistryV1();
      grantFor(registry, 'job-1');
      const gate = createProjectLookRolloutGateV1({ ...deps(), registry });

      gate.revoke('job-1', reason);

      expect(gate.hasLiveGrant('job-1'), reason).toBe(false);
      expect(gate.claimTarget('job-1', 'doc-a'), reason).toBe(false);
    }
  });

  it('reads the live ref, so a moved head or a lost snapshot is seen before the tab opens', () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    grantFor(registry, 'job-1');
    const gate = createProjectLookRolloutGateV1({ ...deps(), registry });
    const port = gate.createTargetPort('job-1');

    expect(port?.readTargetRef('doc-a')).toEqual({
      isSnapshot: true, headTileDocumentId: 'library/head-a', versionCount: 0,
    });
    expect(port?.readTargetRef('doc-remote')).toEqual({
      isSnapshot: false, headTileDocumentId: '', versionCount: 0,
    });
    expect(port?.readTargetRef('doc-gone')).toBeNull();
  });

  it('reserves through the head-preserving mode, naming the head it expects', async () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    grantFor(registry, 'job-1');
    const pushVersionMode = vi.fn(async () => ({
      status: 'changed' as const,
      project: {
        ...project(),
        documents: [
          {
            ...project().documents[0]!,
            versions: [{ id: 'reserved-1', tileDocumentId: 'library/head-a', savedAt: 1, estimatedBytes: 1, revisionAtSave: 0 }],
          },
          project().documents[1]!,
        ],
      },
    }));
    const gate = createProjectLookRolloutGateV1({ ...deps({ pushVersionMode }), registry });
    const port = gate.createTargetPort('job-1');

    const result = await port?.mintTargetRestorePoint({
      target: {
        projectId: 'project-1', documentRefId: 'doc-a',
        expectedHeadTileDocumentId: 'library/head-a', expectedProjectUpdatedAt: 1_000,
      },
      versionId: 'reserved-1',
    });

    expect(result?.status).toBe('minted');
    expect(pushVersionMode).toHaveBeenCalledWith(
      'project-1',
      'doc-a',
      { tileDocumentId: 'library/head-a', estimatedBytes: 0 },
      'reserved-1',
      {
        mode: 'preserve-head',
        expectedHeadTileDocumentId: 'library/head-a',
        expectedVersionCount: 0,
        expectedProjectUpdatedAt: 1_000,
      },
    );
  });

  it('commits through the head-installing mode, under the reservation it minted', async () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    grantFor(registry, 'job-1');
    const pushVersionMode = vi.fn(async () => ({ status: 'changed' as const, project: project({ updatedAt: 2_500 }) }));
    const gate = createProjectLookRolloutGateV1({ ...deps({ pushVersionMode }), registry });
    const port = gate.createTargetPort('job-1');

    const result = await port?.commitHead({
      preparation: {
        version: 1, state: 'prepared', projectId: 'project-1', documentRefId: 'doc-a',
        versionId: 'reserved-1', priorTileId: 'library/head-a',
        versionCountAfter: 1, projectUpdatedAtAfter: 1_500, preparedAt: NOW,
      },
      next: { tileDocumentId: 'library/head-edited', estimatedBytes: 12 },
    });

    expect(result).toEqual({ status: 'committed', projectUpdatedAt: 2_500 });
    const options = (pushVersionMode.mock.calls as unknown as unknown[][])[0]?.[4];
    expect(options).toEqual({
      mode: 'install-head',
      reservedVersionId: 'reserved-1',
      expectedHeadTileDocumentId: 'library/head-a',
      expectedVersionCount: 1,
      expectedProjectUpdatedAt: 1_500,
    });
  });

  it('refuses a reservation when editable capacity is unavailable', async () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    grantFor(registry, 'job-1');
    const gate = createProjectLookRolloutGateV1({
      ...deps({
        assessCapacity: (async () => ({ decision: 'offer-flattened' })) as unknown as ProjectLookRolloutPortDepsV1['assessCapacity'],
      }),
      registry,
    });
    const port = gate.createTargetPort('job-1');

    const result = await port?.mintTargetRestorePoint({
      target: {
        projectId: 'project-1', documentRefId: 'doc-a',
        expectedHeadTileDocumentId: 'library/head-a', expectedProjectUpdatedAt: 1_000,
      },
      versionId: 'reserved-1',
    });

    // `offer-flattened` is not a downgrade path here: a rollout that quietly
    // flattened the source would destroy the layer stack it exists to protect.
    expect(result?.status).toBe('refused');
    expect(result?.status === 'refused' ? result.reason : '').toMatch(/local storage/);
  });

  it('turns a refused commit into a sentence, and never into a success', async () => {
    const registry = createAgentProjectLookGrantRegistryV1();
    grantFor(registry, 'job-1');
    const gate = createProjectLookRolloutGateV1({
      ...deps({ pushVersionMode: vi.fn(async () => ({ status: 'refused' as const, reason: 'head-moved' as const })) }),
      registry,
    });
    const port = gate.createTargetPort('job-1');

    const result = await port?.commitHead({
      preparation: {
        version: 1, state: 'prepared', projectId: 'project-1', documentRefId: 'doc-a',
        versionId: 'reserved-1', priorTileId: 'library/head-a',
        versionCountAfter: 1, projectUpdatedAtAfter: 1_500, preparedAt: NOW,
      },
      next: { tileDocumentId: 'library/head-edited', estimatedBytes: 12 },
    });

    expect(result?.status).toBe('refused');
  });
});

describe('the refusal sentences', () => {
  it('name the remedy, not the code', () => {
    expect(projectLookReservationSentenceV1('version-slots-full')).toMatch(/Delete one/);
    expect(projectLookReservationSentenceV1('snapshot-capacity-unavailable')).toMatch(/local storage/);
    expect(projectLookReservationSentenceV1('anything-else')).toMatch(/skipped/);
    expect(projectLookCommitSentenceV1('reserved-version-missing')).toMatch(/fall back to is gone/);
    expect(projectLookCommitSentenceV1('anything-else')).toMatch(/could not be installed/);
  });

  it('never leak an internal code to a person', () => {
    for (const reason of ['version-slots-full', 'ref-not-snapshot', 'head-moved', 'project-chain-moved', 'boom']) {
      expect(projectLookReservationSentenceV1(reason)).not.toContain(reason);
      expect(projectLookCommitSentenceV1(reason)).not.toContain(reason);
    }
  });
});

describe('rehearsal approval admission', () => {
  async function fixture(rehearsalDigest?: string) {
    const parsed = await createProjectLookExecutableRecipeV1({
      id: 'agent-run-minted', name: 'Reviewed look', description: 'Reviewed local look.', loop: 'product-cleanup',
      tags: ['agent-run', AUTOMATION_MINTED_RECIPE_TAG],
      steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 0.35 } }],
    });
    if (parsed.status !== 'accepted') throw new Error('fixture recipe');
    const result = createAgentProjectLookGrantV1({
      runId: 'run', runSource: 'local-planner', canaryKeepWitness: 'kept', assignmentId: 'assignment',
      assignmentRecordDigest: 'assignment-digest', projectId: 'project-1', projectUpdatedAt: 1_000,
      orderedTargetIds: ['doc-a'], recipeDigest: parsed.executable.recipeDigest, displayedCount: 1, rehearsalDigest,
    }, NOW);
    if (result.status !== 'granted') throw new Error('fixture grant');
    const submission = buildProjectLookRolloutSubmissionV1({
      dedupeKey: 'rehearsed', assignmentId: 'assignment', assignmentRecordDigest: 'assignment-digest',
      project: project(), canaryDocumentRefId: 'canary', executable: parsed.executable,
      targets: [{ documentRefId: 'doc-a', ordinal: 0, headTileDocumentId: 'library/head-a', versionCount: 0 }],
      excluded: [], rehearsalDigest,
    });
    return { grant: result.grant, submission };
  }

  it('persists the reviewed digest and requires it again at the execution gate', async () => {
    const { grant, submission } = await fixture('a'.repeat(64));
    const registry = createAgentProjectLookGrantRegistryV1();
    const database = new AutomationJobsDatabase({ databaseName: 'rehearsal-admission', indexedDb: new IDBFactory(), now: () => NOW });
    const result = await submitAgentProjectLookRolloutV1(submission, grant, { registry, submit: (value) => database.submit(value), pump: null });
    expect(result.status).toBe('queued');
    if (result.status !== 'queued') throw new Error('expected queued');
    expect((await database.list()).jobs[0]?.plan.projectLookRollout?.rehearsalDigest).toBe('a'.repeat(64));
    const gate = createProjectLookRolloutGateV1({ ...deps(), registry });
    expect(gate.claimTarget(result.jobId, 'doc-a', 'b'.repeat(64))).toBe(false);
    expect(registry.lastRevocation(result.jobId)).toBe('rehearsal-drift');
  });

  it.each([undefined, 'b'.repeat(64)])('refuses submission with changed or omitted rehearsal evidence %s before persistence', async (digest) => {
    const { grant, submission } = await fixture('a'.repeat(64));
    const submit = vi.fn();
    const changed = { ...submission, plan: { ...submission.plan, projectLookRollout: { ...submission.plan.projectLookRollout!, rehearsalDigest: digest } } };
    expect(await submitAgentProjectLookRolloutV1(changed, grant, { submit, pump: null }))
      .toEqual({ status: 'refused', reason: 'grant-refused' });
    expect(submit).not.toHaveBeenCalled();
  });
});


describe('exact series transient run preservation', () => {
  it('attests only the same run and original object during its native invocation and cleanup', async () => {
    const source = createBlankDocument(10, 10, 'Kept'); const transient = createBlankDocument(10, 10, 'Target');
    let current = source; let executing = false; let revoked = false;
    const gate = createProjectLookRolloutGateV1(deps({ readDocument: () => current }));
    const compiled = await createProjectLookExecutableRecipeV1({ id: 'series-fixture', name: 'Fixture', description: 'Fixture.', loop: 'product-cleanup', tags: [AUTOMATION_MINTED_RECIPE_TAG], steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: .1 } }] });
    if (compiled.status !== 'accepted') throw new Error('fixture recipe');
    const submission = buildProjectLookRolloutSubmissionV1({ dedupeKey: 'owned-lease', assignmentId: 'assignment', assignmentRecordDigest: 'digest', project: project(), canaryDocumentRefId: 'canary', executable: compiled.executable, targets: [{ documentRefId: 'doc-a', ordinal: 0, headTileDocumentId: 'library/head-a', versionCount: 0 }], excluded: [] });
    expect(registerCreativeSeriesExecutionV1('owned-lease', {
      hasLiveGrant: () => !revoked, isExecutingTarget: () => executing && !revoked, revoke: () => { revoked = true; },
      prepareTarget: async (_plan, _project, _items, _ref, port) => { executing = true; return { executable: compiled.executable, port, finish: () => { executing = false; } }; },
    }, { runId: 'run-kept', sourceDocument: source })).toBe(true);
    const reader = () => isCreativeSeriesOwnedTransientV1({ runId: 'run-kept', sourceDocument: source, currentDocument: current });
    current = transient; expect(reader()).toBe(false); current = source;
    const ready = await gate.prepareSeriesTarget!('owned-lease', submission.plan, project(), [], 'doc-a', gate.createTargetPort('owned-lease')!);
    // Consuming the target alone cannot suppress an operator switch.
    current = transient; expect(reader()).toBe(false); current = source;
    await ready!.duringTransient!(async () => {
      current = transient; expect(reader()).toBe(true);
      expect(isCreativeSeriesOwnedTransientV1({ runId: 'other-run', sourceDocument: source, currentDocument: transient })).toBe(false);
      expect(isCreativeSeriesOwnedTransientV1({ runId: 'run-kept', sourceDocument: { ...source }, currentDocument: transient })).toBe(false);
      await Promise.resolve(); expect(reader()).toBe(true);
      current = source; expect(reader()).toBe(false);
    });
    current = transient; expect(reader()).toBe(false);
    current = { ...source }; await expect(ready!.duringTransient!(async () => undefined)).rejects.toThrow(); expect(revoked).toBe(true);
    ready!.finish(); gate.revoke('owned-lease', 'stopped');
  });
});
