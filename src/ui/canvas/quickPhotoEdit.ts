/**
 * Shared quick photo edit entry point for Search Commands and automation, calling the exact same
 * measurement, white-backdrop product protection, compiler, node mapper, and reply formatter that
 * Ask uses. Loaded only on demand.
 */
import { getOpDefinition, withNewOpVersionedParams } from '@/engine/ops/registry';
import {
  CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1,
  CREATIVE_ASSIGNMENT_VERSION_V1,
  type CreativeAssignmentAttemptV1,
  type CreativeAssignmentBriefV1,
  type CreativeAssignmentGraphV1,
  type CreativeAssignmentOperationValueV1,
  type CreativeAssignmentSourceTierV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { scaleCreativeAssignmentNodeV1 } from '@/lib/automation/agent/creativePartner/documentUnits';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { isBrightEnough } from '@/lib/automation/agent/creativePartner/measuredEnhancement';
import { readMeasuredWish } from '@/lib/automation/agent/creativePartner/namedProblems';
import { sampleSelectionCoverage, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import {
  describeAlreadySatisfiedReplyV1,
  describeCreativeAssignmentDraftReplyV1,
} from '@/lib/automation/agent/creativePartner/replyLine';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { EditorCommandRefusalCodeV1 } from '@/lib/automation/recipe/editorCommands';
import {
  admitQuickPhotoEditDocument,
  quickPhotoEditSpec,
  type QuickPhotoEditCommandId,
} from '@/lib/command/quickPhotoEditCatalog';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { captureSelectionArea, stampAdjustmentAreas } from '@/model/AdjustmentArea';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createId, type Layer } from '@/model/Layer';
import { flushPendingRasterCommit, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { insertLayer } from '@/state/layerStateHelpers';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  runQuickPhotoEditWorkerTask,
  type QuickPhotoEditWorkerRequest,
  type QuickPhotoEditWorkerResponse,
} from './quickPhotoEdit.worker';

const SAMPLE_MAX_EDGE = 256;
const LIGHT_BACKDROP_MASK_MAX_EDGE = 1500;
const PROGRESS_DELAY_MS = 1000;
const QUICK_EDIT_DIGEST = '0'.repeat(64);

const QUICK_EDIT_COPY = {
  noVisibleLayer: 'Nothing visible to edit.',
  unsupportedLayers: 'This document cannot be edited with a quick edit yet.',
  noCanvas: 'The photo cannot be read right now. Try again in a moment.',
  changed: 'The photo changed while this ran. Try again.',
  maskUnavailable: 'Could not prepare the product mask on this device. Try again.',
  canceled: 'Canceled.',
} as const;

export type QuickPhotoEditResult =
  | Readonly<{
    ok: true;
    changed: true;
    status: 'applied';
    sideEffect: 'document';
    documentRevisionBefore: number;
    documentRevisionAfter: number;
    message: string;
    layerId: string;
  }>
  | Readonly<{
    ok: true;
    changed: false;
    status: 'nothing-done';
    reason: string;
    message: string;
  }>
  | Readonly<{
    ok: false;
    changed: false;
    status: 'no-op';
    code: EditorCommandRefusalCodeV1;
    reason: string;
    message: string;
  }>;

let activeRun: { readonly id: number; readonly controller: AbortController } | null = null;
let nextRunId = 1;
let workerInstance: Worker | null = null;
let nextWorkerReqId = 1;
const pendingWorkerReqs = new Map<number, {
  readonly resolve: (value: QuickPhotoEditWorkerResponse | null) => void;
  readonly cleanup: () => void;
}>();

function resetQuickEditWorker(): void {
  const prev = workerInstance;
  workerInstance = null;
  try { prev?.terminate(); } catch { /* Best-effort cleanup. */ }
  for (const [, entry] of pendingWorkerReqs) {
    entry.cleanup();
    entry.resolve(null);
  }
  pendingWorkerReqs.clear();
}

function ensureQuickEditWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;
  try {
    const worker = new Worker(new URL('./quickPhotoEdit.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<QuickPhotoEditWorkerResponse>) => {
      const msg = event.data;
      if (!msg || typeof msg.id !== 'number') return;
      const entry = pendingWorkerReqs.get(msg.id);
      if (!entry) return;
      pendingWorkerReqs.delete(msg.id);
      entry.cleanup();
      entry.resolve(msg);
    };
    worker.onerror = () => { resetQuickEditWorker(); };
    workerInstance = worker;
    return worker;
  } catch {
    return null;
  }
}

async function callQuickEditWorker<T extends QuickPhotoEditWorkerResponse>(
  build: (id: number) => QuickPhotoEditWorkerRequest,
  signal: AbortSignal,
): Promise<T | null> {
  if (signal.aborted) return null;
  const worker = ensureQuickEditWorker();
  if (!worker) {
    return runQuickPhotoEditWorkerTask(build(0)).response as T;
  }
  const id = nextWorkerReqId++;
  const request = build(id);
  return new Promise<T | null>((resolve) => {
    const onAbort = () => {
      const active = pendingWorkerReqs.get(id);
      if (!active) return;
      pendingWorkerReqs.delete(id);
      resolve(null);
    };
    const cleanup = () => { signal.removeEventListener('abort', onAbort); };
    if (signal.aborted) { resolve(null); return; }
    signal.addEventListener('abort', onAbort, { once: true });
    pendingWorkerReqs.set(id, {
      resolve: (value) => resolve(value as T | null),
      cleanup,
    });
    try {
      worker.postMessage(request);
    } catch {
      pendingWorkerReqs.delete(id);
      cleanup();
      resolve(runQuickPhotoEditWorkerTask(request).response as T);
    }
  });
}

function clampNodeParamsToRegistry(node: AdjustmentNode): void {
  const def = getOpDefinition(node.type);
  for (const param of def.params) {
    if (param.kind !== 'slider') continue;
    const raw = node.params[param.name];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    if (raw < param.min) node.params[param.name] = param.min;
    else if (raw > param.max) node.params[param.name] = param.max;
  }
}

function alpha8ToFloatTopDown(alpha8: Uint8Array): Float32Array {
  const out = new Float32Array(alpha8.length);
  for (let i = 0; i < alpha8.length; i += 1) out[i] = alpha8[i]! / 255;
  return out;
}

function alpha8ToFloatBottomUp(alpha8: Uint8Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const srcRow = (height - 1 - y) * width;
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) out[dstRow + x] = alpha8[srcRow + x]! / 255;
  }
  return out;
}

