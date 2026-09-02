import { describe, expect, it, vi } from 'vitest';

import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { AutomationRuntime, AutomationRuntimeSession } from '@/lib/automation/recipe/runtime';
import { captureLookPresetSnapshotV1 } from './lookPresetSnapshots';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { AutomationTransientDocumentLease } from '@/lib/automation/agent/canvasPort';

import { detachAiTreatmentCanaryPlan, runAiTreatmentCanary, runAiTreatmentCanaryInSession } from './aiTreatmentCanary';

const documentRef: LibraryDocumentRef = {
  addedAt: 0,
  height: 10,
  id: 'ref-portrait',
  layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: 'tile-portrait' },
  thumbnail: null,
  title: 'portrait.png',
  width: 12,
};

const recipe: AutomationRecipe = {
  description: 'A reversible treatment proof.',
  id: 'canary-look',
  loop: 'product-cleanup',
  name: 'Canary Look',
  steps: [
    { action: 'adaptive-equalize', type: 'apply-photo-action' },
    { export: { fileSuffix: 'ai-treatment', format: 'png' }, type: 'export' },
  ],
  tags: ['test'],
};

function runtime(options: { active?: () => void; capture?: (call: number) => ReturnType<typeof snapshot> | null; outcome?: { documentRevisionAfter: number | null; documentRevisionBefore: number | null; status: 'applied' | 'no-op' } } = {}) {
  let captures = 0;
  let revision = options.outcome?.documentRevisionBefore ?? 1;
  const exportComposite = vi.fn(async () => undefined);
  const showToast = vi.fn();
  const action = vi.fn(async () => ({
    documentRevisionAfter: options.outcome?.documentRevisionAfter ?? 2,
    documentRevisionBefore: options.outcome?.documentRevisionBefore ?? 1,
    sideEffect: 'document' as const,
    status: options.outcome?.status ?? 'applied',
  }));
  action.mockImplementation(async () => {
    const before = revision;
    const after = options.outcome?.documentRevisionAfter ?? before + 1;
    revision = after ?? before;
    return { documentRevisionAfter: after, documentRevisionBefore: options.outcome?.documentRevisionBefore ?? before, sideEffect: 'document' as const, status: options.outcome?.status ?? 'applied' };
  });
  const snapshotComposite = vi.fn(async () => {
    captures += 1;
    return options.capture ? options.capture(captures) : snapshot(captures);
  });
  const assertActive = options.active ?? (() => undefined);
  const actions = {
      adaptiveEqualize: action,
      exportComposite,
      fitToWindow: vi.fn(),
      resizeCanvas: vi.fn(),
      showToast,
      snapshotComposite,
      withTransientImageDocument: async (_file: File, callback: (lease: AutomationTransientDocumentLease) => Promise<unknown>) => callback({
        assertActive,
        documentId: 'leased-document',
        leaseId: 'lease-1',
        mutationAuthority: Object.freeze({
          assertActive,
          isolationToken: Object.freeze({}) as never,
        }),
        sourceDocumentId: 'operator-document',
        sourceTabId: 'operator-tab',
        tabId: 'canary-tab',
      }),
    };
  const value: AutomationRuntime = {
    actions: actions as AutomationRuntime['actions'],
    editor: {
      addTextLayer: vi.fn(),
      applyLayerStylePreset: vi.fn(),
      applyLookPreset: vi.fn(),
      applyTextStylePreset: vi.fn(),
      getDocumentName: () => 'portrait.png',
      getDocumentWitness: () => ({ documentId: 'leased-document', revision }),
      hasDocument: () => true,
      setBackgroundColor: vi.fn(),
      setForegroundColor: vi.fn(),
    },
  };
  return { action, exportComposite, runtime: value, showToast, snapshotComposite };
}

function snapshot(call: number) {
  return {
    blob: new Blob(['png']),
    dataUrl: `data:image/png;base64,c25hc2hvdC0${call.toString()}`,
    height: 5,
    sourceHeight: 10,
    sourceWidth: 12,
    width: 6,
  };
}

const materialization = {
  loadSnapshotFile: async () => new File(['source'], 'portrait.png', { type: 'image/png' }),
};

