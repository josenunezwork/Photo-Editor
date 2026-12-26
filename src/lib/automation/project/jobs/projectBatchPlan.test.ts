import { describe, expect, it, vi } from 'vitest';

import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { LibraryProject } from '@/lib/library/types';
import { assertAdaptiveEnvelopeFingerprint, assertProjectBatchProjectCurrent, buildProjectBatchSubmission, decodeProjectBatchPlan, validateProjectBatchSubmissionReview } from './projectBatchPlan';
import { fingerprintAdaptiveGoalEnvelopeV1 } from './goalEnvelope';
import { decodeAutomationJobPlan } from './types';
import { utf8AutomationBytes } from './types';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/captureLookPresetSnapshot';
import { OP_PRESETS } from '@/engine/ops/presets';
import { PROJECT_BATCH_ACTION_POLICY_ERROR, PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS } from '@/lib/automation/project/projectBatchActionPolicy';
import { createProjectMissionScopeV1 } from '@/lib/automation/project/validateProjectMissionScope';

const recipe: AutomationRecipe = {
  id: 'watermark', name: 'Watermark', description: 'Add a reviewed mark.', loop: 'watermark-branding', tags: ['test'],
  parameters: [{ id: 'brand', label: 'Brand', required: true }],
  steps: [{ type: 'operator-note', note: 'Apply {{brand}}.' }],
};

function project(): LibraryProject {
  return {
    id: 'project-1', name: 'Campaign', createdAt: 1, updatedAt: 42,
    documents: [
      { id: 'a', title: 'a.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-a' } },
      { id: 'b', title: 'b.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-b' } },
    ],
  };
}

const missionId = (index: number): string => `library-doc-ref-${index.toString(36)}-test`;

