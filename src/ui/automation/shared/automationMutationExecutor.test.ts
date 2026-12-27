import { registerPendingFullResolutionUpgrade, forgetFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { describe, expect, it, vi } from 'vitest';

import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { withAutomationRuntimeSession, type AutomationRuntime, type AutomationRuntimeSession } from '@/lib/automation/recipe/runtime';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { buildAiTreatmentPlanFingerprint, createAiTreatmentPlanArtifact, type AiTreatmentPlanArtifactV2 } from '@/lib/automation/project/aiTreatmentPlan';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/captureLookPresetSnapshot';
import { OP_PRESETS } from '@/engine/ops/presets';
import { aiTreatmentExecutionPolicy } from '@/lib/automation/project/aiTreatmentRun';
import { editorCommandAutomationMeta, type EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { CLIPBOARD_COPY } from '@/lib/clipboard/clipboardCopy';
import { createBlankDocument } from '@/model/Document';
import { registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { setCropDrawHorizonActive, useCropSession } from '@/tools/cropSession';
import { cropPresetCommands } from '@/lib/command/cropPresetCommands';
import { lookCommand } from '@/ui/layout/menuBar/lookCommand';
import { layerValueCommand } from '@/ui/layout/menuBar/layerValueCommand';
import { pasteClipboardImage } from '@/ui/canvas/hooks/pasteInto';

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

const colorRangeParameters = { antialias: false, color: '#ffffff', criterion: 'green', feather: 2, mode: 'replace', threshold: 20 };

function parameterCommand(run: () => unknown, overrides: Partial<EditorCommandSource> = {}): EditorCommandSource {
  return {
    automation: editorCommandAutomationMeta('Select', 'Color Range…', { id: 'editor.select.color-range', requiresInput: true }),
    enabled: true, group: 'Select', id: 'color-range', run, title: 'Color Range…', ...overrides,
  };
}

function revisionStatus(revision: number): AutomationEditorStatus {
  return { ...status('photo'), document: { id: 'photo', name: 'Photo', width: 64, height: 48, dpi: 72, revision } };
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
  it('refuses every mutation entry while full resolution is pending and allows a retry after upgrade', async () => {
    let resolve!: () => void;
    registerPendingFullResolutionUpgrade('photo', new Promise<void>(done => { resolve = done; }));
    const run = vi.fn();
    const open = vi.fn();
    const task = vi.fn();
    const { executor, runtime, createBlankDocument } = subject({
      getStatus: () => revisionStatus(1),
      getEditorCommands: () => [parameterCommand(run)],
      openImageDataUrl: open, openProjectDocument: open, runTaskPack: task,
    });
    try {
      const calls = [
        () => executor.createBlankDocument({ width: 10, height: 10 }),
        () => executor.openImageDataUrl({ dataUrl: 'data:image/png;base64,AAAA', name: 'Photo' }),
        () => executor.openProjectDocument('project', 'ref'),
        () => executor.correctPhotoTone({} as Parameters<typeof executor.correctPhotoTone>[0]),
        () => executor.runEditorCommand({ id: 'editor.select.color-range', parameters: colorRangeParameters }),
        () => executor.runRecipe(recipe),
        () => executor.runRecipeVariants(recipe, []),
        () => executor.runTaskPack('task'),
      ];
      for (const call of calls) await expect(call()).rejects.toThrow(FULL_RESOLUTION_COPY.pending);
      expect(run).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled(); expect(task).not.toHaveBeenCalled();
      expect(createBlankDocument).not.toHaveBeenCalled();
      expect(runtime.editor.addTextLayer).not.toHaveBeenCalled();
      resolve(); await Promise.resolve();
      await executor.createBlankDocument({ width: 10, height: 10 });
      expect(createBlankDocument).toHaveBeenCalledOnce();
    } finally { resolve(); forgetFullResolutionUpgrade('photo'); }
  });

  it.each([false, true])('reports a witnessed parameterized command as completed (asynchronous: %s)', async (asynchronous) => {
    let revision = 1;
    const run = () => {
      revision += 1;
      const receipt = { sideEffect: 'document', status: 'applied', documentRevisionBefore: 1, documentRevisionAfter: 2 };
      return asynchronous ? Promise.resolve(receipt) : receipt;
    };
    const { executor } = subject({ getEditorCommands: () => [parameterCommand(run)], getStatus: () => revisionStatus(revision) });
    await expect(executor.runEditorCommand({ id: 'editor.select.color-range', parameters: colorRangeParameters })).resolves.toMatchObject({ outcome: 'completed', status: { document: { revision: 2 } } });
  });

  it.each([undefined, false, Promise.resolve(undefined), { status: 'applied' }])('refuses a parameterized command without a completion receipt: %j', async (receipt) => {
    const { executor } = subject({ getEditorCommands: () => [parameterCommand(() => receipt)] });
    await expect(executor.runEditorCommand({ id: 'editor.select.color-range', parameters: colorRangeParameters })).rejects.toMatchObject({ code: 'run-result-unverified' });
  });

  it.each([false, true])('refuses a fabricated parameterized revision receipt (document changed: %s)', async (change) => {
    let revision = 1;
    const run = () => {
      if (change) revision = 2;
      return { sideEffect: 'document', documentRevisionBefore: 9, documentRevisionAfter: 10 };
    };
    const { executor } = subject({ getEditorCommands: () => [parameterCommand(run)], getStatus: () => revisionStatus(revision) });
    await expect(executor.runEditorCommand({ id: 'editor.select.color-range', parameters: colorRangeParameters })).rejects.toMatchObject({ code: 'run-result-unverified' });
  });

  it.each([undefined, false, Promise.resolve(undefined)])('reports an unwitnessed legacy callback as unverified: %j', async (result) => {
    const source = parameterCommand(() => result, { automation: editorCommandAutomationMeta('Image', 'Legacy', { id: 'editor.image.legacy' }) });
    const { executor } = subject({ getEditorCommands: () => [source], getStatus: () => revisionStatus(1) });
    await expect(executor.runEditorCommand({ id: 'editor.image.legacy' })).resolves.toMatchObject({ outcome: 'unverified' });
  });

  it('never uses a workspace status change as proof of a document edit', async () => {
    let changed = false;
    const source = parameterCommand(() => { changed = true; }, { automation: editorCommandAutomationMeta('Image', 'Legacy', { id: 'editor.image.legacy' }) });
    const { executor } = subject({ getEditorCommands: () => [source], getStatus: () => ({ ...revisionStatus(1), activeTool: changed ? 'brush' : 'move' }) });
    await expect(executor.runEditorCommand({ id: 'editor.image.legacy' })).resolves.toMatchObject({ outcome: 'unverified' });
  });

  it('preserves closed preparation refusal codes through the public executor', async () => {
    const { executor } = subject({ getEditorCommands: () => [parameterCommand(vi.fn())] });
    await expect(executor.runEditorCommand({ id: 'editor.select.color-range', parameters: { ...colorRangeParameters, threshold: 256 } })).rejects.toMatchObject({ code: 'params-out-of-bounds' });
    await expect(executor.runEditorCommand({ id: 'editor.select.color-range' })).rejects.toMatchObject({ code: 'input-required' });
    const disabled = subject({ getEditorCommands: () => [parameterCommand(vi.fn(), { enabled: false })] }).executor;
    await expect(disabled.runEditorCommand({ id: 'editor.select.color-range', parameters: colorRangeParameters })).rejects.toMatchObject({ code: 'command-disabled' });
    const destructive = subject({ getEditorCommands: () => [parameterCommand(vi.fn(), { automation: editorCommandAutomationMeta('Select', 'Color Range…', { id: 'editor.select.color-range', requiresInput: true, sideEffect: 'destructive' }) })] }).executor;
    await expect(destructive.runEditorCommand({ id: 'editor.select.color-range', parameters: colorRangeParameters })).rejects.toMatchObject({ code: 'confirmation-required' });
  });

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
    await expect(running).resolves.toMatchObject({ outcome: 'unverified' });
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

  it('finishes Paste through runEditorCommand without deadlocking the execution gate, and explains when nothing is on the clipboard', async () => {
    const previous = useEditorStore.getState();
    const base = createBlankDocument(10, 10);
    useEditorStore.setState({ document: base, hubOpen: false });
    try {
      let clipboardFile: File | null = new File([new Uint8Array([1])], 'pasted.png', { type: 'image/png' });
      const showToast = vi.fn();
      const openImage = vi.fn(async (_file: File, mode: 'open' | 'place', options: { executionGateAlreadyOwned?: boolean }) => {
        const apply = async () => {
          const current = useEditorStore.getState().document!;
          useEditorStore.setState({
            document: mode === 'open' ? createBlankDocument(10, 10) : { ...current, revision: current.revision + 1 },
            hubOpen: false,
          });
          return true;
        };
        // Mirrors `openImageInDocumentTab`: re-entering `automationExecutionGate.runExclusive` here deadlocks `runEditorCommand`.
        return options.executionGateAlreadyOwned ? apply() : automationExecutionGate.runExclusive(apply);
      });
      const pasteSource: EditorCommandSource = {
        automation: editorCommandAutomationMeta('Edit', 'Paste Photo', {
          id: 'editor.edit.paste-place-image', sideEffect: 'external',
        }),
        enabled: true,
        group: 'Edit',
        id: 'paste-place-image',
        run: () => pasteClipboardImage({ readFile: async () => clipboardFile, openImage, showToast, into: false }),
        title: 'Paste Photo',
      };
      const { executor } = subject({
        getEditorCommands: () => [pasteSource],
        getStatus: () => {
          const doc = useEditorStore.getState().document;
          const status = revisionStatus(doc?.revision ?? 0);
          return doc ? { ...status, document: { ...status.document!, id: doc.id } } : status;
        },
      });

      const result = await executor.runEditorCommand({ id: 'editor.edit.paste-place-image', confirmed: true });
      expect(result.outcome).toBe('completed');
      expect(result.status.document?.revision).toBe(base.revision + 1);
      expect(openImage).toHaveBeenCalledWith(clipboardFile, 'place', expect.objectContaining({ executionGateAlreadyOwned: true, pasted: true }));

      // Opening a new tab from Start when the previous tab had the same starting revision also completes cleanly.
      useEditorStore.setState({ document: createBlankDocument(10, 10), hubOpen: true });
      const opened = await executor.runEditorCommand({ id: 'editor.edit.paste-place-image', confirmed: true });
      expect(opened.outcome).toBe('completed');
      expect(opened.status.document?.id).not.toBe(opened.statusBefore.document?.id);

      clipboardFile = null;
      await expect(executor.runEditorCommand({ id: 'editor.edit.paste-place-image', confirmed: true }))
        .rejects.toMatchObject({ code: 'run-no-op', reason: CLIPBOARD_COPY.noImage });
    } finally {
      useEditorStore.setState({ document: previous.document, hubOpen: previous.hubOpen });
    }
  });

  it('says that an adjustment added without values changes nothing yet, and says nothing of one that already works', async () => {
    const before = useEditorStore.getState().document;
    const add = (type: 'exposure' | 'posterize', title: string): EditorCommandSource => ({
      automation: editorCommandAutomationMeta('Image', title), enabled: true, group: 'Image', id: type, title,
      run: () => useEditorStore.getState().addEffectToActiveLayer(type),
    });
    const { executor } = subject({
      getEditorCommands: () => [add('exposure', 'Exposure'), add('posterize', 'Posterize')],
      getStatus: () => revisionStatus(useEditorStore.getState().document?.revision ?? 0),
    });
    useEditorStore.setState({ document: createBlankDocument(10, 10) });
    try {
      const untouched = await executor.runEditorCommand({ id: 'editor.image.exposure' });
      expect(untouched.outcome).toBe('completed');
      expect(untouched.reason).toContain('changes nothing');
      const working = await executor.runEditorCommand({ id: 'editor.image.posterize' });
      expect(working.outcome).toBe('completed');
      expect(working.reason).toBeUndefined();
    } finally {
      useEditorStore.setState({ document: before });
    }
  });

  it('hydrates spilled Undo and Redo steps inside editorStore, handles pending commits, queued loads, and mid-load refusals', async () => {
    const previous = useEditorStore.getState();
    const original = createBlankDocument(2400, 1600, 'Big');
    const resized = { ...createBlankDocument(1200, 800, 'Big'), id: original.id, revision: original.revision + 1 };
    const painted = { ...createBlankDocument(1200, 800, 'Big'), id: original.id, revision: original.revision + 2 };
    let resident = false;
    let hydrateOk = true;
    let hydrateCalls = 0;
    let beginSpillCalls = 0;
    let releaseHydrate: (() => void) | null = null;
    let notifyHydrateStarted: (() => void) | null = null;
    const waitForHydrateStart = () => new Promise<void>((resolve) => { notifyHydrateStarted = resolve; });
    const flushHydrate = () => { const fn = releaseHydrate; releaseHydrate = null; fn?.(); };
    let holdHydrate = false;
    let allowReplay = true;
    const stepCommand = {
      label: 'Image size',
      do: () => useEditorStore.setState({ document: resized }),
      undo: () => useEditorStore.setState({ document: original }),
      spill: {
        prefetch: false as const,
        canSpill: () => resident,
        residentMemoryBytes: () => 0,
        needsHydration: () => !resident,
        beginSpill: async () => { beginSpillCalls += 1; resident = false; return true; },
        hydrate: async () => {
          hydrateCalls += 1;
          if (holdHydrate) {
            await new Promise<void>((resolve) => {
              releaseHydrate = resolve;
              notifyHydrateStarted?.();
              notifyHydrateStarted = null;
            });
          } else {
            await Promise.resolve();
          }
          if (!hydrateOk) return false;
          resident = true;
          return true;
        },
      },
    };
    const statusFromStore = (): AutomationEditorStatus => {
      const doc = useEditorStore.getState().document;
      return doc
        ? { ...status('photo'), document: { id: doc.id, name: doc.name, width: doc.width, height: doc.height, dpi: doc.dpi, revision: doc.revision } }
        : status('none');
    };
    const undoSource: EditorCommandSource = {
      automation: editorCommandAutomationMeta('Edit', 'Undo', { id: 'editor.edit.undo', sideEffect: 'reversible-edit' }),
      enabled: true, group: 'Edit', id: 'undo', title: 'Undo',
      run: () => useEditorStore.getState().stepHistoryForAutomation('undo', () => allowReplay),
    };
    const redoSource: EditorCommandSource = {
      automation: editorCommandAutomationMeta('Edit', 'Redo', { id: 'editor.edit.redo', sideEffect: 'reversible-edit' }),
      enabled: true, group: 'Edit', id: 'redo', title: 'Redo',
      run: () => useEditorStore.getState().stepHistoryForAutomation('redo', () => allowReplay),
    };
    const { executor } = subject({
      getEditorCommands: () => [undoSource, redoSource],
      getStatus: statusFromStore,
    });
    try {
      useEditorStore.setState({
        document: resized,
        history: { ...previous.history, undoStack: [stepCommand], redoStack: [], estimatedMemoryBytes: 0 },
      });

      // Pending raster commit above a spilled checkpoint settles and undoes the raster edit without hydrating or leaking the checkpoint.
      useEditorStore.setState({ document: painted });
      const unregisterPending = registerPendingRasterCommit(() => {
        const before = useEditorStore.getState().history;
        useEditorStore.setState({
          document: painted,
          history: {
            ...before,
            undoStack: [...before.undoStack, {
              label: 'Paint',
              do: () => useEditorStore.setState({ document: painted }),
              undo: () => useEditorStore.setState({ document: resized }),
            }],
          },
        });
      });
      try {
        const undonePaint = await executor.runEditorCommand({ id: 'editor.edit.undo' });
        expect(undonePaint.outcome).toBe('completed');
        expect(hydrateCalls).toBe(0);
        expect(resident).toBe(false);
        expect(undonePaint.status.document?.revision).toBe(resized.revision);
      } finally {
        unregisterPending();
      }

      // Failed hydration changes nothing -> must stay unverified.
      hydrateOk = false;
      const failedUndo = await executor.runEditorCommand({ id: 'editor.edit.undo' });
      expect(failedUndo.outcome).toBe('unverified');
      expect(failedUndo.status.document?.width).toBe(1200);

      // Refusal after hydration (e.g. text edit opened mid-load) skips replay, re-spills checkpoint, and stays unverified.
      hydrateOk = true;
      holdHydrate = true;
      const refusedStarted = waitForHydrateStart();
      const refusedPromise = executor.runEditorCommand({ id: 'editor.edit.undo' });
      await refusedStarted;
      allowReplay = false;
      flushHydrate();
      const refusedUndo = await refusedPromise;
      expect(refusedUndo.outcome).toBe('unverified');
      expect(beginSpillCalls).toBeGreaterThan(0);
      expect(resident).toBe(false);
      allowReplay = true;
      holdHydrate = false;

      // Successful hydration completes Undo and restores original size before returning.
      const undone = await executor.runEditorCommand({ id: 'editor.edit.undo' });
      expect(undone.outcome).toBe('completed');
      expect(undone.status.document).toMatchObject({ width: 2400, height: 1600, revision: original.revision });

      // Spill again before Redo, then verify Redo hydrates and completes with resized dimensions.
      resident = false;
      const redone = await executor.runEditorCommand({ id: 'editor.edit.redo' });
      expect(redone.outcome).toBe('completed');
      expect(redone.status.document).toMatchObject({ width: 1200, height: 800, revision: resized.revision });

      // Automation Undo arriving while a spilled Undo is already hydrating queues behind it and resolves after replaying both steps.
      const baseDoc = { ...createBlankDocument(3200, 2400, 'Big'), id: original.id, revision: original.revision - 1 };
      const baseStep = {
        label: 'Initial size',
        do: () => useEditorStore.setState({ document: original }),
        undo: () => useEditorStore.setState({ document: baseDoc }),
      };
      useEditorStore.setState({
        document: resized,
        history: { ...previous.history, undoStack: [baseStep, stepCommand], redoStack: [], estimatedMemoryBytes: 0 },
      });
      resident = false;
      holdHydrate = true;
      const queuedStarted = waitForHydrateStart();
      useEditorStore.getState().undo('press');
      await queuedStarted;
      const queuedUndoPromise = executor.runEditorCommand({ id: 'editor.edit.undo' });
      await Promise.resolve();
      flushHydrate();
      const queuedUndo = await queuedUndoPromise;
      expect(queuedUndo.outcome).toBe('completed');
      expect(queuedUndo.status.document).toMatchObject({ width: 3200, height: 2400, revision: baseDoc.revision });
    } finally {
      useEditorStore.setState({ document: previous.document, history: previous.history });
    }
  });

  it('verifies Crop bar choices while Crop is already open, rolls back turnTo on refusal, and preserves void no-values wrapper returns', async () => {
    const previous = useEditorStore.getState();
    const previousCrop = useCropSession.getState();
    const doc = createBlankDocument(800, 600, 'Crop');
    let allowStart = true;
    const cropSources = cropPresetCommands(() => allowStart, true).map((cmd): EditorCommandSource => ({
      automation: editorCommandAutomationMeta(cmd.group, cmd.title, { id: 'editor.' + cmd.id.replace(/:/g, '.'), sideEffect: 'view' }),
      enabled: cmd.enabled, group: cmd.group, id: cmd.id, run: cmd.run, title: cmd.title,
    }));
    const noOpEdit: EditorCommandSource = {
      automation: editorCommandAutomationMeta('Image', 'No-op Edit', { id: 'editor.image.noop', sideEffect: 'reversible-edit' }),
      enabled: true, group: 'Image', id: 'noop', title: 'No-op Edit',
      run: () => undefined,
    };
    const statusFromStore = (): AutomationEditorStatus => {
      const state = useEditorStore.getState();
      return {
        ...revisionStatus(state.document?.revision ?? 0),
        activeTool: state.activeTool,
      };
    };
    const { executor } = subject({
      getEditorCommands: () => [...cropSources, noOpEdit],
      getStatus: statusFromStore,
    });
    try {
      useEditorStore.setState({ document: doc, activeTool: 'move', toolOptions: { ...previous.toolOptions, cropAspectRatio: 'free' } });
      useCropSession.setState({ custom: false, flipped: false, constrain: true, turnTo: null });
      setCropDrawHorizonActive(false);

      // 1st choice opens Crop with Square -> invoked.
      expect((await executor.runEditorCommand({ id: 'editor.tool-options.crop.square' })).outcome).toBe('invoked');
      // 2nd choice while Crop is already open changes ratio to 16:9 -> invoked.
      expect((await executor.runEditorCommand({ id: 'editor.tool-options.crop.16-9' })).outcome).toBe('invoked');
      // Repeating the exact same choice does nothing -> MUST stay unverified.
      expect((await executor.runEditorCommand({ id: 'editor.tool-options.crop.16-9' })).outcome).toBe('unverified');
      // Switching to Straighten while Crop is open changes horizon mode -> invoked.
      expect((await executor.runEditorCommand({ id: 'editor.tool-options.crop.straighten' })).outcome).toBe('invoked');
      // Repeating Straighten while already in Straighten does nothing -> MUST stay unverified.
      expect((await executor.runEditorCommand({ id: 'editor.tool-options.crop.straighten' })).outcome).toBe('unverified');
      // Switching back to Original Ratio exits drawHorizon -> invoked.
      expect((await executor.runEditorCommand({ id: 'editor.tool-options.crop.original' })).outcome).toBe('invoked');
      // A refused start leaves state unchanged -> MUST stay unverified.
      allowStart = false;
      expect((await executor.runEditorCommand({ id: 'editor.tool-options.crop.4-5' })).outcome).toBe('unverified');
      // Refused Straighten with armed turnTo restores turnTo and stays unverified.
      useCropSession.setState({ turnTo: 0.15 });
      expect((await executor.runEditorCommand({ id: 'editor.tool-options.crop.straighten' })).outcome).toBe('unverified');
      expect(useCropSession.getState().turnTo).toBe(0.15);
      // A reversible-edit command that does nothing -> MUST stay unverified.
      expect((await executor.runEditorCommand({ id: 'editor.image.noop' })).outcome).toBe('unverified');
      // UI-opening calls through lookCommand / layerValueCommand return undefined even if open() returns a Promise.
      expect(lookCommand('select-sky', null, (() => Promise.resolve('ui')) as unknown as () => void)()).toBeUndefined();
      expect(layerValueCommand('setOpacity', (() => Promise.resolve('ui')) as unknown as () => void)()).toBeUndefined();
    } finally {
      useEditorStore.setState({ document: previous.document, activeTool: previous.activeTool, toolOptions: previous.toolOptions });
      useCropSession.setState(previousCrop);
      setCropDrawHorizonActive(false);
    }
  });
});