function reviewedVividSnapshot() {
  return captureLookPresetSnapshotV1({
    id: 'vivid',
    label: 'Vivid',
    nodes: [
      { type: 'vibrance', params: { vibrance: 0.4, saturation: 0.1 } },
      { type: 'brightness-contrast', params: { brightness: 0, contrast: 0.12 } },
    ],
  });
}

describe('runAiTreatmentCanary', () => {
  it('uses the caller-owned session without acquiring another runtime session', async () => {
    const subject = runtime();
    const runRecipe = vi.fn(async () => ({
      documentName: 'portrait.png',
      exportFiles: [],
      notes: [],
      parameters: {},
      recipeId: recipe.id,
      recipeName: recipe.name,
      steps: [{
        index: 0,
        label: 'Apply photo action: Adaptive Equalize',
        outcome: { documentRevisionAfter: 2, documentRevisionBefore: 1, sideEffect: 'document' as const, status: 'applied' as const },
        documentWitnessAfter: { documentId: 'leased-document', revision: 2 },
        documentWitnessBefore: { documentId: 'leased-document', revision: 1 },
        status: 'ran' as const,
        type: 'apply-photo-action' as const,
      }],
    }));
    const session = { runRecipe } as unknown as AutomationRuntimeSession;

    await runAiTreatmentCanaryInSession({ document: documentRef, lookPresetSnapshots: [], materialization, recipe, runtime: subject.runtime }, session);

    expect(runRecipe).toHaveBeenCalledOnce();
    expect(subject.action).not.toHaveBeenCalled();
  });

  it('uses a leased transient document and returns canonical in-memory before/after proof', async () => {
    const subject = runtime();
    const result = await runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [], materialization, recipe, runtime: subject.runtime });

    expect(result).toMatchObject({
      before: { dataUrl: 'data:image/png;base64,c25hc2hvdC01', sourceHeight: 10, sourceWidth: 12 },
      after: { dataUrl: 'data:image/png;base64,c25hc2hvdC02', height: 5, width: 6 },
      document: { documentId: 'leased-document', documentRefId: 'ref-portrait', leaseId: 'lease-1', tabId: 'canary-tab' },
    });
    expect(result.steps).toHaveLength(1);
    expect(result.mutations[0]?.outcome).toMatchObject({ documentRevisionBefore: 1, documentRevisionAfter: 2, status: 'applied' });
    expect(subject.snapshotComposite).toHaveBeenNthCalledWith(1, { documentId: 'leased-document' });
    expect(subject.snapshotComposite).toHaveBeenNthCalledWith(2, { documentId: 'leased-document' });
    expect(subject.exportComposite).not.toHaveBeenCalled();
    expect(subject.showToast).not.toHaveBeenCalled();
  });

  it('exposes only an exact-byte witness when the reviewed source is handle-backed', async () => {
    const source = new File(['source'], 'portrait.png', { type: 'image/png', lastModified: 42 });
    const handleDocument: LibraryDocumentRef = { ...documentRef, source: { kind: 'handle', handle: { getFile: async () => source } as unknown as FileSystemFileHandle } };
    const subject = runtime();
    const result = await runAiTreatmentCanary({ document: handleDocument, lookPresetSnapshots: [], materialization: { ensureReadPermission: async () => true }, recipe, runtime: subject.runtime });
    expect(result.sourceWitness).toMatchObject({ kind: 'file-content-v2', byteLength: 6, lastModified: 42 });
    expect(result.sourceWitness?.kind === 'file-content-v2' && result.sourceWitness.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(result.sourceWitness)).not.toContain('source');
  });

  it('accepts text and resize mutations only with same-document revision witnesses', async () => {
    const subject = runtime();
    const expanded: AutomationRecipe = {
      ...recipe,
      steps: [
        { type: 'resize-canvas', width: 1000, height: 1000 },
        { type: 'add-text-layer', text: { content: 'New collection' } },
        recipe.steps[1]!,
      ],
    };
    const step = (type: 'add-text-layer' | 'resize-canvas', before: number, after: number, status: 'applied' | 'no-op' = 'applied') => ({
      documentWitnessAfter: { documentId: 'leased-document', revision: after },
      documentWitnessBefore: { documentId: 'leased-document', revision: before },
      index: before - 1,
      label: type,
      outcome: { documentRevisionAfter: after, documentRevisionBefore: before, sideEffect: 'document' as const, status },
      status: 'ran' as const,
      type,
    });
    const session = { runRecipe: vi.fn(async () => ({ documentName: 'portrait.png', exportFiles: [], notes: [], parameters: {}, recipeId: expanded.id, recipeName: expanded.name, steps: [step('resize-canvas', 1, 1, 'no-op'), step('add-text-layer', 1, 2)] })) } as unknown as AutomationRuntimeSession;
    const result = await runAiTreatmentCanaryInSession({ document: documentRef, lookPresetSnapshots: [], materialization, recipe: expanded, runtime: subject.runtime }, session);
    expect(result.mutations.map((item) => item.type)).toEqual(['resize-canvas', 'add-text-layer']);

    const switched = { runRecipe: vi.fn(async () => ({ documentName: 'portrait.png', exportFiles: [], notes: [], parameters: {}, recipeId: expanded.id, recipeName: expanded.name, steps: [step('resize-canvas', 1, 1, 'no-op'), { ...step('add-text-layer', 1, 2), documentWitnessAfter: { documentId: 'other-document', revision: 2 } }] })) } as unknown as AutomationRuntimeSession;
    await expect(runAiTreatmentCanaryInSession({ document: documentRef, lookPresetSnapshots: [], materialization, recipe: expanded, runtime: subject.runtime }, switched))
      .rejects.toThrow(/changed document revision/i);
  });

  it('fails closed when the mutation receipt proves no revision change', async () => {
    const subject = runtime({ outcome: { documentRevisionAfter: 4, documentRevisionBefore: 4, status: 'applied' } });
    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [], materialization, recipe, runtime: subject.runtime }))
      .rejects.toThrow(/did not change the editor/i);
  });

  it('opens reviewed canaries with strict transient isolation', async () => {
    const subject = runtime();
    const actions = subject.runtime.actions;
    if (!actions?.withTransientImageDocument) throw new Error('Expected transient lifecycle.');
    const transient = actions.withTransientImageDocument;
    const options: Array<{ isolateDocument?: boolean } | undefined> = [];
    actions.withTransientImageDocument = async (file, callback, lifecycleOptions) => {
      options.push(lifecycleOptions);
      return transient(file, callback, lifecycleOptions);
    };
    await runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [], materialization, recipe, runtime: subject.runtime });
    expect(options).toEqual([{ isolateDocument: true }]);
  });

  it('fails before capture or mutation when a strict lifecycle omits mutation authority', async () => {
    const subject = runtime();
    const actions = subject.runtime.actions;
    if (!actions?.withTransientImageDocument) throw new Error('Expected transient lifecycle.');
    actions.withTransientImageDocument = async (_file, callback) => callback({
      assertActive: () => undefined,
      documentId: 'leased-document',
      leaseId: 'lease-without-authority',
      sourceDocumentId: 'operator-document',
      sourceTabId: 'operator-tab',
      tabId: 'canary-tab',
    } as never);

    await expect(runAiTreatmentCanary({
      document: documentRef,
      lookPresetSnapshots: [],
      materialization,
      recipe,
      runtime: subject.runtime,
    })).rejects.toThrow(/mutation authority is unavailable/i);
    expect(subject.snapshotComposite).not.toHaveBeenCalled();
    expect(subject.action).not.toHaveBeenCalled();
    expect(subject.exportComposite).not.toHaveBeenCalled();
  });

  it('fails when either canonical capture is unavailable', async () => {
    const subject = runtime({ capture: (call) => call === 2 ? null : snapshot(call) });
    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [], materialization, recipe, runtime: subject.runtime }))
      .rejects.toThrow(/after capture failed/i);
  });

  it('fails when the transient lease is lost before the mutation', async () => {
    const subject = runtime({ active: () => { throw new Error('lease lost'); } });
    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [], materialization, recipe, runtime: subject.runtime }))
      .rejects.toThrow('lease lost');
    expect(subject.action).not.toHaveBeenCalled();
  });

  it('rejects recipes without a revision-receipt mutation instead of inferring a change from pixels', async () => {
    const subject = runtime();
    const unsafeRecipe: AutomationRecipe = { ...recipe, steps: [{ presetId: 'cinematic', type: 'apply-look-preset' }] };
    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [], materialization, recipe: unsafeRecipe, runtime: subject.runtime }))
      .rejects.toThrow(/not replay-safe/i);
  });

  it('applies a reviewed portable look snapshot without consulting the live preset registry', async () => {
    const subject = runtime();
    let revision = 1;
    subject.runtime.editor.getDocumentWitness = () => ({ documentId: 'leased-document', revision });
    subject.runtime.editor.applyLookPreset = vi.fn(() => { throw new Error('live registry must not be used'); });
    const applyCapturedLookPreset = vi.fn((preset: { id: string; label: string }) => {
      expect(preset).toMatchObject({ id: 'vivid', label: 'Vivid' });
      revision += 1;
    });
    subject.runtime.editor.applyCapturedLookPreset = applyCapturedLookPreset;
    const lookRecipe: AutomationRecipe = {
      ...recipe,
      id: 'canary-portable-vivid',
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, recipe.steps[1]!],
    };
    const snapshot = reviewedVividSnapshot();

    const result = await runAiTreatmentCanary({
      document: documentRef, lookPresetSnapshots: [snapshot], materialization, recipe: lookRecipe, runtime: subject.runtime,
    });

    expect(result.mutations).toHaveLength(1);
    expect(result.mutations[0]?.type).toBe('apply-look-preset');
    expect(applyCapturedLookPreset).toHaveBeenCalledOnce();
    expect(subject.runtime.editor.applyLookPreset).not.toHaveBeenCalled();
    expect(subject.exportComposite).not.toHaveBeenCalled();
  });

  it('rejects missing, extra, tampered, and incompatible look snapshots before materializing a canary source', async () => {
    const subject = runtime();
    const loadSnapshotFile = vi.fn(materialization.loadSnapshotFile);
    const lookRecipe: AutomationRecipe = {
      ...recipe,
      id: 'canary-portable-invalid',
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, recipe.steps[1]!],
    };
    const snapshot = reviewedVividSnapshot();
    const incompatible = { ...snapshot, opEngineVersion: 'op-registry-v0' } as unknown as typeof snapshot;
    const tampered = { ...snapshot, nodes: [{ ...snapshot.nodes[0]!, params: { contrast: 99 } }] } as unknown as typeof snapshot;

    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [], materialization: { loadSnapshotFile }, recipe: lookRecipe, runtime: subject.runtime })).rejects.toThrow(/cover each referenced/i);
    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [snapshot], materialization: { loadSnapshotFile }, recipe, runtime: subject.runtime })).rejects.toThrow(/cover each referenced/i);
    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [incompatible], materialization: { loadSnapshotFile }, recipe: lookRecipe, runtime: subject.runtime })).rejects.toThrow(/op engine version/i);
    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [tampered], materialization: { loadSnapshotFile }, recipe: lookRecipe, runtime: subject.runtime })).rejects.toThrow(/effective operation parameter/i);
    expect(loadSnapshotFile).not.toHaveBeenCalled();
    expect(subject.action).not.toHaveBeenCalled();
    expect(subject.exportComposite).not.toHaveBeenCalled();
  });

  it('rejects a portable look canary before source materialization when the captured adapter is unavailable', async () => {
    const subject = runtime();
    const loadSnapshotFile = vi.fn(materialization.loadSnapshotFile);
    const lookRecipe: AutomationRecipe = {
      ...recipe,
      id: 'canary-portable-adapter',
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, recipe.steps[1]!],
    };
    const snapshot = reviewedVividSnapshot();

    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [snapshot], materialization: { loadSnapshotFile }, recipe: lookRecipe, runtime: subject.runtime }))
      .rejects.toThrow(/cannot apply the captured/i);
    expect(loadSnapshotFile).not.toHaveBeenCalled();
    expect(subject.runtime.editor.applyLookPreset).not.toHaveBeenCalled();
  });

  it('rejects altered or relabeled audited look snapshots even when the built-in ID and schema remain valid', () => {
    const lookRecipe: AutomationRecipe = {
      ...recipe,
      id: 'canary-portable-policy',
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, recipe.steps[1]!],
    };
    const altered = reviewedVividSnapshot();
    altered.nodes[1]!.params.contrast = 0.13;
    const relabeled = reviewedVividSnapshot();
    relabeled.label = 'Vivid Revised';

    expect(() => detachAiTreatmentCanaryPlan(lookRecipe, [altered]))
      .toThrow(/closed audited policy/i);
    expect(() => detachAiTreatmentCanaryPlan(lookRecipe, [relabeled]))
      .toThrow(/closed audited policy/i);
  });

  it('accepts a covered audited look alongside ordered safe treatment mutations', () => {
    const compound: AutomationRecipe = {
      ...recipe,
      id: 'canary-portable-compound',
      steps: [
        { type: 'resize-canvas', width: 1000, height: 1000 },
        { type: 'apply-photo-action', action: 'adaptive-equalize' },
        { type: 'apply-look-preset', presetId: 'vivid' },
        recipe.steps[1]!,
      ],
    };

    expect(detachAiTreatmentCanaryPlan(compound, [reviewedVividSnapshot()])).toMatchObject({
      recipe: { id: 'canary-portable-compound' },
      lookPresetSnapshots: [expect.objectContaining({ id: 'vivid', label: 'Vivid' })],
    });
  });

  it('still rejects a captured look canary when its revision receipt or rendered proof is unchanged', async () => {
    const noOp = runtime({ capture: () => snapshot(1) });
    noOp.runtime.editor.applyCapturedLookPreset = vi.fn();
    const lookRecipe: AutomationRecipe = {
      ...recipe,
      id: 'canary-portable-noop',
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, recipe.steps[1]!],
    };
    const snapshotDefinition = reviewedVividSnapshot();

    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [snapshotDefinition], materialization, recipe: lookRecipe, runtime: noOp.runtime }))
      .rejects.toThrow(/changed document revision/i);
    expect(noOp.exportComposite).not.toHaveBeenCalled();
  });

  it('rejects a changed portable look receipt when the after capture is visually unchanged', async () => {
    const subject = runtime({ capture: () => snapshot(1) });
    let revision = 1;
    subject.runtime.editor.getDocumentWitness = () => ({ documentId: 'leased-document', revision });
    subject.runtime.editor.applyCapturedLookPreset = vi.fn(() => { revision += 1; });
    const lookRecipe: AutomationRecipe = {
      ...recipe,
      id: 'canary-portable-unchanged-capture',
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, recipe.steps[1]!],
    };
    const snapshotDefinition = reviewedVividSnapshot();

    await expect(runAiTreatmentCanary({ document: documentRef, lookPresetSnapshots: [snapshotDefinition], materialization, recipe: lookRecipe, runtime: subject.runtime }))
      .rejects.toThrow(/after capture did not visibly change/i);
    expect(subject.exportComposite).not.toHaveBeenCalled();
  });

  it('detaches reviewed look snapshots before an awaited source materialization', async () => {
    const subject = runtime();
    let revision = 1;
    subject.runtime.editor.getDocumentWitness = () => ({ documentId: 'leased-document', revision });
    const capturedLabels: string[] = [];
    const capturedContrasts: Array<number | undefined> = [];
    subject.runtime.editor.applyCapturedLookPreset = (preset) => {
      capturedLabels.push(preset.label);
      capturedContrasts.push(typeof preset.nodes[1]?.params?.contrast === 'number' ? preset.nodes[1].params.contrast : undefined);
      revision += 1;
    };
    const lookRecipe: AutomationRecipe = {
      ...recipe,
      id: 'canary-portable-toctou',
      steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, recipe.steps[1]!],
    };
    const snapshots = [reviewedVividSnapshot()];

    await runAiTreatmentCanary({
      document: documentRef,
      lookPresetSnapshots: snapshots,
      materialization: {
        loadSnapshotFile: async () => {
          snapshots[0]!.label = 'Mutated after review';
          snapshots[0]!.nodes[1]!.params.contrast = 0.91;
          lookRecipe.steps[0] = { action: 'adaptive-equalize', type: 'apply-photo-action' };
          return new File(['source'], 'portrait.png', { type: 'image/png' });
        },
      },
      recipe: lookRecipe,
      runtime: subject.runtime,
    });

    expect(capturedLabels).toEqual(['Vivid']);
    expect(capturedContrasts).toEqual([0.12]);
  });
});