function uploadMaskSync(bridge: LayerResourceBridge, layer: Layer, width: number, height: number, alpha8: Uint8Array): void {
  bridge.createMask(layer, 1);
  if (bridge.uploadMaskTopDown) {
    bridge.uploadMaskTopDown(layer.id, width, height, alpha8ToFloatTopDown(alpha8));
  } else {
    bridge.uploadMask(layer.id, width, height, alpha8ToFloatBottomUp(alpha8, width, height));
  }
}

async function installLayerMaskAsync(
  bridge: LayerResourceBridge,
  layer: Layer,
  width: number,
  height: number,
  alpha8: Uint8Array,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted || useEditorStore.getState().resourceBridge !== bridge) return false;
  if (typeof bridge.installLayerMaskCheckedAsync === 'function') {
    const ok = await bridge.installLayerMaskCheckedAsync(layer, width, height, alpha8, { signal });
    if (!ok || signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
      if (ok) {
        try { bridge.disposeLayer(layer.id); } catch { /* Best-effort GPU cleanup. */ }
      }
      return false;
    }
    return true;
  }
  if (typeof bridge.createMask === 'function' && (typeof bridge.uploadMaskTopDown === 'function' || typeof bridge.uploadMask === 'function')) {
    try {
      uploadMaskSync(bridge, layer, width, height, alpha8);
      if (signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
        try { bridge.disposeLayer(layer.id); } catch { /* Best-effort GPU cleanup. */ }
        return false;
      }
      return true;
    } catch {
      try { bridge.disposeLayer(layer.id); } catch { /* Best-effort GPU cleanup. */ }
      return false;
    }
  }
  return false;
}

