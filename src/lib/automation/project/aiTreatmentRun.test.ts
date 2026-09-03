import { describe, expect, it } from 'vitest';
import {
  aiTreatmentEvidenceFromMutationProofs,
  aiTreatmentExecutionPolicy,
  aiTreatmentLocalReplayProof,
  aiTreatmentPersistedExportReceipt,
  aiTreatmentProgressIndex,
  aiTreatmentRecipeHasRequiredFinalPngExport,
  createAiTreatmentRunPlan,
  createAiTreatmentRunReport,
  createExternalAiTreatmentPlanArtifact,
  safeAiTreatmentExportName,
} from './aiTreatmentRun';
import { buildAiTreatmentPlanFingerprint, createAiTreatmentPlanArtifact } from './aiTreatmentPlan';
import { captureLookPresetSnapshotV1 } from './lookPresetSnapshots';
import { OP_PRESETS } from '@/engine/ops/presets';
import type { AiTreatmentPlanArtifactV2 } from './aiTreatmentPlan';
import type { AutomationRecipe, AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';

const exportStep: AutomationRecipeStep = { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } };

function recipeCommand(steps: AutomationRecipeStep[]) {
  const recipe: AutomationRecipe = {
    description: 'Apply a bounded treatment.', id: 'runner-treatment', loop: 'product-cleanup', name: 'Runner Treatment', tags: ['test'], steps,
  };
  return { command: 'run-recipe-json', payload: recipe };
}

function portableLookArtifact(steps: AutomationRecipeStep[]) {
  const snapshot = captureLookPresetSnapshotV1(OP_PRESETS.find((preset) => preset.id === 'vivid')!);
  const referencesLook = steps.some((step) => step.type === 'apply-look-preset');
  return createAiTreatmentPlanArtifact({
    createdAt: '2026-07-27T12:00:00.000Z', goal: 'Apply the reviewed look.', modelLabel: 'Test model', providerLabel: 'Test provider',
    projectId: 'project-1', projectUpdatedAt: 1,
    recipeSnapshot: { description: 'Apply the reviewed look.', id: 'runner-vivid', loop: 'product-cleanup', name: 'Runner Vivid', tags: ['test'], steps },
    selectedProjectRefIds: ['document-1'], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: steps.length, tool: 'gimpshop.apply_recipe' }],
    lookPresetSnapshots: referencesLook ? [snapshot] : [],
  });
}

