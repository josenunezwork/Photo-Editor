import { describe, expect, it, vi } from 'vitest';

import type { AutomationEditorCommand } from '@/lib/automation/recipe/editorCommands';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { withAutomationRuntimeSession, type AutomationRuntime, type AutomationRuntimeSession } from '@/lib/automation/recipe/runtime';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { buildAiTreatmentPlanFingerprint, createAiTreatmentPlanArtifact, type AiTreatmentPlanArtifactV2 } from '@/lib/automation/project/aiTreatmentPlan';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/lookPresetSnapshots';
import { OP_PRESETS } from '@/engine/ops/presets';
import { aiTreatmentExecutionPolicy } from '@/lib/automation/project/aiTreatmentRun';

import { AutomationMutationExecutor } from './automationMutationExecutor';

const recipe: AutomationRecipe = {
  description: 'A non-pixel test recipe.',
  id: 'session-test',
  loop: 'proofing-handoff',
  name: 'Session Test',
  steps: [{ note: 'ready', type: 'operator-note' }],
  tags: [],
};

function status(name = 'none'): AutomationEditorStatus {
  return { hasDocument: name !== 'none' } as AutomationEditorStatus;
}

function subject(overrides: Partial<ConstructorParameters<typeof AutomationMutationExecutor>[0]> = {}) {
  let documentName = 'none';
  const createBlankDocument = vi.fn((payload: { name?: string }) => {
    documentName = payload.name ?? 'Untitled';
    return status(documentName);
  });
  const runtime: AutomationRuntime = {
    actions: {
      denoiseImage: vi.fn(async () => ({ documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document' as const, status: 'applied' as const })),
      exportComposite: vi.fn(async () => undefined),
    } as unknown as AutomationRuntime['actions'],
    editor: {
      addTextLayer: vi.fn(), applyLayerStylePreset: vi.fn(), applyLookPreset: vi.fn(), applyTextStylePreset: vi.fn(),
      getDocumentName: () => documentName === 'none' ? null : documentName,
      hasDocument: () => documentName !== 'none', setBackgroundColor: vi.fn(), setForegroundColor: vi.fn(),
    },
  };
  const publishReport = vi.fn();
  const executor = new AutomationMutationExecutor({
    assertDocumentTransitionIdle: vi.fn(),
    createBlankDocument,
    getEditorCommands: () => [],
    getRecipeById: (id) => id === recipe.id ? recipe : undefined,
    getStatus: () => status(documentName),
    openImageDataUrl: vi.fn(async () => status(documentName)),
    openProjectDocument: vi.fn(async () => status(documentName)),
    publishReport,
    runtime,
    runTaskPack: vi.fn(async () => { throw new Error('not used'); }),
    ...overrides,
  });
  return { createBlankDocument, executor, publishReport, runtime };
}

describe('AutomationMutationExecutor', () => {
  it('serializes create-and-run with a following blank document without leaking the later document into the run', async () => {
    const { createBlankDocument, executor } = subject();
    const first = executor.createAndRunRecipeJson({
      document: { height: 10, name: 'A', width: 10 },
      json: JSON.stringify(recipe),
    });
    const second = executor.createBlankDocument({ height: 10, name: 'B', width: 10 });

    await expect(first).resolves.toMatchObject({ documentName: 'A' });
    await expect(second).resolves.toMatchObject({ hasDocument: true });
    expect(createBlankDocument.mock.calls.map(([payload]) => payload.name)).toEqual(['A', 'B']);
  });

  it('routes an agent command directly through the supplied session without a DOM bridge', async () => {
    const { executor, publishReport } = subject();
    await executor.createBlankDocument({ height: 3, name: 'direct', width: 3 });
    const result = await withAutomationRuntimeSession((session) => executor.executeParsedCommandInSession(session, {
      command: 'run-recipe-json',
      payload: { json: JSON.stringify(recipe), variables: {} },
    }));
    expect((result as { documentName: string | null }).documentName).toBe('direct');
    expect(publishReport).toHaveBeenCalledWith('run', expect.objectContaining({ recipeId: recipe.id }), 'browser-api');
  });

  it('keeps setup and direct tool execution inside one caller-owned session', async () => {
    const { executor } = subject();
    const result = await executor.withSession(async (session) => {
      await executor.createBlankDocumentInSession(session, { height: 3, name: 'session-owned', width: 3 });
      return executor.executeParsedCommandInSession(session, {
        command: 'run-recipe-json',
        payload: { json: JSON.stringify(recipe), variables: {} },
      });
    });

    expect((result as { documentName: string | null }).documentName).toBe('session-owned');
  });

  it('runs strict v3 treatment artifacts with their captured look, never the live preset resolver', async () => {
    const { executor, runtime } = subject();
    await executor.createBlankDocument({ height: 3, name: 'artifact', width: 3 });
    const snapshot = captureLookPresetSnapshotV1(OP_PRESETS.find((preset) => preset.id === 'vivid')!);
    const artifact = createAiTreatmentPlanArtifact({
      createdAt: '2026-07-27T12:00:00.000Z', goal: 'Apply vivid treatment.', modelLabel: 'Test', providerLabel: 'Test',
      projectId: 'project-1', projectUpdatedAt: 1,
      recipeSnapshot: { description: 'Apply vivid treatment.', id: 'vivid-treatment', loop: 'product-cleanup', name: 'Vivid Treatment', tags: ['test'], steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] },
      selectedProjectRefIds: ['document-1'], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }], lookPresetSnapshots: [snapshot],
    });
    const editor = runtime.editor;
    editor.applyCapturedLookPreset = vi.fn();
    const policy = aiTreatmentExecutionPolicy({ command: 'run-recipe-json', payload: { artifact } }, 'rollout', 'document');
    expect(policy.executionCommand).toBeDefined();
    await expect(withAutomationRuntimeSession((session) => executor.executeParsedCommandInSession(session, policy.executionCommand))).resolves.toMatchObject({ recipeId: 'vivid-treatment' });
    expect(editor.applyCapturedLookPreset).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'vivid' }),
      undefined,
    );
    expect(editor.applyLookPreset).not.toHaveBeenCalled();
  });

  it('runs exact v2 treatment artifacts with no captured snapshots', async () => {
    const { executor } = subject();
    await executor.createBlankDocument({ height: 3, name: 'legacy', width: 3 });
    const v3 = createAiTreatmentPlanArtifact({
      createdAt: '2026-07-27T12:00:00.000Z', goal: 'Apply treatment.', modelLabel: 'Test', providerLabel: 'Test', projectId: 'project-1', projectUpdatedAt: 1,
      recipeSnapshot: { description: 'Apply treatment.', id: 'legacy-treatment', loop: 'product-cleanup', name: 'Legacy Treatment', tags: ['test'], steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] },
      selectedProjectRefIds: ['document-1'], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }],
    });
    if (v3.version !== 3) throw new Error('Expected a current AI treatment artifact.');
    const { lookPresetSnapshots: _snapshots, planFingerprint: _fingerprint, ...unsigned } = v3;
    const legacy: Omit<AiTreatmentPlanArtifactV2, 'planFingerprint'> = { ...unsigned, version: 2 };
    const artifact = { ...legacy, planFingerprint: buildAiTreatmentPlanFingerprint(legacy) };
    const policy = aiTreatmentExecutionPolicy({ command: 'run-recipe-json', payload: { artifact } }, 'rollout', 'document');
    expect(policy.executionCommand).toBeDefined();
    await expect(withAutomationRuntimeSession((session) => executor.executeParsedCommandInSession(session, policy.executionCommand))).resolves.toMatchObject({ recipeId: 'legacy-treatment' });
  });

  it('publishes replay provenance for both public and parsed artifact executor paths', async () => {
    const { executor, publishReport } = subject();
    await executor.createBlankDocument({ height: 3, name: 'provenance', width: 3 });
    const artifactRecipe: AutomationRecipe = {
      description: 'Apply a deterministic treatment.',
      id: 'replay-provenance',
      loop: 'product-cleanup',
      name: 'Replay Provenance',
      steps: [
        { type: 'apply-photo-action', action: 'denoise' },
        { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } },
      ],
      tags: ['test'],
    };
    const artifact = createAiTreatmentPlanArtifact({
      createdAt: '2026-07-27T12:00:00.000Z', goal: 'Do not publish this goal.', modelLabel: 'Test', providerLabel: 'Test', projectId: 'project-secret', projectUpdatedAt: 1,
      recipeSnapshot: artifactRecipe, selectedProjectRefIds: ['target-secret'], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }],
    });
    const provenance = { kind: 'ai-treatment-plan-replay', planFingerprint: artifact.planFingerprint };

    const publicResult = await executor.runAiTreatmentArtifact(artifact);
    const domResult = await executor.withSession((session) => executor.executeParsedCommandInSession(session, {
      command: 'run-ai-treatment-artifact',
      payload: { artifact: JSON.stringify(artifact) },
    }, 'dom-event'));

    expect(publishReport).toHaveBeenCalledTimes(2);
    expect(publishReport).toHaveBeenNthCalledWith(1, 'run', expect.objectContaining({ recipeId: artifactRecipe.id }), 'browser-api', provenance);
    expect(publishReport).toHaveBeenNthCalledWith(2, 'run', expect.objectContaining({ recipeId: artifactRecipe.id }), 'dom-event', provenance);
    expect(publicResult).not.toHaveProperty('source');
    expect(publicResult).not.toHaveProperty('provenance');
    expect(domResult).not.toHaveProperty('source');
    expect(domResult).not.toHaveProperty('provenance');
  });

  it('threads a DOM report source through nested create, variant, and task-pack routes', async () => {
    const taskPackResult = {
      documentName: 'task-pack',
      exportFiles: [],
      notes: [],
      parameters: {},
      recipeId: 'task-pack',
      recipeName: 'Task Pack',
      steps: [],
    } satisfies Awaited<ReturnType<AutomationMutationExecutor['runRecipe']>>;
    const runTaskPack = vi.fn(async () => taskPackResult);
    const { executor, publishReport } = subject({ runTaskPack });
    const session = {
      runRecipe: vi.fn(async () => taskPackResult),
      runVariantQueue: vi.fn(async () => ({
        exportFiles: [],
        notes: [],
        processedVariantCount: 1,
        recipeId: recipe.id,
        recipeName: recipe.name,
        variants: [],
      })),
    } as unknown as AutomationRuntimeSession;

    await executor.executeParsedCommandInSession(session, {
      command: 'create-and-run-recipe-json',
      payload: {
        document: { height: 3, name: 'dom-create-run', width: 3 },
        json: JSON.stringify(recipe),
      },
    }, 'dom-event');
    await executor.executeParsedCommandInSession(session, {
      command: 'run-recipe-json-variants',
      payload: {
        jobs: [{ name: 'DOM variant', variables: {} }],
        json: JSON.stringify(recipe),
      },
    }, 'dom-event');
    await executor.executeParsedCommandInSession(session, {
      command: 'run-task-pack-by-id',
      payload: { id: 'thumbnail-ab-test-pack' },
    }, 'dom-event');

    expect(publishReport).toHaveBeenNthCalledWith(1, 'run', expect.any(Object), 'dom-event');
    expect(publishReport).toHaveBeenNthCalledWith(2, 'variants', expect.any(Object), 'dom-event');
    expect(runTaskPack).toHaveBeenCalledWith(
      'thumbnail-ab-test-pack',
      expect.any(Object),
      'dom-event',
    );
  });

  it('holds the automation session until an asynchronous registered editor command settles', async () => {
    let finish!: (value: unknown) => void;
    const commandDone = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    const getEditorCommands = vi.fn(() => [{
      automation: {
        id: 'editor.file.try-sample-editable-type',
        requiresConfirmation: false,
        requiresInput: false,
        sideEffect: 'reversible-edit' as const,
        sideEffectSource: 'declared' as const,
      },
      enabled: true,
      group: 'File',
      id: 'try-sample-editable-type',
      run: () => commandDone,
      title: 'Try Sample: Editable Type',
    }]);
    const { executor } = subject({ getEditorCommands });

    let settled = false;
    const running = executor.runEditorCommand({ id: 'editor.file.try-sample-editable-type' }).then((result) => {
      settled = true;
      return result;
    });

    await Promise.resolve();
    expect(settled).toBe(false);
    finish({ status: 'applied' });
    await expect(running).resolves.toMatchObject({ outcome: 'completed' });
  });

  it('rejects a programmatic editor command before lookup while a document transition is active', async () => {
    const getEditorCommands = vi.fn(() => []);
    const { executor } = subject({
      assertDocumentTransitionIdle: () => {
        throw new Error('A document tab is still loading; wait before changing the editor document.');
      },
      getEditorCommands,
    });

    await expect(executor.runEditorCommand({ id: 'editor.edit.undo' }))
      .rejects.toThrow('document tab is still loading');
    expect(getEditorCommands).not.toHaveBeenCalled();
  });
});