/** Plans Ask's measured native operations and reply sentence for a quick edit against `stats`. */
export function planQuickPhotoEdit(input: Readonly<{
  askText: string;
  document: Document;
  tier: CreativeAssignmentSourceTierV1;
  stats: PhotoStatistics;
}>): Readonly<{
  kind: 'edit';
  nodes: readonly AdjustmentNode[];
  sentence: string;
}> | Readonly<{
  kind: 'already-satisfied';
  sentence: string;
}> | Readonly<{
  kind: 'refused';
  reason: string;
}> {
  const { askText, document, stats, tier } = input;
  const startGraph: CreativeAssignmentGraphV1 = {
    version: CREATIVE_ASSIGNMENT_GRAPH_VERSION_V1,
    sourceDigest: QUICK_EDIT_DIGEST,
    regions: [],
    protection: null,
    operations: [],
  };
  const brief: CreativeAssignmentBriefV1 = {
    version: CREATIVE_ASSIGNMENT_VERSION_V1,
    assignmentId: 'quick-photo-edit',
    originalText: askText,
    intentRevision: 1,
    clauses: [],
    context: null,
    involvement: 'collaborate',
  };
  const attempt: CreativeAssignmentAttemptV1 = {
    sessionId: 'quick-photo-edit',
    assignmentId: 'quick-photo-edit',
    intentRevision: 1,
    workEpoch: 1,
    attemptId: 'quick-photo-edit-1',
    source: {
      documentId: document.id,
      revision: document.revision,
      replacementEpoch: 0,
      historyEpoch: 0,
      resourceGeneration: 0,
      rendererGeneration: 0,
      width: document.width,
      height: document.height,
      sourceDigest: QUICK_EDIT_DIGEST,
      sourceDigestAlgorithm: 'sha256-native-source-v1',
      sourceTier: tier,
    },
    parentBranchId: null,
    origin: 'local',
  };

  if (
    (readMeasuredWish(askText) === 'light' || askText.trim().toLowerCase() === 'make it brighter')
    && isBrightEnough(stats)
  ) {
    const reply = describeAlreadySatisfiedReplyV1(askText);
    return { kind: 'already-satisfied', sentence: reply?.text ?? 'Already bright enough.' };
  }

  const interpreted = interpretCreativeAssignmentLocallyV1({
    attempt,
    brief,
    graph: startGraph,
    currentDraft: null,
    scope: { kind: 'whole-photo' },
    text: askText,
    conversation: null,
    photoStatistics: stats,
  });
  if (interpreted.code !== 'interpreted') {
    return { kind: 'refused', reason: QUICK_EDIT_COPY.unsupportedLayers };
  }

  const submitted = interpreted.brief.clauses.filter((clause) => interpreted.submittedClauseIds.includes(clause.clauseId));
  if (interpreted.graph.operations.length === 0) {
    if (submitted.some((clause) => clause.support === 'already-satisfied')) {
      const reply = describeAlreadySatisfiedReplyV1(askText);
      return { kind: 'already-satisfied', sentence: reply?.text ?? 'Already done.' };
    }
    return { kind: 'refused', reason: QUICK_EDIT_COPY.unsupportedLayers };
  }

  const documentScale = Math.max(document.width, document.height) / 1500;
  const nodes: AdjustmentNode[] = [];
  for (const operation of interpreted.graph.operations) {
    const { instanceId: _instanceId, scope: _scope, ...value } = operation;
    const mapped = mapCreativeAssignmentTreatmentV1(value as CreativeAssignmentOperationValueV1, createId('adj'));
    if (!mapped) return { kind: 'refused', reason: QUICK_EDIT_COPY.unsupportedLayers };
    scaleCreativeAssignmentNodeV1(mapped, documentScale);
    clampNodeParamsToRegistry(mapped);
    mapped.params = withNewOpVersionedParams(mapped.type, mapped.params);
    nodes.push(mapped);
  }

  const reply = describeCreativeAssignmentDraftReplyV1({
    text: askText,
    before: startGraph,
    after: interpreted.graph,
  });
  return { kind: 'edit', nodes, sentence: reply?.text ?? askText };
}

function refused(
  code: EditorCommandRefusalCodeV1,
  reason: string,
): QuickPhotoEditResult {
  return { ok: false, changed: false, status: 'no-op', code, reason, message: reason };
}

function nothingDone(reason: string): QuickPhotoEditResult {
  return { ok: true, changed: false, status: 'nothing-done', reason, message: reason };
}

/**
 * Runs one quick photo edit with the same measured amounts, white-backdrop protection,
 * layer/selection rules, and reply sentence Ask uses, committing it as a single adjustment layer
 * and a single Undo step.
 */