describe('AI treatment run plan', () => {
  const input = { examples: [{ before: 'before.jpg', desiredAfter: 'after.jpg' }], goal: 'Transfer treatment', targets: ['one.jpg', 'two.jpg'] };

  it('keeps paired examples and runs exactly one canary by default', () => {
    const plan = createAiTreatmentRunPlan(input);
    expect(plan.examples).toEqual(input.examples);
    expect(plan.selected.map((item) => item.path)).toEqual(['one.jpg']);
    expect(plan.remaining.map((item) => item.path)).toEqual(['two.jpg']);
  });

  it('requires explicit approval to roll out remaining distinct targets', () => {
    expect(createAiTreatmentRunPlan({ ...input, approveAll: true }).selected).toHaveLength(2);
    expect(() => createAiTreatmentRunPlan({ ...input, targets: ['one.jpg', 'one.jpg'] })).toThrow('distinct');
  });

  it('reports planned versus applied proof and partial failures without claiming source saves', () => {
    const plan = createAiTreatmentRunPlan(input);
    const report = createAiTreatmentRunReport('mock', [
      { applied: true, planned: true, target: plan.canary },
      { applied: false, error: 'Tool failed', planned: true, target: plan.remaining[0] },
    ]);
    expect(report.ok).toBe(false);
    expect(report.proof).toMatchObject({ appliedCount: 1, plannedCount: 2, savedSourceProven: false, exportProven: false });
  });

  it('marks an unexpected runner failure as non-success while preserving bounded partial proof', () => {
    const plan = createAiTreatmentRunPlan(input);
    const report = createAiTreatmentRunReport('mock', [{ applied: true, planned: true, target: plan.canary }], { failureMessage: 'Browser disconnected after the canary.' });
    expect(report).toMatchObject({ canaryOk: true, ok: false, failure: { uncertain: true, message: 'Browser disconnected after the canary.' } });
  });

  it('serializes only ordinal target identities and generic evidence paths in reviewer reports', () => {
    const sourcePath = '/Users/alice/ClientX/launch-secret.png';
    const outputPath = '/tmp/private-run/exports/launch-secret-ai-treatment.png';
    const screenshotPath = '/tmp/private-run/evidence/launch-secret.png';
    const report = createAiTreatmentRunReport('mock', [{
      applied: true,
      editorExportFiles: ['launch-secret-ai-treatment.png'],
      error: 'Could not save ' + outputPath,
      exportReceipt: { files: [outputPath] },
      planned: true,
      screenshotPath,
      target: { index: 0, name: 'launch-secret.png', path: sourcePath },
    }], { executionSource: 'provider-planned-canary', requireExports: true });
    const serialized = JSON.stringify(report);

    expect(serialized).not.toMatch(/alice|ClientX|launch-secret|private-run/);
    expect(serialized).not.toContain('/tmp');
    expect(serialized).not.toContain('/Users');
    expect(report.targets[0]).toMatchObject({
      editorExportFiles: ['target-001-editor-export-1.png'],
      error: 'Target replay stopped without complete proof.',
      exportReceipt: { files: ['exports/canary.png'] },
      screenshotPath: 'evidence/canary.png',
      target: { index: 0, name: 'Target 001', path: 'target-ordinal-001' },
    });
  });

  it('rejects a target whose mutation receipt exists but post-mutation capture is uncertain', () => {
    const plan = createAiTreatmentRunPlan(input);
    const report = createAiTreatmentRunReport('mock', [{ applied: true, error: 'Capture failed.', planned: true, target: plan.canary, uncertain: true }]);
    expect(report).toMatchObject({ canaryOk: false, ok: false, rolloutOk: false, proof: { appliedCount: 1 } });
  });

  it('rejects a dispatched recipe when the harness fails before it can return a receipt', () => {
    const plan = createAiTreatmentRunPlan(input);
    const report = createAiTreatmentRunReport('mock', [{ applied: false, error: 'Harness follow-up failed after dispatch.', planned: true, target: plan.canary, uncertain: true }]);
    expect(report).toMatchObject({ canaryOk: false, ok: false, proof: { appliedCount: 0 } });
  });

  it('requires a mutation receipt instead of treating read-only tool calls as applied', () => {
    expect(aiTreatmentEvidenceFromMutationProofs([{ applied: false, exportFiles: ['pretend.png'] }])).toEqual({ applied: false, editorExportFiles: [] });
    expect(aiTreatmentEvidenceFromMutationProofs([{ applied: true, exportFiles: [] }])).toEqual({ applied: true, editorExportFiles: [] });
    expect(aiTreatmentEvidenceFromMutationProofs([{ applied: true, exportFiles: ['actual-export.png'] }])).toEqual({ applied: true, editorExportFiles: ['actual-export.png'] });
  });

  it('uses one-based positions within the selected rollout', () => {
    expect(aiTreatmentProgressIndex(0, 2)).toBe(1);
    expect(aiTreatmentProgressIndex(1, 2)).toBe(2);
    expect(() => aiTreatmentProgressIndex(2, 2)).toThrow('outside');
  });

  it('requires both an editor export receipt and a persisted download for approved rollouts', () => {
    const plan = createAiTreatmentRunPlan(input);
    expect(aiTreatmentPersistedExportReceipt(['editor.png'], [])).toBeUndefined();
    expect(aiTreatmentPersistedExportReceipt([], ['/tmp/editor.png'])).toBeUndefined();
    const receipt = aiTreatmentPersistedExportReceipt(['editor.png'], ['/tmp/exports/editor.png']);
    const report = createAiTreatmentRunReport('mock', [{ applied: true, exportReceipt: receipt, planned: true, target: plan.canary }], { requireExports: true });
    expect(report).toMatchObject({ canaryOk: true, canaryReplayPerformed: true, rolloutOk: false, ok: true });
  });

  it('accepts a direct local replay only with exact steps, one export, and verified document revisions', () => {
    const expectedSteps: AutomationRecipeStep[] = [
      { type: 'apply-photo-action', action: 'denoise' },
      exportStep,
    ];
    const result = {
      exportFiles: ['editor-export.png'],
      steps: [
        { index: 0, label: 'Denoise', outcome: { documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document', status: 'applied' }, status: 'ran', type: 'apply-photo-action' },
        { artifact: { fileName: 'editor-export.png', format: 'png' }, index: 1, label: 'Export', status: 'ran', type: 'export' },
      ],
    };
    expect(aiTreatmentLocalReplayProof(result, expectedSteps)).toEqual({
      applied: true,
      editorExportFiles: ['editor-export.png'],
      mutationState: 'verified',
    });
    expect(aiTreatmentLocalReplayProof({ ...result, exportFiles: ['one.png', 'two.png'] }, expectedSteps).mutationState).toBe('uncertain');
    expect(aiTreatmentLocalReplayProof({ ...result, steps: [{ ...result.steps[0], outcome: { ...result.steps[0]!.outcome, documentRevisionAfter: 1 } }, result.steps[1]] }, expectedSteps).applied).toBe(false);
    expect(aiTreatmentLocalReplayProof({ ...result, steps: result.steps.slice(0, 1) }, expectedSteps).applied).toBe(false);
    const twoMutations: AutomationRecipeStep[] = [
      { type: 'apply-photo-action', action: 'denoise' },
      { type: 'apply-photo-action', action: 'denoise' },
      exportStep,
    ];
    expect(aiTreatmentLocalReplayProof({
      ...result,
      steps: [
        result.steps[0],
        { index: 1, label: 'Auto levels', status: 'ran', type: 'apply-photo-action' },
        { ...result.steps[1], index: 2 },
      ],
    }, twoMutations).applied).toBe(false);
  });

  it('freezes only one recipe with exactly one final PNG export and generic source identities', () => {
    const command = recipeCommand([{ type: 'apply-photo-action', action: 'denoise' }, exportStep]);
    expect(aiTreatmentRecipeHasRequiredFinalPngExport(command.payload)).toBe(true);
    const artifact = createExternalAiTreatmentPlanArtifact({
      createdAt: '2026-07-28T12:00:00.000Z',
      goal: 'Apply the bounded treatment.',
      modelLabel: 'Mock model',
      providerLabel: 'Mock',
      providerExecutions: [{
        agentCommand: command,
        toolCall: { name: 'gimpshop_apply_recipe' },
      }],
    });
    expect(artifact).toMatchObject({
      projectId: 'external-ai-treatment',
      selectedProjectRefIds: ['target-ordinal-1'],
    });
    expect(JSON.stringify(artifact)).not.toMatch(/before\\.jpg|after\\.jpg|one\\.jpg|two\\.jpg|data:image/i);
    expect(() => createExternalAiTreatmentPlanArtifact({
      createdAt: '2026-07-28T12:00:00.000Z',
      goal: 'Apply.',
      modelLabel: 'Mock model',
      providerLabel: 'Mock',
      providerExecutions: [{
        agentCommand: recipeCommand([exportStep, { type: 'apply-photo-action', action: 'denoise' }]),
        toolCall: { name: 'gimpshop_apply_recipe' },
      }],
    })).toThrow();
  });

  it('reports approved-artifact verification without claiming a canary replay or provider request', () => {
    const report = createAiTreatmentRunReport('mock', [], {
      approvalFingerprint: 'sha256:' + 'a'.repeat(64),
      canaryExportVerifiedFromApproval: true,
      canaryVerifiedFromApproval: true,
      executionSource: 'approved-artifact-rollout',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      proofSource: 'approved-artifact-verification',
      providerRequestCount: 0,
      requireExports: true,
      verificationOnly: true,
    });
    expect(report).toMatchObject({
      canaryOk: true,
      canaryReplayPerformed: false,
      executionSource: 'approved-artifact-rollout',
      mutationState: 'not-started',
      ok: true,
      proof: { appliedCount: 0, exportProven: true, plannedCount: 0 },
      proofSource: 'approved-artifact-verification',
      providerRequestCount: 0,
      rolloutOk: true,
    });
  });

  it('makes persisted export names safe and collision-free', () => {
    const occupied = new Set(['export.png']);
    expect(safeAiTreatmentExportName('../../export.png', occupied)).toBe('export-1.png');
    expect(safeAiTreatmentExportName('...', new Set())).toBe('gimpshop-treatment-export');
  });

  it('fails closed on canary side effects while allowing a photo action recipe', () => {
    const photo = recipeCommand([{ type: 'apply-photo-action', action: 'denoise' }]);
    const exportRecipe = recipeCommand([{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { format: 'png', fileSuffix: 'wrong' } }]);
    expect(aiTreatmentExecutionPolicy(photo, 'preview', 'document')).toEqual({ allowed: true });
    expect(aiTreatmentExecutionPolicy(exportRecipe, 'preview', 'document').allowed).toBe(false);
    expect(aiTreatmentExecutionPolicy({ command: 'run-project-batch' }, 'preview', 'document').allowed).toBe(false);
    expect(aiTreatmentExecutionPolicy({ command: 'run-editor-command', payload: { allowUi: true, confirmed: true } }, 'preview', 'editor').allowed).toBe(false);
  });

  it('allows only photo actions plus new-file export in an approved rollout', () => {
    const command = recipeCommand([{ type: 'apply-photo-action', action: 'denoise' }, exportStep]);
    expect(aiTreatmentExecutionPolicy(command, 'rollout', 'document')).toEqual({ allowed: true });
    const jpeg = recipeCommand([{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'jpeg' } }]);
    const wrongSuffix = recipeCommand([{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'other', format: 'png' } }]);
    const missingSuffix = recipeCommand([{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { format: 'png' } } as AutomationRecipeStep]);
    expect(aiTreatmentExecutionPolicy(jpeg, 'rollout', 'document').allowed).toBe(false);
    expect(aiTreatmentExecutionPolicy(wrongSuffix, 'rollout', 'document').allowed).toBe(false);
    expect(aiTreatmentExecutionPolicy(missingSuffix, 'rollout', 'document').allowed).toBe(false);
    expect(aiTreatmentExecutionPolicy(recipeCommand([{ type: 'operator-note', note: 'Open a dialog' }]), 'rollout', 'document').allowed).toBe(false);
    const textResize = recipeCommand([{ type: 'resize-canvas', width: 1200, height: 1200 }, { type: 'add-text-layer', text: { content: 'Sale' } }, exportStep]);
    expect(aiTreatmentExecutionPolicy(textResize, 'rollout', 'document')).toEqual({ allowed: true });
    const doubleExport = recipeCommand([{ type: 'add-text-layer', text: { content: 'Sale' } }, exportStep, exportStep]);
    expect(aiTreatmentExecutionPolicy(doubleExport, 'rollout', 'document').allowed).toBe(false);
    const dependent = recipeCommand([{ type: 'apply-photo-action', action: 'match-color-to-below' }, exportStep]);
    expect(aiTreatmentExecutionPolicy(dependent, 'rollout', 'document').allowed).toBe(false);
  });

  it('accepts only a strict v3 artifact for audited portable looks and compounds', () => {
    const artifact = portableLookArtifact([
      { type: 'resize-canvas', width: 1200, height: 1200 },
      { type: 'apply-photo-action', action: 'denoise' },
      { type: 'apply-look-preset', presetId: 'vivid' },
      { type: 'add-text-layer', text: { content: 'Summer collection' } },
      exportStep,
    ]);
    if (artifact.version !== 3) throw new Error('Expected a current AI treatment artifact.');
    const policy = aiTreatmentExecutionPolicy({ command: 'run-recipe-json', payload: { artifact } }, 'rollout', 'document');
    expect(policy).toMatchObject({ allowed: true, executionCommand: { command: 'run-ai-treatment-artifact' } });
    expect(JSON.parse(policy.executionCommand!.payload.artifact)).toEqual(artifact);
    expect(aiTreatmentExecutionPolicy(recipeCommand([{ type: 'apply-look-preset', presetId: 'vivid' }, exportStep]), 'rollout', 'document').allowed).toBe(false);

    const altered = JSON.parse(JSON.stringify(artifact)) as typeof artifact;
    altered.lookPresetSnapshots[0]!.label = 'Tampered';
    expect(aiTreatmentExecutionPolicy({ command: 'run-recipe-json', payload: { artifact: altered } }, 'rollout', 'document').allowed).toBe(false);
    expect(aiTreatmentExecutionPolicy({ command: 'run-recipe-json', payload: { artifact: { ...artifact, version: 4 } } }, 'rollout', 'document').allowed).toBe(false);
  });

  it('keeps exact legacy v2 standard artifacts readable while rejecting the replay-safety matrix', () => {
    const v3 = portableLookArtifact([{ type: 'apply-photo-action', action: 'denoise' }, exportStep]);
    if (v3.version !== 3) throw new Error('Expected a current AI treatment artifact.');
    const { lookPresetSnapshots: _snapshots, planFingerprint: _fingerprint, ...unsigned } = v3;
    const legacyUnsigned: Omit<AiTreatmentPlanArtifactV2, 'planFingerprint'> = { ...unsigned, version: 2 };
    const legacy: AiTreatmentPlanArtifactV2 = { ...legacyUnsigned, planFingerprint: buildAiTreatmentPlanFingerprint(legacyUnsigned) };
    expect(aiTreatmentExecutionPolicy({ command: 'run-recipe-json', payload: { plan: legacy } }, 'rollout', 'document')).toMatchObject({
      allowed: true, executionCommand: { command: 'run-ai-treatment-artifact' },
    });

    const oversized = Array.from({ length: 65 }, () => ({ type: 'apply-photo-action' as const, action: 'denoise' as const }));
    const invalid = [
      recipeCommand([{ type: 'resize-canvas', width: 1200, height: 1200 }, { type: 'apply-photo-action', action: 'denoise' }, { type: 'resize-canvas', width: 1000, height: 1000 }, exportStep]),
      recipeCommand([{ type: 'add-text-layer', text: { content: 'Title' } }, { type: 'apply-photo-action', action: 'denoise' }, exportStep]),
      recipeCommand([{ type: 'apply-photo-action', action: 'unknown-action' } as unknown as AutomationRecipeStep, exportStep]),
      recipeCommand([{ type: 'add-text-layer', text: { content: '' } }, exportStep]),
      recipeCommand([{ type: 'resize-canvas', width: 16_384, height: 16_384 }, exportStep]),
      recipeCommand([...oversized, exportStep]),
    ];
    invalid.forEach((command) => expect(aiTreatmentExecutionPolicy(command, 'rollout', 'document').allowed).toBe(false));
  });
});
