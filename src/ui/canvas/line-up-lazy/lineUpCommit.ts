import type { MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from '@/engine/gl/rawTextureLimits';
import type { LineUpDocumentPlan } from '@/lib/layer/lineUpDocumentPlan';
import type { ShowNotification } from '@/lib/platform/notifications';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import {
  geometryEditCanvasLimitMessage,
  geometryEditDocumentChangedMessage,
  geometryEditNotReadyMessage,
  geometryEditResourceLimitMessage,
  geometryEditUnrepresentableMessage,
} from '@/ui/canvas/geometryEditCopy';
import { planGeometryOfSettled, reportLostMasks, settleMissingMasks } from '@/ui/canvas/missingLayerMasks';

export interface CommitLineUpOptions {
  readonly source: Document;
  readonly layerIds: readonly string[];
  readonly plan: LineUpDocumentPlan;
  readonly historyLabel: string;
  readonly activeTabId: string;
  readonly renderPrecision: 'float16' | 'uint8' | null;
  readonly showToast: ShowNotification;
  readonly fitToWindow?: () => void;
}

/**
 * Commits `Layer ▸ Line Up Photos` as a single History step (one Keep = one Undo), including when
 * the shared-area crop also reallocates document-grid masks on masked groups or adjustment layers.
 */
export async function commitLineUpDocument({
  source,
  layerIds,
  plan,
  historyLabel,
  activeTabId,
  renderPrecision,
  showToast,
  fitToWindow,
}: CommitLineUpOptions): Promise<DocumentCommitWitness | null> {
  if (!plan.hasMaskCropResources || !plan.croppedInCommit || !plan.sharedCrop) {
    const live = useEditorStore.getState();
    if (live.document !== source) {
      showToast(geometryEditDocumentChangedMessage, 'refused');
      return null;
    }
    const witness = live.commitDocumentChange(historyLabel, source, plan.commitDocument);
    if (witness && plan.croppedInCommit) {
      fitToWindow?.();
    }
    return witness;
  }

  const port = shopReadyPort();
  const runtime = port?.renderer() ?? null;
  const initial = useEditorStore.getState();
  const bridge = initial.resourceBridge;
  const precision = renderPrecision ?? 'uint8';
  const isEditing = () => Boolean(port?.editIsActive());

  if (initial.document !== source || !runtime || !bridge || runtime.isContextLost() || isEditing()) {
    showToast(geometryEditNotReadyMessage, 'refused');
    return null;
  }

  const operation = Object.freeze({
    kind: 'crop' as const,
    x: plan.sharedCrop.x,
    y: plan.sharedCrop.y,
    width: plan.sharedCrop.width,
    height: plan.sharedCrop.height,
  });

  const participatingIds = new Set(layerIds);
  const alignedById = new Map(plan.commitDocument.layers.map((layer) => [layer.id, layer]));
  // Apply the aligned participating layer quads + Match Color LUTs onto the cropped document so
  // both alignment and document-grid mask reallocation commit together as one History command.
  const afterTransform = (rawAfter: Document): Document => ({
    ...rawAfter,
    layers: rawAfter.layers.map((layer) => (participatingIds.has(layer.id) ? (alignedById.get(layer.id) ?? layer) : layer)),
  });

  let documentGeometryModule: typeof import('@/lib/document/documentGeometry');
  let resourceModule: typeof import('@/engine/documentGeometryResources');
  let bundleModule: typeof import('@/engine/agentDocumentGeometryResources');
  let transactionModule: typeof import('@/ui/canvas/manualGeometryTransaction');
  let work: ReturnType<typeof import('@/engine/documentGeometryResources').planDocumentGeometryResources>;
  let accounting: ReturnType<typeof import('@/engine/documentGeometryResources').estimateDocumentGeometryResourceByteAccounting>;
  let planned: Extract<ReturnType<typeof import('@/lib/document/documentGeometry').planDocumentGeometry>, { readonly kind: 'planned' }>;

  try {
    [documentGeometryModule, resourceModule, bundleModule, transactionModule] = await Promise.all([
      import('@/lib/document/documentGeometry'),
      import('@/engine/documentGeometryResources'),
      import('@/engine/agentDocumentGeometryResources'),
      import('@/ui/canvas/manualGeometryTransaction'),
    ]);

    const settled = await settleMissingMasks({
      document: source,
      tabId: activeTabId,
      masks: runtime,
      isCurrent: () => useEditorStore.getState().document === source && port?.renderer() === runtime,
    });
    const loaded = useEditorStore.getState();
    if (
      loaded.document !== source
      || loaded.history !== initial.history
      || loaded.resourceBridge !== bridge
      || port?.renderer() !== runtime
      || runtime.isContextLost()
      || isEditing()
    ) {
      showToast(geometryEditDocumentChangedMessage, 'refused');
      return null;
    }

    reportLostMasks(settled, 'noticed', showToast);
    const planResult = planGeometryOfSettled(documentGeometryModule.planDocumentGeometry, settled, source, operation);
    if (planResult.kind === 'unreadable-mask') {
      showToast(planResult.message, 'error');
      return null;
    }
    if (planResult.kind === 'no-op') return null;
    if (planResult.kind === 'refused') {
      showToast(geometryEditUnrepresentableMessage, 'refused');
      return null;
    }

    planned = planResult;
    work = resourceModule.planDocumentGeometryResources(planned);

    const largeGeometry = Math.max(source.width * source.height, planned.outputSize.w * planned.outputSize.h) > 1_000_000
      || [...work.beforePlan, ...work.afterPlan].reduce(
        (pixels, entry) => pixels + entry.width * entry.height * (Number(entry.source) + Number(entry.mask)),
        0,
      ) > 1_000_000;

    if (largeGeometry) {
      if (
        planned.outputSize.w > runtime.caps.maxTextureSize
        || planned.outputSize.h > runtime.caps.maxTextureSize
        || work.afterPlan.some((entry) => entry.width > runtime.caps.maxTextureSize || entry.height > runtime.caps.maxTextureSize)
      ) {
        showToast(geometryEditCanvasLimitMessage(runtime.caps.maxTextureSize), 'refused');
        return null;
      }
      const { executeBoundedGeometry } = await import('@/ui/canvas/boundedGeometryTransaction');
      const witness = await executeBoundedGeometry({
        runtime,
        precision,
        plan: planned,
        afterTransform,
        historyLabel,
        currentRuntime: () => shopReadyPort()?.renderer() ?? null,
        isEditing,
        pauseRendering: (paused) => { if (!paused) shopReadyPort()?.markDirty(); },
        busy: () => undefined,
        toast: showToast,
      });
      return witness ?? null;
    }

    accounting = resourceModule.estimateDocumentGeometryResourceByteAccounting(
      work,
      precision,
      MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
    );
  } catch {
    showToast(pixelFailureReason(geometryEditResourceLimitMessage), 'refused');
    return null;
  }

  const compositorRef = {
    get current(): Compositor | null {
      return shopReadyPort()?.renderer() ?? null;
    },
  } as MutableRefObject<Compositor | null>;

  const witness = await transactionModule.executeCheckedGeometry({
    planned,
    runtime,
    showToast,
    work,
    beforeDocument: source,
    initial,
    accounting,
    companion: undefined,
    bridge,
    compositorRef,
    sourceDocumentEditIsActive: isEditing,
    bundleModule,
    documentGeometryModule,
    afterTransform,
    historyLabel,
    operation,
    fitViewportOnAspectChange: false,
    fitViewportOnSizeChange: true,
    resourceModule,
  });
  return witness ?? null;
}
