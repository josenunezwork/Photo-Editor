import { PROJECT_RECIPE_OUTPUT_COPY } from './projectRecipeOutputCopy';
import { registerPendingFullResolutionUpgrade, forgetFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  automationExportFileName,
  materializeProjectDocuments,
  runAutomationBatch,
  runAutomationProjectBatch,
  runAutomationProjectBatchWhileExclusive,
  runAutomationRecipe,
  runAutomationRecipeWhileExclusive,
  runAutomationVariantQueue,
  withAutomationRuntimeSession,
  type AutomationRuntime,
  type AutomationRunGuard,
  type AutomationRuntimeSession, type ProjectDocumentMaterializationDeps,
} from './runtime';
import {
  automationBatchReportMarkdown, automationRunReportMarkdown,
  automationVariantReportMarkdown
} from './automationRunReports';
import { automationExecutionGate } from './executionGate';
import type { AutomationRecipe } from './recipeTypes';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/captureLookPresetSnapshot';
import type { CanvasActionOutcome } from '@/lib/automation/agent/canvasPort';
import type { AutomationDocumentMutationAuthority } from '@/lib/automation/agent/canvasPort';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { ProjectSnapshotCapacityError } from '@/lib/library/projectDocuments';
import { PhotoLeftAloneError, TOO_LARGE_MESSAGE } from '@/lib/project/layersLeftOut';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { captureSourceFileContentWitness } from '@/lib/automation/core/sourceFileWitness';

const runtimeSource = readFileSync(resolve(import.meta.dirname, 'runtime.ts'), 'utf8');

function appliedPhotoOutcome(historyLabel: string): CanvasActionOutcome {
  return {
    documentRevisionAfter: 2,
    documentRevisionBefore: 1,
    historyLabel,
    sideEffect: 'document',
    status: 'applied',
  };
}

function testMutationAuthority(): AutomationDocumentMutationAuthority {
  return Object.freeze({
    assertActive: () => undefined,
    isolationToken: Object.freeze({}) as never,
  });
}

function makeRuntime(calls: string[]): AutomationRuntime {
  return {
    actions: {
      exportComposite: async (request) => {
        calls.push('export:' + request.fileName + ':' + request.format + ':' + (request.background ?? 'none'));
      },
      adaptiveEqualize: async () => {
        calls.push('photo:adaptive-equalize');
        return appliedPhotoOutcome('Adaptive equalize');
      },
      dehazeImage: async () => {
        calls.push('photo:dehaze');
        return appliedPhotoOutcome('Dehaze');
      },
      denoiseImage: async () => {
        calls.push('photo:denoise');
        return appliedPhotoOutcome('Non-local means denoise');
      },
      oilPaintImage: async () => {
        calls.push('photo:oil-paint');
        return appliedPhotoOutcome('Anisotropic Kuwahara');
      },
      fitToWindow: () => calls.push('fit'),
      withTransientImageDocument: async (file, callback) => {
        calls.push('open:' + file.name);
        return callback({
          assertActive: () => undefined,
          documentId: 'document-' + file.name,
          leaseId: 'lease-' + file.name,
          mutationAuthority: testMutationAuthority(),
          sourceDocumentId: 'source-document',
          sourceTabId: 'source-tab',
          tabId: 'tab-' + file.name,
        });
      },
      withRevertedDocumentState: async (callback) => callback({
        assertActive: () => undefined,
        documentId: 'source-document',
        leaseId: 'variant-lease',
        sourceDocumentId: 'source-document',
        sourceTabId: 'source-tab',
        tabId: 'source-tab',
      }),
      resizeCanvas: (request) => {
        calls.push('resize:' + request.width.toString() + 'x' + request.height.toString() + ':' + (request.anchor ?? 'none'));
      },
      showToast: (message, tone) => {
        calls.push('toast:' + (tone ?? 'info') + ':' + message);
      },
    },
    editor: {
      addTextLayer: (request) => calls.push('text:' + request.content + ':' + (request.name ?? 'unnamed')),
      applyLayerStylePreset: (presetId) => calls.push('layer-style:' + presetId),
      applyLookPreset: (presetId) => calls.push('look:' + presetId),
      applyTextStylePreset: (presetId) => calls.push('text-style:' + presetId),
      getDocumentName: () => 'Client launch.png',
      hasDocument: () => true,
      setBackgroundColor: (color) => calls.push('background:' + color),
      setForegroundColor: (color) => calls.push('foreground:' + color),
    },
  };
}