export async function runQuickPhotoEdit(
  commandId: QuickPhotoEditCommandId,
  actions: CanvasActions | null,
): Promise<QuickPhotoEditResult> {
  const spec = quickPhotoEditSpec(commandId);
  if (!spec) return refused('run-no-op', QUICK_EDIT_COPY.unsupportedLayers);

  flushPendingRasterCommit();
  const state = useEditorStore.getState();
  const before = state.document;
  const admitted = admitQuickPhotoEditDocument(before);
  if (!admitted.ok || !before) {
    const reason = admitted.ok ? QUICK_EDIT_COPY.unsupportedLayers : admitted.reason;
    const code = admitted.ok ? 'run-no-op' : admitted.code;
    actions?.showToast(reason, 'refused');
    return refused(code, reason);
  }

  const selection = before.selection;
  const hasPartialSelection = selection !== null && captureSelectionArea(selection).kind === 'area';
  const bridge = state.resourceBridge;
  if (!bridge) {
    actions?.showToast(QUICK_EDIT_COPY.noCanvas, 'refused');
    return refused('run-no-op', QUICK_EDIT_COPY.noCanvas);
  }

  // Cancel any superseded quick edit so overlapping invocations never race or commit out of order.
  activeRun?.controller.abort();
  const controller = new AbortController();
  const runId = nextRunId++;
  activeRun = { id: runId, controller };

  const replaceKey = `quick-photo-edit:${before.id}`;
  let progressShown = false;
  let canceledByUser = false;
  const progressTimer = setTimeout(() => {
    if (controller.signal.aborted || activeRun?.id !== runId) return;
    progressShown = true;
    actions?.showToast(
      `${spec.title}…`,
      'info',
      {
        label: 'Cancel',
        run: () => {
          canceledByUser = true;
          controller.abort();
        },
      },
      undefined,
      { ...operationNotificationPolicy(before.id, 'info'), replaceKey },
    );
  }, PROGRESS_DELAY_MS);

  const toastWithPolicy = (message: string, tone: 'info' | 'refused' | 'success') => {
    if (progressShown) {
      actions?.showToast(message, tone, undefined, undefined, { ...operationNotificationPolicy(before.id, tone), replaceKey });
    } else {
      actions?.showToast(message, tone);
    }
  };

  const abortResult = (): QuickPhotoEditResult => {
    if (canceledByUser) {
      const msg = `${spec.title} canceled.`;
      toastWithPolicy(msg, 'info');
      return refused('run-no-op', msg);
    }
    if (activeRun?.id !== runId) {
      return refused('run-no-op', QUICK_EDIT_COPY.canceled);
    }
    toastWithPolicy(QUICK_EDIT_COPY.changed, 'refused');
    return refused('run-no-op', QUICK_EDIT_COPY.changed);
  };

  const isStale = () => controller.signal.aborted
    || useEditorStore.getState().document !== before
    || useEditorStore.getState().resourceBridge !== bridge;

  try {
    const sample = bridge.captureCompositeSampleAsync
      ? await bridge.captureCompositeSampleAsync(SAMPLE_MAX_EDGE, controller.signal)
      : bridge.captureCompositeSample(SAMPLE_MAX_EDGE);
    if (isStale()) return abortResult();
    if (!sample) {
      toastWithPolicy(QUICK_EDIT_COPY.noCanvas, 'refused');
      return refused('run-no-op', QUICK_EDIT_COPY.noCanvas);
    }

    const selectionCoverage = hasPartialSelection
      ? sampleSelectionCoverage(selection, sample.width, sample.height)
      : null;

    const analyzed = await callQuickEditWorker<Extract<QuickPhotoEditWorkerResponse, { kind: 'analyse' }>>(
      (id) => ({
        id,
        kind: 'analyse',
        width: sample.width,
        height: sample.height,
        rgba: sample.data,
        selectionCoverage,
      }),
      controller.signal,
    );
    if (isStale()) return abortResult();

    const stats = analyzed?.stats ?? null;
    if (!stats) {
      toastWithPolicy(QUICK_EDIT_COPY.noVisibleLayer, 'refused');
      return refused('run-no-op', QUICK_EDIT_COPY.noVisibleLayer);
    }

    const planned = planQuickPhotoEdit({
      askText: spec.askText,
      document: before,
      tier: admitted.tier,
      stats,
    });
    if (planned.kind === 'refused') {
      toastWithPolicy(planned.reason, 'refused');
      return refused('run-no-op', planned.reason);
    }
    if (planned.kind === 'already-satisfied') {
      toastWithPolicy(planned.sentence, 'info');
      return nothingDone(planned.sentence);
    }

    // On a white/light studio backdrop with no partial user selection, mask the adjustment layer
    // to the product (matching Ask's lightBackgroundProductMaskV1 + expandLightBackgroundMask) so
    // studio white stays #FFFFFF.
    let productMaskAlpha8: Uint8Array | null = null;
    if (!hasPartialSelection && analyzed?.lightReference) {
      let hiSample: { readonly width: number; readonly height: number; readonly data: Uint8Array } | null = null;
      const hiEdge = Math.min(LIGHT_BACKDROP_MASK_MAX_EDGE, Math.max(before.width, before.height));
      if (hiEdge > Math.max(sample.width, sample.height)) {
        hiSample = bridge.captureCompositeSampleAsync
          ? await bridge.captureCompositeSampleAsync(hiEdge, controller.signal)
          : bridge.captureCompositeSample(hiEdge);
        if (isStale()) return abortResult();
      }
      const maskResult = await callQuickEditWorker<Extract<QuickPhotoEditWorkerResponse, { kind: 'product-mask' }>>(
        (id) => ({
          id,
          kind: 'product-mask',
          sampleWidth: hiSample?.width ?? sample.width,
          sampleHeight: hiSample?.height ?? sample.height,
          sampleRgba: hiSample?.data ?? null,
          fallbackMask: analyzed.lightMask,
          targetWidth: before.width,
          targetHeight: before.height,
        }),
        controller.signal,
      );
      if (isStale()) return abortResult();
      if (maskResult) {
        if (!maskResult.hasForeground) {
          const reply = describeAlreadySatisfiedReplyV1(spec.askText);
          const sentence = reply?.text ?? 'Already done.';
          toastWithPolicy(sentence, 'info');
          return nothingDone(sentence);
        }
        if (maskResult.admitted && maskResult.alpha8) {
          productMaskAlpha8 = maskResult.alpha8;
        }
      }
    }

    const baseLayer = createAdjustmentLayer({
      name: spec.title,
      width: before.width,
      height: before.height,
      effects: [],
      adjustmentSelection: 'ignore',
    });
    const stamped = hasPartialSelection
      ? stampAdjustmentAreas(before, baseLayer, planned.nodes)
      : { ok: true as const, nodes: [...planned.nodes] };
    if (!stamped.ok) {
      toastWithPolicy(stamped.message, 'refused');
      return refused('run-no-op', stamped.message);
    }

    const layer: Layer = productMaskAlpha8
      ? { ...baseLayer, effects: stamped.nodes, hasMask: true, maskEnabled: true, maskLinked: true }
      : { ...baseLayer, effects: stamped.nodes };
    const after = insertLayer(before, layer, before.layers.length);

    if (productMaskAlpha8) {
      const maskBytes = productMaskAlpha8;
      const installed = await installLayerMaskAsync(bridge, layer, before.width, before.height, maskBytes, controller.signal);
      if (isStale()) {
        if (installed) {
          try { bridge.disposeLayer(layer.id); } catch { /* Best-effort GPU cleanup. */ }
        }
        return abortResult();
      }
      if (!installed) {
        toastWithPolicy(QUICK_EDIT_COPY.maskUnavailable, 'refused');
        return refused('run-no-op', QUICK_EDIT_COPY.maskUnavailable);
      }
      const redo = () => {
        const currentBridge = useEditorStore.getState().resourceBridge;
        if (!currentBridge) throw new Error('The canvas backing store is unavailable for quick edit mask redo.');
        uploadMaskSync(currentBridge, layer, before.width, before.height, maskBytes);
      };
      const undo = () => {
        const currentBridge = useEditorStore.getState().resourceBridge;
        if (!currentBridge) throw new Error('The canvas backing store is unavailable for quick edit mask undo.');
        currentBridge.disposeLayer(layer.id);
      };
      const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
        planned.sentence,
        before,
        after,
        redo,
        undo,
        [],
        maskBytes.byteLength,
        { selectedLayerIdsAfter: [layer.id] },
      );
      if (!witness) {
        try { bridge.disposeLayer(layer.id); } catch { /* Best-effort GPU cleanup. */ }
        toastWithPolicy(QUICK_EDIT_COPY.changed, 'refused');
        return refused('run-no-op', QUICK_EDIT_COPY.changed);
      }
      const committedAfter = useEditorStore.getState().document;
      toastWithPolicy(planned.sentence, 'success');
      return {
        ok: true,
        changed: true,
        status: 'applied',
        sideEffect: 'document',
        documentRevisionBefore: before.revision,
        documentRevisionAfter: committedAfter?.revision ?? before.revision + 1,
        message: planned.sentence,
        layerId: layer.id,
      };
    }

    const witness = useEditorStore.getState().commitDocumentChange(
      planned.sentence,
      before,
      after,
      { selectedLayerIdsAfter: [layer.id] },
    );
    if (!witness) {
      toastWithPolicy(QUICK_EDIT_COPY.changed, 'refused');
      return refused('run-no-op', QUICK_EDIT_COPY.changed);
    }

    const committedAfter = useEditorStore.getState().document;
    toastWithPolicy(planned.sentence, 'success');
    return {
      ok: true,
      changed: true,
      status: 'applied',
      sideEffect: 'document',
      documentRevisionBefore: before.revision,
      documentRevisionAfter: committedAfter?.revision ?? before.revision + 1,
      message: planned.sentence,
      layerId: layer.id,
    };
  } finally {
    clearTimeout(progressTimer);
    if (activeRun?.id === runId) activeRun = null;
  }
}
