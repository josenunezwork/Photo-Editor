import { describe, expect, it } from 'vitest';
import { projectSeriesIncludedTargetsV1, projectSeriesRehearsalDigestV1, type ProjectSeriesRehearsalBindingV1 } from './projectSeriesRehearsalBinding';

const binding: ProjectSeriesRehearsalBindingV1 = {
  runId: 'run', keptCanaryWitness: 'kept', assignmentId: 'assignment', assignmentRecordDigest: 'assignment-digest',
  projectId: 'project', projectUpdatedAt: 1, canaryDocumentRefId: 'canary', recipeDigest: 'recipe', generation: 1,
  targets: [0, 1, 2].map((ordinal) => ({ ordinal, documentRefId: `ref-${ordinal}`, headTileDocumentId: `tile-${ordinal}`, versionCount: 0 })),
  excludedDocumentRefIds: [],
};

describe('project rehearsal binding', () => {
  it('binds every reviewed identity and source witness, including order and exclusions', async () => {
    const digest = await projectSeriesRehearsalDigestV1(binding);
    for (const delta of [
      { runId: 'other' }, { keptCanaryWitness: 'other' }, { assignmentId: 'other' }, { assignmentRecordDigest: 'other' },
      { projectId: 'other' }, { projectUpdatedAt: 2 }, { canaryDocumentRefId: 'other' }, { recipeDigest: 'other' },
      { generation: 2 }, { excludedDocumentRefIds: ['ref-1'] },
      { targets: [...binding.targets].reverse() },
      { targets: binding.targets.map((target) => ({ ...target, headTileDocumentId: 'new' })) },
      { targets: binding.targets.map((target) => ({ ...target, versionCount: 1 })) },
    ]) expect(await projectSeriesRehearsalDigestV1({ ...binding, ...delta })).not.toBe(digest);
    expect(await projectSeriesRehearsalDigestV1({ ...binding, excludedDocumentRefIds: ['ref-2', 'ref-1'] }))
      .toBe(await projectSeriesRehearsalDigestV1({ ...binding, excludedDocumentRefIds: ['ref-1', 'ref-2'] }));
  });

  it('narrows the exact frozen set without filling excluded slots or retaining old ordinals', () => {
    expect(projectSeriesIncludedTargetsV1(binding.targets, new Set(['ref-0', 'ref-2'])))
      .toEqual([{ ...binding.targets[1], ordinal: 0 }]);
    expect(projectSeriesIncludedTargetsV1(binding.targets, new Set(binding.targets.map((target) => target.documentRefId)))).toEqual([]);
  });

  it('rejects duplicates, canary reuse, foreign exclusions and the 24th other target', async () => {
    for (const delta of [
      { targets: [binding.targets[0], binding.targets[0]] },
      { canaryDocumentRefId: 'ref-0' }, { excludedDocumentRefIds: ['foreign'] },
      { excludedDocumentRefIds: ['ref-0', 'ref-0'] }, { generation: -1 },
      { targets: Array.from({ length: 24 }, (_, ordinal) => ({ ordinal, documentRefId: `ref-${ordinal}`, headTileDocumentId: `tile-${ordinal}`, versionCount: 0 })) },
    ]) await expect(projectSeriesRehearsalDigestV1({ ...binding, ...delta })).rejects.toThrow();
  });
});