describe('automation runtime', () => {
  it.each([
    { type: 'apply-look-preset', presetId: 'clarity-pop' },
    { type: 'apply-layer-style-preset', presetId: 'shadow' },
    { type: 'apply-text-style-preset', presetId: 'headline' },
    { type: 'add-text-layer', text: { content: 'Sale' } },
    { type: 'resize-canvas', width: 40, height: 30 },
    { type: 'apply-photo-action', action: 'denoise' },
    { type: 'export', export: { fileSuffix: 'proof', format: 'png' } },
  ] satisfies AutomationRecipe['steps'])('refuses $type before touching a pending preview resource', async (step) => {
    let finish!: () => void;
    registerPendingFullResolutionUpgrade('pending-photo', new Promise<void>(resolve => { finish = resolve; }));
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    runtime.editor.getDocumentWitness = () => ({ documentId: 'pending-photo', revision: 1 });
    try {
      await expect(runAutomationRecipe({ id: 'full-resolution', name: 'Full Resolution', description: 'Require original pixels.', loop: 'proofing-handoff', tags: [], steps: [step] }, runtime)).rejects.toThrow(FULL_RESOLUTION_COPY.pending);
      expect(calls).toEqual([]);
    } finally { finish(); forgetFullResolutionUpgrade('pending-photo'); }
  });

  it('checkpoints after mutations and both before and after export work, before publishing its receipt', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    if (!runtime.actions) throw new Error('Expected canvas actions.');
    runtime.actions.exportComposite = async (request) => {
      calls.push('encode');
      await request.beforeDownload?.();
      calls.push('download');
    };
    const checkpoint = vi.fn(async () => undefined);
    await runAutomationRecipe({
      id: 'checkpoint-boundaries', name: 'Checkpoint Boundaries', description: 'Fence side effects.', loop: 'proofing-handoff', tags: [],
      steps: [
        { type: 'apply-look-preset', presetId: 'clarity-pop' },
        { type: 'export', export: { format: 'png', fileSuffix: 'proof' } },
      ],
    }, runtime, {}, { assertActive: () => undefined, checkpoint });
    expect(checkpoint).toHaveBeenCalledTimes(4);
    expect(checkpoint.mock.calls[checkpoint.mock.calls.length - 1]).toEqual([{ afterExternalSideEffect: true }]);
    expect(calls).toEqual(['look:clarity-pop', 'encode', 'download']);
  });

  it('prevents the external export commit when the post-encode checkpoint loses its fence', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    if (!runtime.actions) throw new Error('Expected canvas actions.');
    runtime.actions.exportComposite = async (request) => {
      calls.push('encoded');
      await request.beforeDownload?.();
      calls.push('download');
    };
    let checkpoints = 0;
    await expect(runAutomationRecipe({
      id: 'checkpoint-encode-loss', name: 'Checkpoint Encode Loss', description: 'Reject stale commit.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'export', export: { format: 'png', fileSuffix: 'proof' } }],
    }, runtime, {}, {
      assertActive: () => undefined,
      checkpoint: async () => {
        checkpoints += 1;
        if (checkpoints === 2) throw new Error('Automation job lease expired.');
      },
    })).rejects.toThrow('lease expired');
    expect(calls).toEqual(['encoded']);
  });

  it('records a completed export before surfacing cancellation and never starts a later step', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    if (!runtime.actions) throw new Error('Expected canvas actions.');
    runtime.actions.exportComposite = async (request) => {
      calls.push('encode');
      await request.beforeDownload?.();
      calls.push('download');
    };
    let cancelled = false;
    const observed: string[] = [];
    await expect(runAutomationBatch({
      id: 'export-cancel-receipt', name: 'Export Cancel Receipt', description: 'Keep known output receipts.', loop: 'proofing-handoff', tags: [],
      steps: [
        { type: 'export', export: { format: 'png', fileSuffix: 'proof' } },
        { type: 'apply-look-preset', presetId: 'clarity-pop' },
      ],
    }, [new File(['bytes'], 'cancel.png', { type: 'image/png' })], runtime, {}, {
      assertActive: () => { if (cancelled) throw new Error('Automation job was cancelled.'); },
      checkpoint: async (options) => { if (options?.afterExternalSideEffect) cancelled = true; },
    }, undefined, async (completed) => { if (completed.step.artifact) observed.push(completed.step.artifact.fileName); })).rejects.toThrow('cancelled');
    expect(calls).toEqual(['open:cancel.png', 'encode', 'download']);
    expect(observed).toHaveLength(1);
  });

  it('runs sequential session methods through one gate acquisition without hanging', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'session-sequential', name: 'Session Sequential', description: 'Run twice under one capability.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    };
    const spy = vi.spyOn(automationExecutionGate, 'runExclusive');
    let gateCalls = 0;

    try {
      await withAutomationRuntimeSession(async (session) => {
        await session.runRecipe(recipe, makeRuntime(calls));
        await session.runRecipe(recipe, makeRuntime(calls));
      });
      gateCalls = spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }

    expect(gateCalls).toBe(1);
    expect(calls).toEqual(['look:clarity-pop', 'look:clarity-pop']);
  });

  it('keeps public runs queued until an active session completes', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'session-queue', name: 'Session Queue', description: 'Keep the capability exclusive.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    };
    let releaseSession: (() => void) | undefined;
    let enteredSession: (() => void) | undefined;
    const entered = new Promise<void>((resolve) => { enteredSession = resolve; });
    const held = new Promise<void>((resolve) => { releaseSession = resolve; });

    const activeSession = withAutomationRuntimeSession(async (session) => {
      await session.runRecipe(recipe, makeRuntime(calls));
      enteredSession?.();
      await held;
      await session.runRecipe(recipe, makeRuntime(calls));
    });
    await entered;
    const queuedPublicRun = runAutomationRecipe(recipe, makeRuntime(calls));

    await Promise.resolve();
    expect(calls).toEqual(['look:clarity-pop']);
    if (!releaseSession) throw new Error('Session did not start.');
    releaseSession();
    await Promise.all([activeSession, queuedPublicRun]);

    expect(calls).toEqual(['look:clarity-pop', 'look:clarity-pop', 'look:clarity-pop']);
  });

  it('abandons a queued session on AbortSignal before the active holder releases', async () => {
    let releaseHolder: (() => void) | undefined;
    let enteredHolder: (() => void) | undefined;
    const entered = new Promise<void>((resolve) => { enteredHolder = resolve; });
    const held = new Promise<void>((resolve) => { releaseHolder = resolve; });
    const holder = withAutomationRuntimeSession(async () => {
      enteredHolder?.();
      await held;
    });
    await entered;

    const controller = new AbortController();
    let queuedStarted = false;
    const queued = withAutomationRuntimeSession(() => { queuedStarted = true; }, { signal: controller.signal });
    controller.abort();
    await expect(queued).rejects.toThrow();
    expect(queuedStarted).toBe(false);

    if (!releaseHolder) throw new Error('Holder did not start.');
    releaseHolder();
    await holder;

    let laterStarted = false;
    await withAutomationRuntimeSession(() => { laterStarted = true; });
    expect(laterStarted).toBe(true);
  });

  it('settles a guarded queued recipe before the holder releases and never starts its mutation', async () => {
    let markHolderEntered: (() => void) | undefined;
    let releaseHolder: (() => void) | undefined;
    const holderEntered = new Promise<void>((resolve) => { markHolderEntered = resolve; });
    const holderRelease = new Promise<void>((resolve) => { releaseHolder = resolve; });
    const holder = withAutomationRuntimeSession(async () => {
      markHolderEntered?.();
      await holderRelease;
    });
    await holderEntered;

    const controller = new AbortController();
    const calls: string[] = [];
    const guardedRecipe = runAutomationRecipe({
      id: 'queued-guarded-recipe', name: 'Queued Guarded Recipe', description: 'Stop before gate admission.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    }, makeRuntime(calls), {}, { assertActive: () => undefined, signal: controller.signal });

    controller.abort();
    await expect(guardedRecipe).rejects.toThrow();
    expect(calls).toEqual([]);

    if (!releaseHolder) throw new Error('Holder did not start.');
    releaseHolder();
    await holder;
  });

  it('forwards guarded batch and project entry points into abortable runtime sessions', () => {
    expect(runtimeSource).toContain('session.runBatch(recipe, files, runtime, variables, guard, observer, stepObserver),\n    { signal: guard?.signal },');
    expect(runtimeSource).toContain('session.runProjectBatch(recipe, documents, runtime, variables, deps, guard, observer, stepObserver, lookPresetSnapshots),\n    { signal: guard?.signal },');
  });

  it('releases a rejected session and rejects escaped session calls', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'session-cleanup', name: 'Session Cleanup', description: 'Close the capability on failure.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    };
    let escapedSession: AutomationRuntimeSession | undefined;

    await expect(withAutomationRuntimeSession(async (session) => {
      escapedSession = session;
      await session.runRecipe(recipe, makeRuntime(calls));
      throw new Error('session failure');
    })).rejects.toThrow('session failure');

    await expect(runAutomationRecipe(recipe, makeRuntime(calls))).resolves.toMatchObject({ recipeId: 'session-cleanup' });
    if (!escapedSession) throw new Error('Expected a session to escape for this test.');
    await expect(escapedSession.runRecipe(recipe, makeRuntime(calls))).rejects.toThrow('no longer active');
  });

  it('builds stable export file names from document names and suffixes', () => {
    expect(automationExportFileName('Client launch.png', 'social square', 'jpg')).toBe('Client launch-social-square.jpg');
    expect(automationExportFileName('  ', '  ', 'png')).toBe('Untitled-automation.png');
  });

  it('runs editable, canvas, export, and note steps through the provided adapters', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'agent-proof',
      name: 'Agent Proof',
      description: 'Exercise the automation runtime.',
      loop: 'proofing-handoff',
      tags: ['agent'],
      steps: [
        { type: 'apply-look-preset', presetId: 'clarity-pop' },
        { type: 'apply-photo-action', action: 'dehaze' },
        { type: 'add-text-layer', text: { content: 'Launch', name: 'Headline', fontSize: 64 } },
        { type: 'apply-layer-style-preset', presetId: 'soft-shadow' },
        { type: 'apply-text-style-preset', presetId: 'text-poster' },
        { type: 'set-foreground-color', color: '#112233' },
        { type: 'set-background-color', color: '#ffffff' },
        { type: 'resize-canvas', width: 1080, height: 1080, anchor: 'center' },
        { type: 'fit-to-window' },
        { type: 'export', export: { fileSuffix: 'proof', format: 'jpeg', background: 'white', quality: 0.9 } },
        { type: 'operator-note', note: 'Check logo placement before delivery.' },
      ],
    };

    const result = await runAutomationRecipe(recipe, makeRuntime(calls));

    expect(result).toMatchObject({ recipeId: 'agent-proof', recipeName: 'Agent Proof' });
    expect(result.documentName).toBe('Client launch.png');
    expect(result.exportFiles).toEqual(['Client launch-proof.jpg']);
    expect(result.notes).toEqual(['Check logo placement before delivery.']);
    expect(result.parameters).toEqual({});
    expect(result.steps).toHaveLength(recipe.steps.length);
    expect(result.steps[9]?.artifact).toMatchObject({ fileName: 'Client launch-proof.jpg', format: 'jpeg', scale: 1 });
    expect(result.steps[result.steps.length - 1]?.status).toBe('noted');
    expect(automationRunReportMarkdown(result)).toContain('## Exports\n\n- Client launch-proof.jpg');
    expect(automationRunReportMarkdown(result)).toContain('## Operator Notes\n\n- Check logo placement before delivery.');
    expect(calls).toEqual([
      'look:clarity-pop',
      'photo:dehaze',
      'text:Launch:Headline',
      'layer-style:soft-shadow',
      'text-style:text-poster',
      'foreground:#112233',
      'background:#ffffff',
      'resize:1080x1080:center',
      'fit',
      'export:Client launch-proof.jpg:jpeg:white',
      'toast:info:Check logo placement before delivery.',
    ]);
  });

  it('forwards a run-local cancellation fence into a queued photo action and refuses the next step', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    if (!runtime.actions) throw new Error('Expected canvas actions.');
    let release: (() => void) | undefined;
    let started: (() => void) | undefined;
    const deferred = new Promise<void>((resolve) => { release = resolve; });
    const began = new Promise<void>((resolve) => { started = resolve; });
    let active = true;
    const controller = new AbortController();
    runtime.actions.denoiseImage = async (options) => {
      started?.();
      await deferred;
      options?.assertActive?.();
      if (options?.signal?.aborted) throw new Error('cancelled');
      calls.push('photo:denoise-committed');
      return appliedPhotoOutcome('Non-local means denoise');
    };

    const running = runAutomationRecipe({
      id: 'queued-stop', name: 'Queued Stop', description: 'Stop before deferred pixels run.', loop: 'product-cleanup', tags: [],
      steps: [
        { type: 'apply-photo-action', action: 'denoise' },
        { type: 'operator-note', note: 'must not run' },
      ],
    }, runtime, {}, {
      assertActive: () => { if (!active) throw new Error('agent-run-stopped'); },
      signal: controller.signal,
    });
    await began;
    active = false;
    controller.abort();
    release?.();

    await expect(running).rejects.toThrow('agent-run-stopped');
    expect(calls).not.toContain('photo:denoise-committed');
    expect(calls).not.toContain('note:must not run');
  });

  it('emits same-document revision proofs for text and canvas-size mutations', async () => {
    const calls: string[] = [];
    const value = makeRuntime(calls);
    let revision = 7;
    value.editor.getDocumentWitness = () => ({ documentId: 'active-document', revision });
    const addTextLayer = value.editor.addTextLayer;
    value.editor.addTextLayer = (request) => { addTextLayer(request); revision += 1; };
    if (!value.actions) throw new Error('Expected canvas actions.');
    const resizeCanvas = value.actions.resizeCanvas;
    value.actions.resizeCanvas = (request) => { resizeCanvas(request); revision += 1; };
    const recipe: AutomationRecipe = {
      id: 'witnessed-mutations', name: 'Witnessed Mutations', description: 'Produce evidence.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'add-text-layer', text: { content: 'Sale' } }, { type: 'resize-canvas', width: 1000, height: 1000 }],
    };
    const result = await runAutomationRecipe(recipe, value);
    expect(result.steps.map((step) => step.outcome)).toEqual([
      expect.objectContaining({ documentRevisionBefore: 7, documentRevisionAfter: 8, sideEffect: 'document', status: 'applied' }),
      expect.objectContaining({ documentRevisionBefore: 8, documentRevisionAfter: 9, sideEffect: 'document', status: 'applied' }),
    ]);
    expect(result.steps[1]?.documentWitnessAfter).toEqual({ documentId: 'active-document', revision: 9 });
  });

  it('takes the photo’s saved selections along with a Canvas Size step', async () => {
    const { useEditorStore } = await import('@/state/editorStore');
    const store = useEditorStore.getState;
    store().setDocument(createDocument({ id: 'recipe-photo', name: 'Photo', width: 4, height: 4, layers: [createRasterLayer({ name: 'Photo', width: 4, height: 4 })] }));
    store().selectAll();
    store().saveActiveSelection('All');
    store().selectNone();
    const isolationToken = store().acquireDocumentIsolation('recipe-photo');
    const value = makeRuntime([]);
    value.actions!.resizeCanvas = ({ anchor, height, width }) => { store().resizeCanvas(width, height, anchor, { isolationToken }); };
    await automationExecutionGate.runExclusive(() => runAutomationRecipeWhileExclusive({ id: 'larger', name: 'Larger', description: 'Larger.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'resize-canvas', width: 8, height: 8, anchor: 'center' }] }, value, {}, undefined, undefined, undefined, { ...testMutationAuthority(), isolationToken }));
    const { document, savedSelections } = store();
    expect(document).toMatchObject({ width: 8, height: 8 });
    expect(savedSelections['recipe-photo']![0]).toMatchObject({ width: 8, height: 8, bounds: { x: 2, y: 2, w: 4, h: 4 } });
    store().releaseDocumentIsolation(isolationToken, () => true);
    store().setDocument(null);
  });

  it('waits for the open photo’s resize before the next step, and stops when it was refused', async () => {
    const recipe: AutomationRecipe = {
      id: 'late-resize', name: 'Late resize', description: 'Crop, then a look.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'resize-canvas', width: 1000, height: 1000, anchor: 'center' }, { type: 'apply-look-preset', presetId: 'vivid' }],
    };
    const run = async (refused: boolean) => {
      const calls: string[] = [];
      const value = makeRuntime(calls);
      let size = { width: 4000, height: 3000 }, revision = 1;
      value.editor.getDocumentWitness = () => ({ documentId: 'active-document', revision });
      value.editor.getDocumentSize = () => size;
      value.actions!.resizeCanvas = async (request) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        calls.push('resized');
        if (!refused) { size = { width: request.width, height: request.height }; revision += 1; }
      };
      return { calls, done: runAutomationRecipe(recipe, value) };
    };
    const good = await run(false);
    expect((await good.done).steps[0]!.outcome).toMatchObject({ status: 'applied', documentRevisionBefore: 1, documentRevisionAfter: 2 });
    expect(good.calls).toEqual(['resized', 'look:vivid']);
    const bad = await run(true);
    await expect(bad.done).rejects.toThrow('The canvas size couldn’t be changed');
    expect(bad.calls).toEqual(['resized']);
  });

  it('resizes a variant with its own branch’s authority', async () => {
    const value = makeRuntime([]);
    const authority = testMutationAuthority();
    value.actions!.withRevertedDocumentState = async (callback) => callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l',
      sourceDocumentId: 'd', sourceTabId: 't', tabId: 't', mutationAuthority: authority });
    const seen: unknown[] = [];
    value.actions!.resizeCanvas = (_request, options) => { seen.push(options?.mutationAuthority); };
    await runAutomationVariantQueue({ id: 'v', name: 'V', description: 'Crop.', loop: 'social-variants', tags: [],
      steps: [{ type: 'resize-canvas', width: 10, height: 10 }] }, [{ variables: {} }], value);
    expect(seen).toEqual([authority]);
  });

  it('emits an applied revision receipt for a live look preset', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    let revision = 7;
    runtime.editor.getDocumentWitness = () => ({ documentId: 'active-document', revision });
    const applyLookPreset = runtime.editor.applyLookPreset;
    runtime.editor.applyLookPreset = (presetId) => {
      applyLookPreset(presetId);
      revision += 1;
    };

    const result = await runAutomationRecipe({
      id: 'witnessed-live-look', name: 'Witnessed Live Look', description: 'Record a live preset mutation.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    }, runtime);

    expect(result.steps[0]).toMatchObject({
      documentWitnessAfter: { documentId: 'active-document', revision: 8 },
      documentWitnessBefore: { documentId: 'active-document', revision: 7 },
      outcome: { documentRevisionAfter: 8, documentRevisionBefore: 7, historyLabel: 'Apply look preset', sideEffect: 'document', status: 'applied' },
    });
    expect(calls).toEqual(['look:clarity-pop']);
  });

  it('emits an applied revision receipt for a captured look preset', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    let revision = 3;
    runtime.editor.getDocumentWitness = () => ({ documentId: 'active-document', revision });
    runtime.editor.applyCapturedLookPreset = (preset) => {
      calls.push('captured:' + preset.id);
      revision += 1;
    };

    const document: LibraryDocumentRef = {
      addedAt: 1, height: 100, id: 'captured-look-source', layerCount: 1,
      source: { kind: 'snapshot', tileDocumentId: 'captured-look-source-tiles' }, thumbnail: null, title: 'Captured look source', width: 100,
    };
    const captured = captureLookPresetSnapshotV1({ id: 'clarity-pop', label: 'Captured Clarity', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.2 } }] });
    const result = await runAutomationProjectBatch({
      id: 'witnessed-captured-look', name: 'Witnessed Captured Look', description: 'Record a captured preset mutation.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }, { type: 'export', export: { format: 'png', fileSuffix: 'proof' } }],
    }, [document], runtime, {}, {
      loadSnapshotFile: async () => new File(['pixels'], 'captured-look-source.png', { type: 'image/png' }),
    }, undefined, undefined, undefined, [captured]);

    expect(result.result.files[0]?.result.steps[0]).toMatchObject({
      documentWitnessAfter: { documentId: 'active-document', revision: 4 },
      documentWitnessBefore: { documentId: 'active-document', revision: 3 },
      outcome: { documentRevisionAfter: 4, documentRevisionBefore: 3, historyLabel: 'Apply look preset', sideEffect: 'document', status: 'applied' },
    });
    expect(calls).toEqual(['open:captured-look-source.png', 'captured:clarity-pop', 'export:Client launch-proof.png:png:none']);
  });

  it('uses an exact captured look for a direct recipe run and never resolves the live registry', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    let revision = 10;
    runtime.editor.getDocumentWitness = () => ({ documentId: 'active-document', revision });
    runtime.editor.applyLookPreset = () => { throw new Error('live look registry must not be read'); };
    runtime.editor.applyCapturedLookPreset = (preset) => {
      calls.push(`captured:${preset.id}:${preset.label}:${preset.nodes[0]?.params?.contrast}`);
      revision += 1;
    };
    const snapshot = captureLookPresetSnapshotV1({
      id: 'vivid', label: 'Reviewed Vivid', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.31 } }],
    });

    const result = await runAutomationRecipe({
      id: 'captured-direct-look', name: 'Captured Direct Look', description: 'Apply reviewed snapshot.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }],
    }, runtime, {}, undefined, [snapshot]);

    expect(result.steps[0]?.outcome).toMatchObject({ documentRevisionBefore: 10, documentRevisionAfter: 11, status: 'applied' });
    expect(calls).toEqual(['captured:vivid:Reviewed Vivid:0.31']);
  });

  it('rejects supplied look snapshots before a direct recipe mutation or export', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    const recipe: AutomationRecipe = {
      id: 'captured-direct-reject', name: 'Captured Direct Reject', description: 'Reject stale snapshot.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, { type: 'export', export: { fileSuffix: 'proof', format: 'png' } }],
    };
    const mismatched = captureLookPresetSnapshotV1({ id: 'matte-fade', label: 'Wrong Look', nodes: [{ type: 'brightness-contrast' }] });

    await expect(runAutomationRecipe(recipe, runtime, {}, undefined, [mismatched])).rejects.toThrow(/cover each referenced preset/i);
    await expect(runAutomationRecipe({ ...recipe, steps: [recipe.steps[1]!] }, runtime, {}, undefined, [mismatched])).rejects.toThrow(/cover each referenced preset/i);
    expect(calls).toEqual([]);
  });

  it('fails before mutation when a supplied look snapshot needs an unavailable captured adapter', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    const snapshot = captureLookPresetSnapshotV1({ id: 'vivid', label: 'Reviewed Vivid', nodes: [{ type: 'brightness-contrast' }] });
    await expect(runAutomationRecipe({
      id: 'captured-adapter-missing', name: 'Captured Adapter Missing', description: 'Reject missing adapter.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }],
    }, runtime, {}, undefined, [snapshot])).rejects.toThrow(/cannot apply the captured/i);
    expect(calls).toEqual([]);
  });

  it('records a no-op receipt when a look preset does not change the revision', async () => {
    const runtime = makeRuntime([]);
    runtime.editor.getDocumentWitness = () => ({ documentId: 'active-document', revision: 7 });

    const result = await runAutomationRecipe({
      id: 'unchanged-look', name: 'Unchanged Look', description: 'Record a no-op look preset.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    }, runtime);

    expect(result.steps[0]?.outcome).toMatchObject({
      documentRevisionAfter: 7,
      documentRevisionBefore: 7,
      historyLabel: 'Apply look preset',
      sideEffect: 'document',
      status: 'no-op',
    });
  });

  it('records a no-op receipt when a look preset swaps the active document', async () => {
    const runtime = makeRuntime([]);
    let documentId = 'active-document';
    runtime.editor.getDocumentWitness = () => ({ documentId, revision: 7 });
    runtime.editor.applyLookPreset = () => { documentId = 'other-document'; };

    const result = await runAutomationRecipe({
      id: 'swapped-look', name: 'Swapped Look', description: 'Record document drift.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    }, runtime);

    expect(result.steps[0]).toMatchObject({
      documentWitnessAfter: { documentId: 'other-document', revision: 7 },
      documentWitnessBefore: { documentId: 'active-document', revision: 7 },
      outcome: {
        documentRevisionAfter: 7,
        documentRevisionBefore: 7,
        historyLabel: 'Apply look preset',
        reason: 'Treatment mutation changed the active document.',
        sideEffect: 'document',
        status: 'no-op',
      },
    });
  });

  it('keeps look presets compatible with adapters that do not provide a witness', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);

    const result = await runAutomationRecipe({
      id: 'legacy-look-adapter', name: 'Legacy Look Adapter', description: 'Keep generic adapters supported.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    }, runtime);

    expect(result.steps[0]).toMatchObject({ type: 'apply-look-preset' });
    expect(result.steps[0]?.outcome).toBeUndefined();
    expect(result.steps[0]?.documentWitnessBefore).toBeUndefined();
    expect(result.steps[0]?.documentWitnessAfter).toBeUndefined();
    expect(calls).toEqual(['look:clarity-pop']);
  });

  it('awaits deferred photo actions before advancing to later steps', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    const deferred: { finish?: () => void } = {};

    if (!runtime.actions) {
      throw new Error('Expected automation actions in the test runtime.');
    }

    runtime.actions.denoiseImage = () => new Promise<CanvasActionOutcome>((resolve) => {
      calls.push('photo:denoise:start');
      deferred.finish = () => {
        calls.push('photo:denoise:finish');
        resolve(appliedPhotoOutcome('Non-local means denoise'));
      };
    });

    const run = runAutomationRecipe({
      id: 'await-photo-action',
      name: 'Await Photo Action',
      description: 'Prove exports cannot outrun deferred pixel work.',
      loop: 'product-cleanup',
      tags: ['sequencing'],
      steps: [
        { type: 'apply-photo-action', action: 'denoise' },
        { type: 'export', export: { fileSuffix: 'after-denoise', format: 'png' } },
      ],
    }, runtime);

    await Promise.resolve();
    expect(calls).toEqual(['photo:denoise:start']);

    if (!deferred.finish) {
      throw new Error('Deferred photo action did not start.');
    }

    deferred.finish();
    await run;

    expect(calls).toEqual([
      'photo:denoise:start',
      'photo:denoise:finish',
      'export:Client launch-after-denoise.png:png:none',
    ]);
  });

  it('serializes direct recipe runs so editing steps cannot overlap', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    const originalApplyLookPreset = runtime.editor.applyLookPreset;
    let finishFirst: (() => void) | undefined;

    runtime.editor.applyLookPreset = (presetId) => {
      calls.push('look:start:' + presetId);
      if (presetId === 'clarity-pop') {
        return originalApplyLookPreset(presetId);
      }
    };
    runtime.actions!.denoiseImage = () => new Promise<CanvasActionOutcome>((resolve) => {
      calls.push('first:pending');
      finishFirst = () => resolve(appliedPhotoOutcome('Non-local means denoise'));
    });

    const first = runAutomationRecipe({
      id: 'first-run', name: 'First Run', description: 'Blocks the gate.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-photo-action', action: 'denoise' }],
    }, runtime);
    const second = runAutomationRecipe({
      id: 'second-run', name: 'Second Run', description: 'Must wait.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    }, runtime);

    await Promise.resolve();
    expect(calls).toEqual(['first:pending']);
    if (!finishFirst) throw new Error('First recipe did not begin.');
    finishFirst();
    await Promise.all([first, second]);
    expect(calls).toEqual(['first:pending', 'look:start:clarity-pop', 'look:clarity-pop']);
  });

  it('stops a recipe before export when a photo action reports a no-op', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);

    if (!runtime.actions) {
      throw new Error('Expected automation actions in the test runtime.');
    }

    runtime.actions.denoiseImage = async () => ({
      documentRevisionAfter: 1,
      documentRevisionBefore: 1,
      reason: 'Select an unlocked raster layer to denoise.',
      sideEffect: 'document',
      status: 'no-op',
    });

    await expect(runAutomationRecipe({
      id: 'reject-no-op',
      name: 'Reject No-op',
      description: 'Do not export when the requested edit was unavailable.',
      loop: 'product-cleanup',
      tags: ['sequencing'],
      steps: [
        { type: 'apply-photo-action', action: 'denoise' },
        { type: 'export', export: { fileSuffix: 'should-not-exist', format: 'png' } },
      ],
    }, runtime)).rejects.toThrow('Select an unlocked raster layer to denoise.');

    expect(calls.some((call) => call.startsWith('export:'))).toBe(false);
  });

  it('rejects a nominally applied document action when its revision did not change', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);

    if (!runtime.actions) {
      throw new Error('Expected automation actions in the test runtime.');
    }

    runtime.actions.denoiseImage = async () => ({
      documentRevisionAfter: 7,
      documentRevisionBefore: 7,
      sideEffect: 'document',
      status: 'applied',
    });

    await expect(runAutomationRecipe({
      id: 'reject-unchanged-revision',
      name: 'Reject Unchanged Revision',
      description: 'Require revision evidence for document mutations.',
      loop: 'product-cleanup',
      tags: ['sequencing'],
      steps: [{ type: 'apply-photo-action', action: 'denoise' }],
    }, runtime)).rejects.toThrow('Denoise did not change the editor.');
  });

  it('runs resolved parameterized recipes and includes variables in reports', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'variant-proof',
      name: 'Variant Proof',
      description: 'Reuse the same recipe with per-job values.',
      loop: 'social-variants',
      tags: ['variant'],
      parameters: [
        { id: 'headline', label: 'Headline', required: true },
        { id: 'accent', label: 'Accent', required: true, defaultValue: '#3b82f6' },
        { id: 'suffix', label: 'Suffix', defaultValue: 'variant' },
      ],
      steps: [
        { type: 'set-foreground-color', color: '{{accent}}' },
        { type: 'add-text-layer', text: { content: '{{headline}}', color: '{{accent}}', name: '{{headline}}' } },
        { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'png' } },
        { type: 'operator-note', note: 'Proof {{headline}} before posting.' },
      ],
    };

    const result = await runAutomationRecipe(recipe, makeRuntime(calls), { headline: 'New drop', suffix: 'new-drop' });
    const report = automationRunReportMarkdown(result);

    expect(result.parameters).toEqual({ accent: '#3b82f6', headline: 'New drop', suffix: 'new-drop' });
    expect(result.exportFiles).toEqual(['Client launch-new-drop.png']);
    expect(report).toContain('## Parameters\n\n- accent: #3b82f6\n- headline: New drop\n- suffix: new-drop');
    expect(calls).toContain('text:New drop:New drop');
    expect(calls).toContain('toast:info:Proof New drop before posting.');
  });

  it('requires an open document before running recipes', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);

    runtime.editor.hasDocument = () => false;

    await expect(runAutomationRecipe({
      id: 'needs-doc',
      name: 'Needs Doc',
      description: 'Should fail without a document.',
      loop: 'proofing-handoff',
      tags: ['test'],
      steps: [{ type: 'fit-to-window' }],
    }, runtime)).rejects.toThrow('Open or create a document');
    expect(calls).toEqual([]);
  });

  it('builds batch reports across source files', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'batch-proof',
      name: 'Batch Proof',
      description: 'Export a proof for every source file.',
      loop: 'proofing-handoff',
      tags: ['batch'],
      steps: [
        { type: 'export', export: { fileSuffix: 'proof', format: 'png', background: 'transparent' } },
      ],
    };
    const firstFile = new File(['a'], 'first.png', { type: 'image/png' });
    const secondFile = new File(['b'], 'second.png', { type: 'image/png' });
    const runtime = makeRuntime(calls);
    const lifecycleOptions: Array<{ isolateDocument?: boolean } | undefined> = [];
    if (!runtime.actions?.withTransientImageDocument) throw new Error('Expected transient lifecycle.');
    const transient = runtime.actions.withTransientImageDocument;
    runtime.actions.withTransientImageDocument = async (file, callback, options) => {
      lifecycleOptions.push(options);
      return transient(file, callback, options);
    };
    const result = await runAutomationBatch(recipe, [firstFile, secondFile], runtime);

    expect(result.processedFileCount).toBe(2);
    expect(result.exportFiles).toEqual(['Client launch-proof.png', 'Client launch-proof.png']);
    expect(result.files.map((file) => file.name)).toEqual(['first.png', 'second.png']);
    expect(automationBatchReportMarkdown(result)).toContain('- Source files: 2');
    expect(automationBatchReportMarkdown(result)).toContain('- first.png: 1 step, 1 export');
    expect(calls.filter((call) => call.startsWith('open:'))).toEqual(['open:first.png', 'open:second.png']);
    expect(lifecycleOptions).toEqual([{ isolateDocument: true }, { isolateDocument: true }]);
  });

  it('forwards the transient lease authority to every reviewed photo mutation', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    const authority = Object.freeze({
      assertActive: () => undefined,
      isolationToken: Object.freeze({}),
    }) as unknown as AutomationDocumentMutationAuthority;
    if (!runtime.actions?.withTransientImageDocument) throw new Error('Expected transient lifecycle.');
    runtime.actions.withTransientImageDocument = async (_file, callback) => callback({
      assertActive: () => undefined,
      documentId: 'reviewed-document', leaseId: 'reviewed-lease', sourceDocumentId: null,
      sourceTabId: 'source-tab', tabId: 'reviewed-tab', mutationAuthority: authority,
    });
    const photo = vi.fn(async () => appliedPhotoOutcome('Adaptive Equalize'));
    runtime.actions.adaptiveEqualize = photo;
    await runAutomationBatch({
      id: 'authority-forwarding', name: 'Authority Forwarding', description: 'Fence reviewed pixels.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-photo-action', action: 'adaptive-equalize' }],
    }, [new File(['pixels'], 'reviewed.png', { type: 'image/png' })], runtime);
    expect(photo).toHaveBeenCalledWith(expect.objectContaining({
      assertActive: expect.any(Function),
      mutationAuthority: authority,
    }));
  });

  it('fails before mutation or export when a strict transient lease omits authority', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    if (!runtime.actions?.withTransientImageDocument) throw new Error('Expected transient lifecycle.');
    runtime.actions.withTransientImageDocument = async (_file, callback) => callback({
      assertActive: () => undefined,
      documentId: 'malformed-document',
      leaseId: 'malformed-lease',
      sourceDocumentId: null,
      sourceTabId: 'source-tab',
      tabId: 'malformed-tab',
    } as never);

    await expect(runAutomationBatch({
      id: 'missing-authority',
      name: 'Missing Authority',
      description: 'Fail before reviewed effects.',
      loop: 'product-cleanup',
      tags: [],
      steps: [
        { type: 'apply-look-preset', presetId: 'clarity-pop' },
        { type: 'export', export: { format: 'png', fileSuffix: 'reviewed' } },
      ],
    }, [new File(['pixels'], 'reviewed.png', { type: 'image/png' })], runtime))
      .rejects.toThrow(/mutation authority is unavailable/i);
    expect(calls).toEqual([]);
  });

  it('runs a project batch through unlocked nested helpers without deadlocking', async () => {
    const calls: string[] = [];
    const document: LibraryDocumentRef = {
      addedAt: 1,
      height: 100,
      id: 'project-document',
      layerCount: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-project-document' },
      thumbnail: null,
      title: 'Project source',
      width: 100,
    };
    const result = await runAutomationProjectBatch({
      id: 'project-batch', name: 'Project Batch', description: 'Prove no nested gate wait.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }, { type: 'export', export: { format: 'png', fileSuffix: 'proof' } }],
    }, [document], makeRuntime(calls), {}, {
      loadSnapshotFile: async () => new File(['pixels'], 'project-source.png', { type: 'image/png' }),
    });

    expect(result.result.processedFileCount).toBe(1);
    expect(calls).toEqual(['open:project-source.png', 'look:clarity-pop', 'export:Client launch-proof.png:png:none']);
  });

  it('observes the one transient lease around a durable target, inside it and in order', async () => {
    // CR8 — the advisory before/after hooks are the only new observation
    // points, and both must run while the same lease is open: before the
    // first recipe step, and after the last one.
    const calls: string[] = [];
    const document: LibraryDocumentRef = {
      addedAt: 1, height: 100, id: 'observed-document', layerCount: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-observed-document' }, thumbnail: null, title: 'Observed source', width: 100,
    };
    const runtime = makeRuntime(calls);
    if (!runtime.actions?.withTransientImageDocument) throw new Error('Expected transient lifecycle.');
    const transient = runtime.actions.withTransientImageDocument;
    runtime.actions.withTransientImageDocument = async (file, callback, options) => {
      const value = await transient(file, callback, options);
      calls.push('close:' + file.name);
      return value;
    };
    const seen: string[] = [];

    const result = await runAutomationProjectBatchWhileExclusive({
      id: 'observed-batch', name: 'Observed Batch', description: 'Prove the observation points.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }, { type: 'export', export: { format: 'png', fileSuffix: 'proof' } }],
    }, [document], runtime, {}, {
      loadSnapshotFile: async () => new File(['pixels'], 'observed-source.png', { type: 'image/png' }),
    }, undefined, undefined, undefined, undefined, {
      transientLeaseObserver: {
        onOpened: async (lease) => { seen.push('opened:' + lease.leaseId); calls.push('critic-before'); },
        onBeforeClose: async (lease) => { seen.push('closing:' + lease.leaseId); calls.push('critic-after'); },
      },
    });

    expect(result.result.processedFileCount).toBe(1);
    expect(seen).toEqual(['opened:lease-observed-source.png', 'closing:lease-observed-source.png']);
    expect(calls).toEqual([
      'open:observed-source.png', 'critic-before', 'look:clarity-pop', 'export:Client launch-proof.png:png:none', 'critic-after', 'close:observed-source.png',
    ]);
  });

  it('observes nothing for an ordinary batch caller that supplies no observer', async () => {
    const calls: string[] = [];
    const document: LibraryDocumentRef = {
      addedAt: 1, height: 100, id: 'unobserved-document', layerCount: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-unobserved-document' }, thumbnail: null, title: 'Unobserved source', width: 100,
    };
    const result = await runAutomationProjectBatch({
      id: 'unobserved-batch', name: 'Unobserved Batch', description: 'Public callers observe nothing.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }, { type: 'export', export: { format: 'png', fileSuffix: 'proof' } }],
    }, [document], makeRuntime(calls), {}, {
      loadSnapshotFile: async () => new File(['pixels'], 'unobserved-source.png', { type: 'image/png' }),
    });

    expect(result.result.processedFileCount).toBe(1);
    expect(calls).toEqual(['open:unobserved-source.png', 'look:clarity-pop', 'export:Client launch-proof.png:png:none']);
  });

  it('rejects a captured project look without an immutable adapter before source reconstruction or transient open', async () => {
    const calls: string[] = [];
    const document: LibraryDocumentRef = {
      addedAt: 1, height: 100, id: 'captured-project-document', layerCount: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-captured-project-document' }, thumbnail: null, title: 'Captured project source', width: 100,
    };
    const loadSnapshotFile = vi.fn(async () => new File(['pixels'], 'captured-project-source.png', { type: 'image/png' }));
    const snapshot = captureLookPresetSnapshotV1({ id: 'vivid', label: 'Reviewed Vivid', nodes: [{ type: 'brightness-contrast' }] });

    await expect(runAutomationProjectBatch({
      id: 'captured-project-adapter-missing', name: 'Captured Project Adapter Missing', description: 'Reject before source I/O.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, { type: 'export', export: { format: 'png', fileSuffix: 'proof' } }],
    }, [document], makeRuntime(calls), {}, { loadSnapshotFile }, undefined, undefined, undefined, [snapshot]))
      .rejects.toThrow(/cannot apply the captured/i);

    expect(loadSnapshotFile).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('permits a same-size resize only when a later witnessed mutation changes the project document', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    let revision = 5;
    runtime.editor.getDocumentWitness = () => ({ documentId: 'project-document', revision });
    runtime.editor.addTextLayer = () => { revision += 1; };
    const document: LibraryDocumentRef = {
      addedAt: 1, height: 100, id: 'normalized-project-document', layerCount: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-normalized-project-document' }, thumbnail: null, title: 'Normalized project source', width: 100,
    };
    const recipe: AutomationRecipe = {
      id: 'normalized-project', name: 'Normalized Project', description: 'Resize then label.', loop: 'product-cleanup', tags: [],
      steps: [
        { type: 'resize-canvas', width: 100, height: 100 },
        { type: 'add-text-layer', text: { content: 'Ready' } },
        { type: 'export', export: { fileSuffix: 'normalized', format: 'png' } },
      ],
    };
    const result = await runAutomationProjectBatch(recipe, [document], runtime, {}, {
      loadSnapshotFile: async () => new File(['pixels'], 'normalized-project.png', { type: 'image/png' }),
    });
    expect(result.result.exportFiles).toEqual(['Client launch-normalized.png']);

    revision = 5;
    const exportsBeforeRejectedRun = calls.filter((call) => call.startsWith('export:')).length;
    await expect(runAutomationProjectBatch({ ...recipe, id: 'resize-only-normalized', steps: [recipe.steps[0]!, recipe.steps[2]!] }, [document], runtime, {}, {
      loadSnapshotFile: async () => new File(['pixels'], 'normalized-project.png', { type: 'image/png' }),
    })).rejects.toThrow(/did not produce a changed document revision/i);
    expect(calls.filter((call) => call.startsWith('export:'))).toHaveLength(exportsBeforeRejectedRun);
  });

  it('stops project materialization at a cooperative guard boundary', async () => {
    const calls: string[] = [];
    let active = true;
    const guard: AutomationRunGuard = {
      assertActive: () => {
        if (!active) throw new Error('Automation job was canceled.');
      },
    };
    const documents: LibraryDocumentRef[] = ['one', 'two'].map((id) => ({
      addedAt: 1,
      height: 100,
      id,
      layerCount: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: 'tile-' + id },
      thumbnail: null,
      title: id,
      width: 100,
    }));

    await expect(materializeProjectDocuments(documents, {
      loadSnapshotFile: async (ref) => {
        calls.push(ref.id);
        active = false;
        return new File(['pixels'], ref.title + '.png', { type: 'image/png' });
      },
    }, guard)).rejects.toThrow('canceled');

    expect(calls).toEqual(['one']);
  });

  it('renews after source materialization before opening the transient editor document', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    if (!runtime.actions?.withTransientImageDocument) throw new Error('Expected transient document lifecycle.');
    const open = runtime.actions.withTransientImageDocument;
    let renewed = false;
    runtime.actions.withTransientImageDocument = async (file, callback) => {
      if (!renewed) throw new Error('Source opened before its durable renewal.');
      calls.push('open-after-renewal');
      return open(file, callback);
    };
    const document: LibraryDocumentRef = {
      addedAt: 1, height: 100, id: 'long-materialization', layerCount: 1,
      source: { kind: 'snapshot', tileDocumentId: 'private-tile' }, thumbnail: null, title: 'source.png', width: 100,
    };
    await runAutomationProjectBatch({
      id: 'materialization-renewal', name: 'Materialization Renewal', description: 'Renew before opening.', loop: 'product-cleanup', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }, { type: 'export', export: { format: 'png', fileSuffix: 'proof' } }],
    }, [document], runtime, {}, {
      loadSnapshotFile: async (ref) => { calls.push('materialized:' + ref.title); return new File(['pixels'], ref.title, { type: 'image/png' }); },
    }, {
      assertActive: () => undefined,
      checkpoint: async () => { calls.push('renewed-after-materialization'); renewed = true; },
    });
    expect(calls.slice(0, 3)).toEqual(['materialized:source.png', 'renewed-after-materialization', 'open-after-renewal']);
  });

  it('runs variant queues with different parameter sets on the active document', async () => {
    const calls: string[] = [];
    const recipe: AutomationRecipe = {
      id: 'variant-queue',
      name: 'Variant Queue',
      description: 'Run copy variants.',
      loop: 'social-variants',
      tags: ['variant'],
      parameters: [
        { id: 'headline', label: 'Headline', required: true },
        { id: 'accent', label: 'Accent', defaultValue: '#3b82f6' },
      ],
      steps: [
        { type: 'set-foreground-color', color: '{{accent}}' },
        { type: 'add-text-layer', text: { content: '{{headline}}', name: '{{headline}}', color: '{{accent}}' } },
        { type: 'operator-note', note: 'Review {{headline}}.' },
      ],
    };

    const result = await runAutomationVariantQueue(recipe, [
      { name: 'Blue', variables: { headline: 'Blue sale' } },
      { name: 'Red', variables: { accent: '#ef4444', headline: 'Red sale' } },
    ], makeRuntime(calls));
    const report = automationVariantReportMarkdown(result);

    expect(result.processedVariantCount).toBe(2);
    expect(result.variants.map((variant) => variant.name)).toEqual(['Blue', 'Red']);
    expect(result.notes).toEqual(['Review Blue sale.', 'Review Red sale.']);
    expect(report).toContain('# Automation Variants: Variant Queue');
    expect(report).toContain('### Blue\n- accent: #3b82f6\n- headline: Blue sale');
    expect(report).toContain('### Red\n- accent: #ef4444\n- headline: Red sale');
    expect(calls.filter((call) => call.startsWith('text:'))).toEqual(['text:Blue sale:Blue sale', 'text:Red sale:Red sale']);
  });

  it('never begins a recipe when opening a transient batch document fails', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);

    if (!runtime.actions) throw new Error('Expected automation actions.');
    runtime.actions.withTransientImageDocument = async () => {
      throw new Error('Document tab capacity reached.');
    };

    await expect(runAutomationBatch({
      id: 'never-run', name: 'Never Run', description: 'Open must succeed first.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    }, [new File(['pixels'], 'blocked.png', { type: 'image/png' })], runtime)).rejects.toThrow('capacity');

    expect(calls).not.toContain('look:clarity-pop');
  });

  it('uses one disposable lease per sequential batch file, including batches larger than the tab cap', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    let resident = 1;
    let peakResident = resident;

    if (!runtime.actions) throw new Error('Expected automation actions.');
    runtime.actions.withTransientImageDocument = async (file, callback) => {
      resident += 1;
      peakResident = Math.max(peakResident, resident);
      try {
        return await callback({
          assertActive: () => undefined, documentId: file.name, leaseId: file.name,
          mutationAuthority: testMutationAuthority(),
          sourceDocumentId: 'source', sourceTabId: 'source-tab', tabId: 'tab-' + file.name,
        });
      } finally {
        resident -= 1;
      }
    };
    const files = Array.from({ length: 9 }, (_, index) => new File(['pixels'], 'file-' + index.toString() + '.png', { type: 'image/png' }));

    const result = await runAutomationBatch({
      id: 'nine-files', name: 'Nine Files', description: 'Lease every file.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    }, files, runtime);

    expect(result.processedFileCount).toBe(9);
    expect(peakResident).toBe(2);
    expect(resident).toBe(1);
  });

  it('stops before the next batch source and still cleans up its transient document when canceled', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);
    let active = true;
    let cleanupCount = 0;
    const guard: AutomationRunGuard = {
      assertActive: () => {
        if (!active) throw new Error('Automation job was canceled.');
      },
    };

    if (!runtime.actions) throw new Error('Expected automation actions.');
    runtime.actions.withTransientImageDocument = async (file, callback) => {
      calls.push('open:' + file.name);
      try {
        return await callback({
          assertActive: () => undefined,
          documentId: file.name,
          leaseId: file.name,
          mutationAuthority: testMutationAuthority(),
          sourceDocumentId: 'source',
          sourceTabId: 'source-tab',
          tabId: 'tab-' + file.name,
        });
      } finally {
        cleanupCount += 1;
        active = false;
      }
    };

    await expect(runAutomationBatch({
      id: 'guarded-batch', name: 'Guarded Batch', description: 'Stop between files.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }],
    }, [
      new File(['pixels'], 'first.png', { type: 'image/png' }),
      new File(['pixels'], 'second.png', { type: 'image/png' }),
    ], runtime, {}, guard)).rejects.toThrow('canceled');

    expect(cleanupCount).toBe(1);
    expect(calls).toEqual(['open:first.png', 'look:clarity-pop']);
  });

  it('fails closed when a leased document identity changes during an awaited step', async () => {
    const calls: string[] = [];
    const runtime = makeRuntime(calls);

    if (!runtime.actions) throw new Error('Expected automation actions.');
    runtime.actions.withTransientImageDocument = async (_file, callback) => {
      let active = true;
      const result = callback({
        assertActive: () => {
          if (!active) throw new Error('Automation lost its leased document tab.');
        },
        documentId: 'leased', leaseId: 'lease', mutationAuthority: testMutationAuthority(),
        sourceDocumentId: 'source', sourceTabId: 'source-tab', tabId: 'lease-tab',
      });
      active = false;
      return result;
    };

    await expect(runAutomationBatch({
      id: 'identity', name: 'Identity', description: 'Reject tab drift.', loop: 'proofing-handoff', tags: [],
      steps: [{ type: 'fit-to-window' }],
    }, [new File(['pixels'], 'identity.png', { type: 'image/png' })], runtime)).rejects.toThrow('lost its leased document tab');
  });
});

