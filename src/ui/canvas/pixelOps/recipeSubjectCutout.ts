import type { Compositor } from '@/engine/Compositor';
import type { AutomationExecutionAlreadyExclusive } from '@/lib/automation/recipe/executionGate';
import type { CanvasMutationOptions, SubjectIsolationResult } from '@/lib/automation/agent/canvasPort';
import { createSubjectBackgroundPreparation } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import { executeExactAgentDocumentCommand } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { RECIPE_SUBJECT_CUTOUT_COPY as COPY } from './recipeSubjectCutoutCopy';

/** Uses Ask's matte preparation; only alpha changes, so labels and texture retain their source pixels. */
export async function isolateRecipeSubject(
  readRenderer: () => Compositor | null,
  options?: CanvasMutationOptions,
  executionAuthority?: AutomationExecutionAlreadyExclusive,
): Promise<SubjectIsolationResult> {
  const check = () => { options?.signal?.throwIfAborted(); options?.assertActive?.(); options?.mutationAuthority?.assertActive(); };
  check();
  const before = useEditorStore.getState().document;
  const renderer = readRenderer();
  const bridge = useEditorStore.getState().resourceBridge;
  const layer = activeLayerOf(before);
  const needsCheck = (reason: string): SubjectIsolationResult => ({ status: 'needs-check', reason });
  if (!before || !renderer || !bridge) return needsCheck(COPY.unavailable);
  if (!layer || before.layers.length !== 1 || layer.type !== 'raster' || layer.locked || layer.hasMask
    || layer.offset.x !== 0 || layer.offset.y !== 0 || layer.rotation !== 0
    || layer.size.w !== before.width || layer.size.h !== before.height || layer.sourceSize.w !== before.width || layer.sourceSize.h !== before.height
    || layer.quad !== undefined || layer.opacity !== 1 || !layer.visible || layer.effects.length !== 0) return needsCheck(COPY.unsupported);
  const neutral = { ...before, selection: null };
  const isCurrent = () => useEditorStore.getState().document === before && readRenderer() === renderer && useEditorStore.getState().resourceBridge === bridge;
  const source = { identity: before, revision: before.revision, width: before.width, height: before.height, sourceTier: 'S1' as const };
  let preview: ReturnType<Compositor['captureCompositeSample']> | null = null;
  const preparation = createSubjectBackgroundPreparation({
    read: () => isCurrent() ? source : null,
    capture: () => renderer.readCompositePixelsSrgb(neutral).data,
    capturePreview: () => preview ??= renderer.captureCompositeSample(neutral, 1500),
    refineFullFromSource: async (_source, seed, grid, signal) => {
      check();
      if (signal.aborted || !isCurrent()) return null;
      return renderer.refineSubjectCutoutGpu(neutral, seed, grid);
    },
    cutout: async (working, rgba, signal) => {
      const { computeSubjectCutout } = await import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
      return computeSubjectCutout({ ...working, rgba, documentId: before.id }, signal, undefined, { retainRuntime: true });
    },
  });
  const signal = options?.signal ?? new AbortController().signal;
  try {
    preview = renderer.captureCompositeSample(neutral, 1500);
    // An existing alpha channel is already the person's cutout. Never replace it with an inferred matte.
    let transparent = false, visible = false;
    for (let i = 3; i < preview.data.length; i += 4) {
      transparent ||= preview.data[i] !== 255;
      visible ||= preview.data[i]! > 0;
    }
    if (!visible) return needsCheck(COPY.needsCheck);
    if (transparent) return { status: 'ready' };
    const working = await preparation.getWorking(signal);
    check();
    if (!isCurrent()) throw new Error('The photo changed during subject isolation.');
    if (!working || preparation.isSubjectLowConfidence()) return needsCheck(COPY.needsCheck);
    // A catalogue recipe cannot infer whether the person or a carried/displayed product is the intended subject.
    if (preparation.hasFace()) return needsCheck(COPY.person);
    const alpha = await preparation.getRefined('subject', signal);
    check();
    if (!isCurrent()) throw new Error('The photo changed during subject isolation.');
    if (!alpha || alpha.length !== before.width * before.height) return needsCheck(COPY.needsCheck);
    const target = { ...layer, hasMask: true, maskEnabled: true, maskLinked: true };
    const install = () => {
      const live = useEditorStore.getState().resourceBridge;
      if (!live?.uploadMaskTopDown) throw new Error('The layer-mask backing store is unavailable.');
      const normalized = new Float32Array(alpha.length);
      for (let i = 0; i < alpha.length; i++) normalized[i] = alpha[i]! / 255;
      try {
        live.createMask(target, 1);
        live.uploadMaskTopDown(target.id, before.width, before.height, normalized);
        if (useEditorStore.getState().resourceBridge !== live) throw new Error('The mask backing store changed.');
      } catch (error) { live.deleteMask(target.id); throw error; }
    };
    const remove = () => {
      const live = useEditorStore.getState().resourceBridge;
      if (!live) throw new Error('The layer-mask backing store is unavailable.');
      live.deleteMask(target.id);
    };
    const result = await executeExactAgentDocumentCommand({
      expectedDocument: before,
      label: COPY.label,
      executionAuthority,
      signal,
      assertActive: check,
      isolationToken: options?.mutationAuthority?.isolationToken,
      resourceRedo: install,
      resourceUndo: remove,
      resourceMemoryBytes: alpha.byteLength,
      onExactPublication: publication => options?.onCheckedDocumentSuccessor?.(publication.published),
      withPublication: publish => {
        check();
        if (!isCurrent()) return;
        const history = useEditorStore.getState().history;
        install();
        const result = publish();
        if (result.code !== 'committed' && useEditorStore.getState().document === before && useEditorStore.getState().history === history) remove();
      },
      build: current => ({ ok: true, after: { ...current, layers: [target] }, receipt: {} }),
    });
    if (result.code !== 'committed') throw new Error('Subject cutout could not be published: ' + result.code);
    return { status: 'ready', outcome: { status: 'applied', sideEffect: 'document', historyLabel: COPY.label,
      documentRevisionBefore: before.revision, documentRevisionAfter: useEditorStore.getState().document?.revision ?? null } };
  } finally { preparation.dispose(); }
}