function missionProject(count = 2, titleLength = 8): LibraryProject {
  return {
    id: 'mission-project', name: 'Mission Campaign', createdAt: 1, updatedAt: 99,
    documents: Array.from({ length: count }, (_, index) => ({
      id: missionId(index), title: `m-${index}-${'x'.repeat(titleLength)}`, width: 1200, height: 800, layerCount: 1,
      thumbnail: 'data:image/png;base64,AA==', addedAt: 1, flag: 'pick' as const,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-m-${index}` },
    })),
  };
}

function localMissionRequest(current: LibraryProject, overrides: Record<string, unknown> = {}) {
  const ids = current.documents.map((document) => document.id);
  const scope = createProjectMissionScopeV1(
    { match: 'all', predicates: [{ field: 'flag', operator: 'eq', value: 'pick' }], order: 'project-order', take: null },
    ids[0]!,
    current.documents,
  );
  const provenance = { kind: 'ai-treatment-plan-v1' as const, providerLabel: 'Gemini', modelLabel: 'gemini-fast', planFingerprint: 'fnv1a64:0123456789abcdef', plannedAt: '2026-07-27T12:00:00.000Z', planSource: 'local-companion' as const, intentMode: 'describe-goal' as const, plannerRole: 'fast' as const };
  const aiRecipe: AutomationRecipe = { id: 'mission-ai', name: 'Mission AI', description: 'Reviewed Mission treatment.', loop: 'product-cleanup', tags: ['ai-treatment'], steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] };
  return {
    dedupeKey: 'mission-scope', projectId: current.id, projectUpdatedAt: current.updatedAt, documentRefIds: ids,
    recipe: aiRecipe, plannerProvenance: provenance, reviewedLookPresetSnapshots: [],
    approvedCanaryDocumentRefId: ids[0], projectMissionScope: scope,
    ...overrides,
  };
}

describe('project batch plan', () => {
  it('recomputes the closed adaptive envelope binding instead of trusting persisted fingerprint text', async () => {
    const envelope = {
      version: 'adaptive-goal-envelope-v1' as const, profileId: 'project-l' as const, goalDigest: 'a'.repeat(64),
      operations: [{ operation: 'set-layer-opacity' as const, parameterBounds: [{ key: 'opacityBps', min: 1_000, max: 9_000, unit: 'basis-points' as const }] }],
      requiredPostconditions: [{ metric: 'opacity-basis-points' as const, comparator: 'gte' as const, value: 1, tolerance: 0 }],
      measurement: { scope: 'active-layer' as const, metrics: ['opacity-basis-points' as const], maxSamples: 1 }, maxTargets: 1_000, maxMutationsPerTarget: 1,
    };
    const fingerprint = await fingerprintAdaptiveGoalEnvelopeV1(envelope);
    await expect(assertAdaptiveEnvelopeFingerprint({ goalEnvelopeSnapshot: envelope, envelopeFingerprint: fingerprint })).resolves.toBeUndefined();
    await expect(assertAdaptiveEnvelopeFingerprint({ goalEnvelopeSnapshot: { ...envelope, maxTargets: 2 }, envelopeFingerprint: fingerprint })).rejects.toThrow(/changed/i);
  });

  it('validates optional adaptive metadata only while decoding a persisted project batch', () => {
    const current = project();
    const submission = buildProjectBatchSubmission({
      dedupeKey: 'adaptive-reader', projectId: current.id, projectUpdatedAt: current.updatedAt, documentRefIds: ['a'],
      recipe: { id: 'adaptive-export', name: 'Adaptive Export', description: 'Export an approved adaptive result.', loop: 'proofing-handoff', tags: ['adaptive'], steps: [{ type: 'export', export: { fileSuffix: 'adaptive', format: 'png', background: 'transparent', scale: 1 } }] },
      approvedCanaryDocumentRefId: 'a',
    }, current);
    const plan = {
      ...submission.plan,
      goalEnvelopeSnapshot: { version: 'adaptive-goal-envelope-v1' as const, profileId: 'project-l' as const, goalDigest: 'a'.repeat(64), operations: [{ operation: 'set-layer-opacity' as const, parameterBounds: [{ key: 'opacityBps', min: 1, max: 9999, unit: 'basis-points' as const }] }], requiredPostconditions: [{ metric: 'opacity-basis-points' as const, comparator: 'gte' as const, value: 1, tolerance: 0 }], measurement: { scope: 'active-layer' as const, metrics: ['opacity-basis-points' as const], maxSamples: 1 }, maxTargets: 1, maxMutationsPerTarget: 1 },
      envelopeFingerprint: 'b'.repeat(64),
      envelopeProvenance: { kind: 'reviewed-adaptive-envelope-v1' as const, reviewedAt: 1, approvedCanaryDocumentRefId: 'a' },
    };
    const decoded = decodeAutomationJobPlan(plan);
    expect(decoded && decodeProjectBatchPlan(decoded)?.goalEnvelopeSnapshot?.goalDigest).toBe('a'.repeat(64));
    const invalid = { ...plan, envelopeProvenance: { ...plan.envelopeProvenance, approvedCanaryDocumentRefId: 'b' } };
    const invalidDecoded = decodeAutomationJobPlan(invalid);
    expect(invalidDecoded && decodeProjectBatchPlan(invalidDecoded)).toBeNull();
  });
  it.each(PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS)('rejects %s when reviewing or building a project batch', (action) => {
    const current = project();
    const unsafeRecipe: AutomationRecipe = { ...recipe, steps: [{ type: 'apply-photo-action', action }] };
    const request = { dedupeKey: `unsafe-${action}`, projectId: current.id, projectUpdatedAt: current.updatedAt, documentRefIds: ['a'], recipe: unsafeRecipe };
    expect(() => validateProjectBatchSubmissionReview(request, current)).toThrow(PROJECT_BATCH_ACTION_POLICY_ERROR);
    expect(() => buildProjectBatchSubmission(request, current)).toThrow(PROJECT_BATCH_ACTION_POLICY_ERROR);
  });

  it('binds recipe variables and captures metadata only for a one-item canary subset', () => {
    const current = project();
    const submission = buildProjectBatchSubmission({
      dedupeKey: 'invoke-plan', projectId: current.id, projectUpdatedAt: current.updatedAt, documentRefIds: ['a'], recipe, variables: { brand: 'GIMPshop Web' },
    }, current);
    expect(submission.dedupeKey).toBe('invoke-plan');
    expect(submission.plan.recipeSnapshot.parameters).toBeUndefined();
    expect(submission.plan.recipeSnapshot.steps).toEqual([{ type: 'operator-note', note: 'Apply GIMPshop Web.' }]);
    expect(submission.plan.target).toEqual({ kind: 'project', projectId: 'project-1', projectName: 'Campaign' });
    expect(submission.plan.attachments.map((entry) => entry.kind === 'project-document' ? entry.documentRefId : '')).toEqual(['a']);
    expect(decodeProjectBatchPlan(submission.plan)).toMatchObject({ projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'] });
    expect(JSON.stringify(submission.plan)).not.toContain('tile-a');
  });

  it('accepts older project plans that do not contain a fallback project name', () => {
    const submission = buildProjectBatchSubmission({ dedupeKey: 'legacy-name', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a', 'b'], recipe, variables: { brand: 'x' } }, project());
    if (submission.plan.target.kind === 'project') delete submission.plan.target.projectName;
    expect(decodeProjectBatchPlan(submission.plan)?.projectName).toBeNull();
  });

  it('accepts a project-order-preserving multi-document subset and legacy full-project plans', () => {
    const current = project();
    const subset = buildProjectBatchSubmission({ dedupeKey: 'multi-subset', projectId: current.id, projectUpdatedAt: current.updatedAt, documentRefIds: ['a', 'b'], recipe, variables: { brand: 'x' } }, current);
    expect(subset.plan.attachments.map((entry) => entry.kind === 'project-document' ? entry.documentRefId : '')).toEqual(['a', 'b']);
    expect(decodeProjectBatchPlan(subset.plan)?.documentRefIds).toEqual(['a', 'b']);
  });

  it('round-trips an approved snapshot canary ref without source bytes or tile IDs', () => {
    const current = project();
    const submission = buildProjectBatchSubmission({ dedupeKey: 'snapshot-canary', projectId: current.id, projectUpdatedAt: current.updatedAt, documentRefIds: ['a', 'b'], recipe, variables: { brand: 'x' }, approvedCanaryDocumentRefId: 'a' }, current);
    expect(decodeProjectBatchPlan(submission.plan)?.approvedCanaryDocumentRefId).toBe('a');
    expect(JSON.stringify(submission.plan)).not.toContain('tile-a');
  });

  it('round-trips strict planner provenance without goals or source bytes', () => {
    const provenance = { kind: 'ai-treatment-plan-v1' as const, providerLabel: 'Gemini', modelLabel: 'gemini-fast', planFingerprint: 'fnv1a64:0123456789abcdef', plannedAt: '2026-07-27T12:00:00.000Z', planSource: 'local-companion' as const, intentMode: 'describe-goal' as const, plannerRole: 'fast' as const };
    const aiRecipe: AutomationRecipe = { id: 'ai-provenance', name: 'AI Provenance', description: 'Reviewed AI treatment.', loop: 'product-cleanup', tags: ['ai-treatment'], steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] };
    const submission = buildProjectBatchSubmission({ dedupeKey: 'provenance', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'], recipe: aiRecipe, plannerProvenance: provenance, reviewedLookPresetSnapshots: [] }, project());
    expect(decodeAutomationJobPlan(submission.plan)?.plannerProvenance).toEqual(provenance);
    expect(decodeProjectBatchPlan(submission.plan)?.plannerProvenance).toEqual(provenance);
    expect(JSON.stringify(submission.plan)).not.toContain('tile-a');
    expect(decodeAutomationJobPlan({ ...submission.plan, plannerProvenance: { ...provenance, rawGoal: 'never store this' } })).toBeNull();
    expect(decodeAutomationJobPlan({ ...submission.plan, plannerProvenance: { ...provenance, plannedAt: 'tomorrow' } })).toBeNull();
    expect(decodeAutomationJobPlan({ ...submission.plan, plannerProvenance: { ...provenance, plannedAt: '2026-02-31T12:00:00.000Z' } })).toBeNull();
    expect(decodeAutomationJobPlan({ ...submission.plan, plannerProvenance: { ...provenance, providerLabel: 'Gemini\nReported' } })).toBeNull();
    expect(decodeAutomationJobPlan({ ...submission.plan, plannerProvenance: { ...provenance, modelLabel: 'AIza' + 'A'.repeat(35) } })).toBeNull();
    expect(decodeAutomationJobPlan({ ...submission.plan, plannerProvenance: { ...provenance, planFingerprint: 'fnv1a64:nope' } })).toBeNull();

    const localActivity = {
      ...provenance,
      planningActivity: { kind: 'planning-activity-v1' as const, maxRounds: 2, maxOutputTokens: 1024, observedRound: 2, finalStage: 'plan-validated' as const, thinkingLevel: 'minimal' as const },
    };
    const activitySubmission = buildProjectBatchSubmission({ dedupeKey: 'provenance-activity', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'], recipe: aiRecipe, plannerProvenance: localActivity, reviewedLookPresetSnapshots: [] }, project());
    expect(decodeAutomationJobPlan(activitySubmission.plan)?.plannerProvenance).toEqual(localActivity);
    // Legacy provenance omission remains readable, but unsupported or raw
    // metadata cannot hitch a ride in this compact receipt.
    expect(decodeAutomationJobPlan({ ...activitySubmission.plan, plannerProvenance: { ...localActivity, planningActivity: { ...localActivity.planningActivity, rawResponse: 'never persist this' } } })).toBeNull();
    expect(decodeAutomationJobPlan({ ...activitySubmission.plan, plannerProvenance: { ...localActivity, planningActivity: { ...localActivity.planningActivity, observedRound: 3 } } })).toBeNull();
    expect(decodeAutomationJobPlan({ ...activitySubmission.plan, plannerProvenance: { ...localActivity, planningActivity: { ...localActivity.planningActivity, thinkingLevel: 'high' } } })).toBeNull();
    expect(decodeAutomationJobPlan({ ...activitySubmission.plan, plannerProvenance: { ...localActivity, planSource: 'imported-plan' } })).toBeNull();
  });

  it('preserves a detached Mission scope only with its exact local reviewed AI boundary', () => {
    const current = missionProject();
    const request = localMissionRequest(current);
    const review = validateProjectBatchSubmissionReview(request, current);
    const submission = buildProjectBatchSubmission(request, current, review);
    expect(submission.plan.projectMissionScope).toEqual(request.projectMissionScope);
    expect(submission.plan.projectMissionScope).not.toBe(request.projectMissionScope);
    const decoded = decodeProjectBatchPlan(submission.plan);
    expect(decoded?.projectMissionScope).toEqual(request.projectMissionScope);
    expect(decoded?.documentRefIds).toEqual(request.documentRefIds);
    expect(decoded?.approvedCanaryDocumentRefId).toBe(request.approvedCanaryDocumentRefId);
    expect(() => buildProjectBatchSubmission(localMissionRequest(current, { documentRefIds: [...current.documents].reverse().map((document) => document.id) }), current)).toThrow(/out of order|exact reviewed target/i);
    expect(() => buildProjectBatchSubmission(localMissionRequest(current, { approvedCanaryDocumentRefId: current.documents[1]!.id }), current)).toThrow(/representative.*approved canary/i);
    expect(() => buildProjectBatchSubmission(localMissionRequest(current, { plannerProvenance: { ...request.plannerProvenance, planSource: 'imported-plan' } }), current)).toThrow(/local-companion/i);
    expect(() => buildProjectBatchSubmission(localMissionRequest(current, { reviewedLookPresetSnapshots: undefined }), current)).toThrow(/reviewed look snapshot/i);
  });

  it('refuses a scope-bearing plan above the existing 256 KiB durable policy', () => {
    const current = missionProject(1_000, 280);
    const request = localMissionRequest(current);
    // Review runs before File System Access permission or source hashing. This
    // establishes the size refusal at that earlier seam, not only at submit.
    expect(() => validateProjectBatchSubmissionReview(request, current)).toThrow(/262144-byte durable plan limit/i);
    expect(() => buildProjectBatchSubmission(request, current)).toThrow(/262144-byte durable plan limit/i);
  });

  it('retains a large, near-limit scope-bearing plan below the existing 256 KiB durable policy', () => {
    const current = missionProject(1_000, 20);
    const submission = buildProjectBatchSubmission(localMissionRequest(current), current);
    expect(utf8AutomationBytes(submission.plan)).toBeGreaterThan(200 * 1024);
    expect(utf8AutomationBytes(submission.plan)).toBeLessThanOrEqual(256 * 1024);
  });

  it('rejects stale, duplicate, missing, and out-of-order refs before creating a durable submission', () => {
    const current = project();
    expect(() => buildProjectBatchSubmission({ dedupeKey: 'stale', projectId: 'project-1', projectUpdatedAt: 41, documentRefIds: ['a', 'b'], recipe, variables: { brand: 'x' } }, current)).toThrow(/changed after review/i);
    expect(() => buildProjectBatchSubmission({ dedupeKey: 'duplicate', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a', 'a'], recipe, variables: { brand: 'x' } }, current)).toThrow(/changed or are out of order/i);
    expect(() => buildProjectBatchSubmission({ dedupeKey: 'missing', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['missing'], recipe, variables: { brand: 'x' } }, current)).toThrow(/changed or are out of order/i);
    expect(() => buildProjectBatchSubmission({ dedupeKey: 'reordered', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['b', 'a'], recipe, variables: { brand: 'x' } }, current)).toThrow(/changed or are out of order/i);
  });

  it('allows review validation before handle permission, but never builds a durable handle job without a v2 content witness', () => {
    const current = {
      ...project(),
      documents: [{
        ...project().documents[0]!,
        source: { kind: 'handle' as const, handle: {} as FileSystemFileHandle },
      }],
    };
    const request = {
      dedupeKey: 'handle-preflight',
      projectId: current.id,
      projectUpdatedAt: current.updatedAt,
      documentRefIds: ['a'],
      recipe,
      variables: { brand: 'x' },
    };

    expect(() => validateProjectBatchSubmissionReview(request, current)).not.toThrow();
    expect(() => buildProjectBatchSubmission(request, current)).toThrow(/re-grant each original file/i);
  });

  it('captures complete versioned look snapshots and replays them despite later live preset drift', () => {
    const lookRecipe: AutomationRecipe = { ...recipe, steps: [{ type: 'apply-look-preset', presetId: 'reviewed-look' }] };
    const reviewed = { id: 'reviewed-look', label: 'Reviewed Look', nodes: [{ type: 'brightness-contrast' as const, params: { contrast: 0.2 } }] };
    const submission = buildProjectBatchSubmission({
      dedupeKey: 'look-snapshot', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a', 'b'], recipe: lookRecipe,
      variables: { brand: 'GIMPshop Web' },
      resolveLookPreset: (id) => id === reviewed.id ? reviewed : undefined,
    }, project());
    const expected = captureLookPresetSnapshotV1(reviewed);
    expect(submission.plan.lookPresetSnapshots).toEqual([expected]);
    const decoded = decodeProjectBatchPlan(submission.plan);
    expect(decoded?.lookPresetSnapshots).toEqual([expected]);
    if (!decoded) throw new Error('Plan did not decode.');
    expect(() => assertProjectBatchProjectCurrent(decoded, project(), () => undefined)).not.toThrow();
  });

  it('uses reviewed AI look snapshots as the sole durable authority, including an explicit empty reviewed list', () => {
    const lookRecipe: AutomationRecipe = { id: 'ai-vivid', name: 'AI Vivid', description: 'Reviewed AI treatment.', loop: 'product-cleanup', tags: ['ai-treatment'], steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] };
    const vivid = OP_PRESETS.find((preset) => preset.id === 'vivid');
    if (!vivid) throw new Error('Missing audited Vivid fixture.');
    const reviewed = captureLookPresetSnapshotV1(vivid);
    const resolver = () => { throw new Error('The live preset registry must not be consulted.'); };
    const provenance = { kind: 'ai-treatment-plan-v1' as const, providerLabel: 'Gemini', modelLabel: 'gemini-fast', planFingerprint: 'fnv1a64:0123456789abcdef', plannedAt: '2026-07-27T12:00:00.000Z', planSource: 'local-companion' as const, intentMode: 'describe-goal' as const, plannerRole: 'fast' as const };
    const submission = buildProjectBatchSubmission({
      dedupeKey: 'reviewed-authority', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'], recipe: lookRecipe,
      plannerProvenance: provenance, reviewedLookPresetSnapshots: [reviewed], resolveLookPreset: resolver,
    }, project());
    expect(submission.plan.lookPresetSnapshots).toEqual([reviewed]);
    expect(submission.plan.lookPresetSnapshots).not.toBe([reviewed]);
    expect(() => buildProjectBatchSubmission({
      dedupeKey: 'reviewed-policy-tamper', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'], recipe: lookRecipe,
      plannerProvenance: provenance,
      reviewedLookPresetSnapshots: [{ ...reviewed, nodes: [{ ...reviewed.nodes[0]!, opacity: 0.5 }, ...reviewed.nodes.slice(1)] }],
      resolveLookPreset: resolver,
    }, project())).toThrow(/closed audited policy/i);

    const standard = buildProjectBatchSubmission({
      dedupeKey: 'explicit-empty-ai', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'], recipe: { id: 'ai-standard', name: 'AI Standard', description: 'Reviewed AI treatment.', loop: 'product-cleanup', tags: ['ai-treatment'], steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] },
      plannerProvenance: provenance, reviewedLookPresetSnapshots: [], resolveLookPreset: resolver,
    }, project());
    expect(standard.plan).toHaveProperty('lookPresetSnapshots', []);
  });

  it('rejects reviewed snapshot coverage mismatches before resolving a live preset', () => {
    const lookRecipe: AutomationRecipe = { ...recipe, steps: [{ type: 'apply-look-preset', presetId: 'reviewed-look' }] };
    const reviewed = captureLookPresetSnapshotV1({ id: 'wrong-look', label: 'Wrong Look', nodes: [{ type: 'brightness-contrast' as const, params: { contrast: 0.2 } }] });
    const resolver = () => { throw new Error('resolver invoked'); };
    const provenance = { kind: 'ai-treatment-plan-v1' as const, providerLabel: 'Gemini', modelLabel: 'gemini-fast', planFingerprint: 'fnv1a64:0123456789abcdef', plannedAt: '2026-07-27T12:00:00.000Z', planSource: 'local-companion' as const, intentMode: 'describe-goal' as const, plannerRole: 'fast' as const };
    expect(() => buildProjectBatchSubmission({
      dedupeKey: 'reviewed-mismatch', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'], recipe: lookRecipe,
      variables: { brand: 'x' }, plannerProvenance: provenance, reviewedLookPresetSnapshots: [reviewed], resolveLookPreset: resolver,
    }, project())).toThrow(/cover each referenced preset exactly once/i);
    expect(() => buildProjectBatchSubmission({
      dedupeKey: 'reviewed-extra', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'], recipe,
      variables: { brand: 'x' }, plannerProvenance: provenance, reviewedLookPresetSnapshots: [reviewed], resolveLookPreset: resolver,
    }, project())).toThrow(/cover each referenced preset exactly once/i);
    expect(() => buildProjectBatchSubmission({
      dedupeKey: 'reviewed-missing', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'], recipe: lookRecipe,
      variables: { brand: 'x' }, plannerProvenance: provenance, reviewedLookPresetSnapshots: [], resolveLookPreset: resolver,
    }, project())).toThrow(/cover each referenced preset exactly once/i);
    expect(() => buildProjectBatchSubmission({
      dedupeKey: 'reviewed-tampered', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'], recipe: lookRecipe,
      variables: { brand: 'x' }, plannerProvenance: provenance,
      reviewedLookPresetSnapshots: [{ ...reviewed, nodes: [{ ...reviewed.nodes[0]!, opacity: 2 }] }], resolveLookPreset: resolver,
    }, project())).toThrow(/opacity/i);
  });

  it('keeps ordinary look recipes on the live resolver path when no reviewed AI snapshots are supplied', () => {
    const lookRecipe: AutomationRecipe = { ...recipe, steps: [{ type: 'apply-look-preset', presetId: 'reviewed-look' }] };
    const resolve = vi.fn((id: string) => id === 'reviewed-look'
      ? { id: 'reviewed-look', label: 'Live Look', nodes: [{ type: 'brightness-contrast' as const, params: { contrast: 0.1 } }] }
      : undefined);
    const submission = buildProjectBatchSubmission({
      dedupeKey: 'ordinary-live-resolver', projectId: 'project-1', projectUpdatedAt: 42, documentRefIds: ['a'], recipe: lookRecipe,
      variables: { brand: 'x' }, resolveLookPreset: resolve,
    }, project());
    expect(resolve).toHaveBeenCalledWith('reviewed-look');
    expect(submission.plan.lookPresetSnapshots?.[0]?.label).toBe('Live Look');
  });
});