it('passes closed delivery options through the recipe export boundary and receipt', async () => {
  const runtime = makeRuntime([]);
  const exportComposite = vi.fn(async () => undefined);
  runtime.actions!.exportComposite = exportComposite;
  const options = { format: 'webp', fileSuffix: 'web', preset: 'web', metadataPolicy: 'strip-all', resize: { mode: 'long-edge', value: 1600 } } as const;
  const result = await runAutomationRecipe({ id: 'export-options', name: 'Export Options', description: 'Export locally.', loop: 'product-cleanup', tags: [], steps: [{ type: 'export', export: options }] }, runtime);
  expect(exportComposite).toHaveBeenCalledWith(expect.objectContaining({ preset: 'web', metadataPolicy: 'strip-all', resize: { mode: 'long-edge', value: 1600 }, quality: .82 }));
  expect(result.steps[0]!.artifact).toMatchObject({ preset: 'web', metadataPolicy: 'strip-all', resize: { mode: 'long-edge', value: 1600 } });
});

it('rejects a project recipe with no durable output before reading files or applying edits', async () => {
  const calls: string[] = [];
  const loadSnapshotFile = vi.fn(async () => new File(['pixels'], 'photo.png'));
  const document: LibraryDocumentRef = { id: 'photo', title: 'photo.png', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'original' } };
  await expect(runAutomationProjectBatch({ id: 'look-only', name: 'Look', description: '', loop: 'product-cleanup', tags: ['ask'], steps: [{ type: 'apply-look-preset', presetId: 'vivid' }] }, [document], makeRuntime(calls), {}, { loadSnapshotFile })).rejects.toThrow(PROJECT_RECIPE_OUTPUT_COPY.required);
  expect(loadSnapshotFile).not.toHaveBeenCalled(); expect(calls).toEqual([]);
});

describe('runtime.projectBatch', () => {
  const TEST_MUTATION_AUTHORITY = Object.freeze({
    assertActive: () => undefined,
    isolationToken: Object.freeze({}) as never,
  });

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
        withTransientImageDocument: async (file, callback) => {
          calls.push('open:' + file.name);
          return callback({
            assertActive: () => undefined,
            documentId: 'document-' + file.name,
            leaseId: 'lease-' + file.name,
            mutationAuthority: TEST_MUTATION_AUTHORITY,
            sourceDocumentId: 'source-document',
            sourceTabId: 'source-tab',
            tabId: 'tab-' + file.name,
          });
        },
        withRevertedDocumentState: async (callback) => callback({
          assertActive: () => undefined,
          documentId: 'source-document',
          leaseId: 'variant-lease',
          sourceDocumentId: 'source-document',
          sourceTabId: 'source-tab',
          tabId: 'source-tab',
        }),
        resizeCanvas: () => { calls.push('resize'); },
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
    steps: [{ type: 'apply-look-preset', presetId: 'cinematic-teal' }, { type: 'export', export: { format: 'png', fileSuffix: 'edited' } }],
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

    it('skips a changed durable handle before it can enter the batch input', async () => {
      const document = handleRef('a', 'original.png');
      const materialization = await materializeProjectDocuments([document], {
        handleWitnesses: { a: { kind: 'file-metadata-v1', byteLength: 999, lastModified: 0 } },
        requireHandleWitness: true,
      });
      expect(materialization.files).toEqual([]);
      expect(materialization.errors[0]).toMatchObject({ documentId: 'a' });
      expect(materialization.errors[0]?.message).toMatch(/changed after/i);
    });

    it('rejects a same-size, same-mtime durable handle replacement before it can enter the batch input', async () => {
      const replacement = new File(['bbbb'], 'original.png', { lastModified: 42 });
      const document: LibraryDocumentRef = {
        ...handleRef('a', 'original.png'),
        source: { kind: 'handle', handle: { getFile: async () => replacement } as unknown as FileSystemFileHandle },
      };
      const materialization = await materializeProjectDocuments([document], {
        handleWitnesses: { a: await captureSourceFileContentWitness(new File(['aaaa'], 'original.png', { lastModified: 42 })) },
        requireHandleWitness: true,
      });
      expect(materialization.files).toEqual([]);
      expect(materialization.errors[0]?.message).toMatch(/changed after/i);
    });

    it('fails closed for a metadata-only legacy durable handle witness', async () => {
      const document = handleRef('a', 'original.png');
      const file = await (document.source.kind === 'handle' ? document.source.handle.getFile() : Promise.reject(new Error('expected handle')));
      const materialization = await materializeProjectDocuments([document], {
        handleWitnesses: { a: { kind: 'file-metadata-v1', byteLength: file.size, lastModified: file.lastModified } },
        requireHandleWitness: true,
      });
      expect(materialization.files).toEqual([]);
      expect(materialization.errors[0]?.message).toMatch(/changed after/i);
    });

    it('fails closed for a legacy durable handle without a witness', async () => {
      const materialization = await materializeProjectDocuments([handleRef('a', 'original.png')], { requireHandleWitness: true });
      expect(materialization.files).toEqual([]);
      expect(materialization.errors[0]?.message).toMatch(/changed after/i);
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

      expect(calls).toEqual(['open:first.png', 'look:cinematic-teal', 'export:Doc-edited.png', 'open:second.png', 'look:cinematic-teal', 'export:Doc-edited.png']);
      expect(result.processedFileCount).toBe(2);
      expect(result.files.map((file) => file.name)).toEqual(['first.png', 'second.png']);
      expect(materialization.errors).toEqual([]);
    });

    it('applies a captured look definition instead of resolving a live preset ID after preflight', async () => {
      const calls: string[] = [];
      const runtime = makeRuntime(calls);
      const captured = captureLookPresetSnapshotV1({ id: 'cinematic-teal', label: 'Reviewed Teal', nodes: [{ type: 'brightness-contrast' as const, params: { contrast: 0.25 } }] });
      runtime.editor.applyCapturedLookPreset = (preset) => calls.push(`captured:${preset.label}:${preset.nodes[0]?.type}`);
      runtime.editor.applyLookPreset = () => calls.push('live-id-lookup');

      await runAutomationProjectBatch(
        RECIPE,
        [snapshotRef('a', 'first.png')],
        runtime,
        {},
        snapshotDeps(new Set(['a'])),
        undefined,
        undefined,
        undefined,
        [captured],
      );

      expect(calls).toEqual(['open:first.png', 'captured:Reviewed Teal:brightness-contrast', 'export:Doc-edited.png']);
    });

    it('fails before export when a witnessed project mutation is a no-op', async () => {
      const calls: string[] = [];
      const runtime = makeRuntime(calls);
      runtime.editor.getDocumentWitness = () => ({ documentId: 'project-document', revision: 4 });
      runtime.editor.applyCapturedLookPreset = (preset) => calls.push('captured:' + preset.id);

      await expect(runAutomationProjectBatch({
        ...RECIPE,
        steps: [
          { type: 'apply-look-preset', presetId: 'cinematic-teal' },
          { type: 'export', export: { fileSuffix: 'after-look', format: 'png' } },
        ],
      }, [snapshotRef('a', 'first.png')], runtime, {}, snapshotDeps(new Set(['a'])), undefined, undefined, undefined, [
        captureLookPresetSnapshotV1({ id: 'cinematic-teal', label: 'Reviewed Teal', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.25 } }] }),
      ])).rejects.toThrow(/Apply look preset did not change the editor/i);

      expect(calls).toEqual(['open:first.png', 'captured:cinematic-teal']);
    });

    it('fails before export when a project mutation swaps the active document', async () => {
      const calls: string[] = [];
      const runtime = makeRuntime(calls);
      let documentId = 'project-document';
      runtime.editor.getDocumentWitness = () => ({ documentId, revision: 4 });
      runtime.editor.applyCapturedLookPreset = (preset) => {
        calls.push('captured:' + preset.id);
        documentId = 'other-document';
      };

      await expect(runAutomationProjectBatch({
        ...RECIPE,
        steps: [
          { type: 'apply-look-preset', presetId: 'cinematic-teal' },
          { type: 'export', export: { fileSuffix: 'after-look', format: 'png' } },
        ],
      }, [snapshotRef('a', 'first.png')], runtime, {}, snapshotDeps(new Set(['a'])), undefined, undefined, undefined, [
        captureLookPresetSnapshotV1({ id: 'cinematic-teal', label: 'Reviewed Teal', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.25 } }] }),
      ])).rejects.toThrow(/changed the active document/i);

      expect(calls).toEqual(['open:first.png', 'captured:cinematic-teal']);
    });

    it('fails closed when a captured project look is missing instead of resolving live state', async () => {
      const calls: string[] = [];
      await expect(runAutomationProjectBatch(RECIPE, [snapshotRef('a', 'first.png')], makeRuntime(calls), {}, snapshotDeps(new Set(['a'])), undefined, undefined, undefined, [])).rejects.toThrow(/snapshots must cover/i);
      expect(calls).toEqual([]);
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

    it('returns a zero-file durable target result before opening or mutating when its ordinary source is unavailable', async () => {
      const calls: string[] = [];

      const run = await runAutomationProjectBatchWhileExclusive(
        RECIPE,
        [snapshotRef('a', 'evicted.png')],
        makeRuntime(calls),
        {},
        snapshotDeps(new Set()),
        undefined,
        undefined,
        undefined,
        undefined,
        { allowEmptyMaterializationResult: true },
      );

      expect(run.materialization.errors).toMatchObject([{ documentId: 'a', title: 'evicted.png' }]);
      expect(run.result).toEqual({
        exportFiles: [], files: [], notes: [], processedFileCount: 0,
        recipeId: RECIPE.id, recipeName: RECIPE.name,
      });
      expect(calls).toEqual([]);
    });

    it('still aborts a required canary source before any target opens', async () => {
      const calls: string[] = [];

      await expect(runAutomationProjectBatchWhileExclusive(
        RECIPE,
        [snapshotRef('a', 'evicted-canary.png')],
        makeRuntime(calls),
        {},
        { ...snapshotDeps(new Set()), requiredDocumentIds: ['a'] },
        undefined,
        undefined,
        undefined,
        undefined,
        { allowEmptyMaterializationResult: true },
      )).rejects.toThrow(/evicted-canary\.png/);

      expect(calls).toEqual([]);
    });

    it('does not let the internal empty-result option soften an unavailable multi-target batch', async () => {
      await expect(runAutomationProjectBatchWhileExclusive(
        RECIPE,
        [snapshotRef('a', 'first-missing.png'), snapshotRef('b', 'second-missing.png')],
        makeRuntime([]),
        {},
        snapshotDeps(new Set()),
        undefined,
        undefined,
        undefined,
        undefined,
        { allowEmptyMaterializationResult: true },
      )).rejects.toThrow(/first-missing\.png/);
    });

    it('throws when the project has no documents', async () => {
      await expect(
        runAutomationProjectBatch(RECIPE, [], makeRuntime([]), {}),
      ).rejects.toThrow(/no documents/);
    });
  });

  // ADR 0030 — the batch runner executes a minted recipe end-to-end at the unit
  // level: minted steps replay through the exact store command path against the
  // (transient) editor document, then the ordinary export step runs.
  describe('project batch minted-step execution (ADR 0030)', () => {
    async function seededStoreDocument() {
      const { createDocument } = await import('@/model/Document');
      const { createRasterLayer } = await import('@/model/Layer');
      const { useEditorStore } = await import('@/state/editorStore');
      const raster = createRasterLayer({ id: 'raster-batch-id', name: 'Batch raster', width: 10, height: 10 });
      const document = createDocument({ id: 'document-batch-id', name: 'Batch doc', width: 10, height: 10, layers: [raster], activeLayerId: raster.id });
      document.revision = 3;
      useEditorStore.getState().setDocument(document);
      return useEditorStore;
    }

    function mintedRecipe(tags: string[]): AutomationRecipe {
      return {
        id: 'agent-run-minted-batch-recipe',
        name: 'Reviewed Agent Run Result',
        description: 'Replay reviewed agent-run edits, then export.',
        loop: 'product-cleanup',
        tags,
        steps: [
          { type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { stdDevX: 2, stdDevY: 2 } },
          { type: 'minted-layer-property', opacityBps: 8000, blendMode: 'multiply' },
          { type: 'export', export: { fileSuffix: 'minted', format: 'png' } },
        ],
      };
    }

    function storeBackedRuntime(calls: string[], store: Awaited<ReturnType<typeof seededStoreDocument>>): AutomationRuntime {
      return {
        actions: {
          exportComposite: async (request) => {
            calls.push('export:' + request.fileName);
          },
          fitToWindow: () => calls.push('fit'),
          resizeCanvas: () => { calls.push('resize'); },
          showToast: () => undefined,
          withTransientImageDocument: async (file, callback) => {
            calls.push('open:' + file.name);
            return callback({
              assertActive: () => undefined,
              documentId: 'document-batch-id',
              leaseId: 'lease-' + file.name,
              // No live isolation session exists in this unit environment; an
              // undefined token keeps the real store's isolation gate inactive.
              mutationAuthority: Object.freeze({
                assertActive: () => undefined,
                isolationToken: undefined as never,
              }),
              sourceDocumentId: 'source-document',
              sourceTabId: 'source-tab',
              tabId: 'tab-' + file.name,
            });
          },
        },
        editor: {
          addTextLayer: () => undefined,
          applyLayerStylePreset: () => undefined,
          applyLookPreset: () => undefined,
          applyTextStylePreset: () => undefined,
          getDocumentName: () => store.getState().document?.name ?? null,
          getDocumentWitness: () => {
            const document = store.getState().document;
            return document ? { documentId: document.id, revision: document.revision } : null;
          },
          hasDocument: () => store.getState().document !== null,
          setBackgroundColor: () => undefined,
          setForegroundColor: () => undefined,
        },
      };
    }

    it('replays minted steps against the transient document, witnesses the revisions, and exports', async () => {
      const store = await seededStoreDocument();
      const calls: string[] = [];
      const result = await runAutomationProjectBatch(
        mintedRecipe(['agent-run', 'agent-run-recipe-mint-v1']),
        [snapshotRef('a', 'shoot-1.png')],
        storeBackedRuntime(calls, store),
        {},
        snapshotDeps(new Set(['a'])),
      );

      expect(calls).toEqual(['open:shoot-1.png', 'export:Batch doc-minted.png']);
      expect(result.result.processedFileCount).toBe(1);
      const steps = result.result.files[0]!.result.steps;
      expect(steps.map((step) => [step.type, step.status])).toEqual([
        ['minted-effect-add', 'ran'],
        ['minted-layer-property', 'ran'],
        ['export', 'ran'],
      ]);
      expect(steps[0]!.outcome).toMatchObject({ status: 'applied', documentRevisionBefore: 3, documentRevisionAfter: 4 });
      expect(steps[1]!.outcome).toMatchObject({ status: 'applied', documentRevisionBefore: 4, documentRevisionAfter: 5 });
      const after = store.getState().document!;
      const layer = after.layers.find((candidate) => candidate.id === after.activeLayerId)!;
      expect(layer.effects[0]!.type).toBe('gaussian-blur');
      expect(layer.opacity).toBeCloseTo(0.8);
      expect(layer.blendMode).toBe('multiply');
    });

    it('refuses to replay a minted recipe whose mint provenance tag was stripped', async () => {
      const store = await seededStoreDocument();
      const calls: string[] = [];
      await expect(
        runAutomationProjectBatch(
          mintedRecipe(['agent-run']),
          [snapshotRef('a', 'shoot-1.png')],
          storeBackedRuntime(calls, store),
          {},
          snapshotDeps(new Set(['a'])),
        ),
      ).rejects.toThrow(/agent-run-recipe-mint-v1/);
      expect(calls).not.toContain('export:Batch doc-minted.png');
    });

    it('keeps running after a per-photo save refusal post-download, but still stops on whole-device storage exhaustion', async () => {
      const store = await seededStoreDocument();
      const calls: string[] = [];
      const baseRuntime = storeBackedRuntime(calls, store);
      const runtime: AutomationRuntime = {
        ...baseRuntime,
        actions: {
          ...baseRuntime.actions!,
          withTransientImageDocument: async (file, callback, options) => {
            await seededStoreDocument();
            return baseRuntime.actions!.withTransientImageDocument!(file, callback, options);
          },
        },
      };
      let saves = 0;
      const run = await runAutomationProjectBatchWhileExclusive(
        mintedRecipe(['agent-run', 'agent-run-recipe-mint-v1']),
        [snapshotRef('a', 'first.png'), snapshotRef('b', 'second.png')],
        runtime,
        {},
        snapshotDeps(new Set(['a', 'b'])),
        undefined,
        undefined,
        undefined,
        undefined,
        {
          retainResult: async () => {
            saves += 1;
            if (saves === 1) {
              throw new ProjectSnapshotCapacityError('Too large to save with layers.', { cause: new PhotoLeftAloneError(TOO_LARGE_MESSAGE) });
            }
          },
        },
      );
      expect(saves).toBe(2);
      expect(run.result.files.map(({ name, result: { needsCheck } }) => [name, needsCheck])).toEqual([
        ['first.png', TOO_LARGE_MESSAGE],
        ['second.png', undefined],
      ]);

      // Whole-device storage exhaustion (no PhotoLeftAloneError cause) still stops the batch even after a download.
      let fullSaves = 0;
      await expect(runAutomationProjectBatchWhileExclusive(
        mintedRecipe(['agent-run', 'agent-run-recipe-mint-v1']),
        [snapshotRef('a', 'first.png'), snapshotRef('b', 'second.png')],
        runtime,
        {},
        snapshotDeps(new Set(['a', 'b'])),
        undefined,
        undefined,
        undefined,
        undefined,
        {
          retainResult: async () => {
            fullSaves += 1;
            throw new ProjectSnapshotCapacityError('Not enough room on this device.');
          },
        },
      )).rejects.toThrow('Not enough room on this device.');
      expect(fullSaves).toBe(1);
    });
  });
});
