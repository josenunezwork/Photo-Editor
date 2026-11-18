import { resampleBilinearUncached } from '@/lib/bilinearResample';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { layerQuadFromCorners } from '@/lib/layer/layerQuad';
import { layerRotationCenter } from '@/lib/layer/layerTransform';
import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import {
  cropRectFromOperationV1,
  type CropOperationValueV1,
  type DenoiseOperationValueV1,
  type StraightenOperationValueV1,
} from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { commandPublishedForDocument, commandPublishedForWitness, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';
import { constrainRotatedCrop, cropOutputRect, documentForCropRotation } from '@/tools/cropGeometry';
import { fullLayerHistoryBytes } from '@/ui/canvas/pixelOps/regionTileHistory';
import { WHOLE_LAYER_FILTER_CATALOG } from '@/ui/canvas/pixelOps/wholeLayerFilterCatalog';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import {
  commitWholeLayerPixelOpTransaction,
  WholeLayerPixelOpIntegrityError,
  wholeLayerPixelOpPublicationIsExact,
} from '@/ui/canvas/pixelOps/wholeLayerPixelOpTransaction';

/** Draft preview edge for destructive denoise, matching desktop viewport width inside NLM's 1024 cap. */
export const CREATIVE_PARTNER_DENOISE_DRAFT_EDGE_V1 = 896;
const NLM_FULL_RES_WORKING_EDGE = 1024;

export type DenoiseKernelRunnerV1 = (
  pixels: Uint8Array,
  width: number,
  height: number,
  h: number,
  signal: AbortSignal,
) => Promise<Uint8Array | null>;

export interface SplitCreativeAssignmentGraphV1 {
  readonly mappedGraph: CreativeAssignmentGraphV1;
  readonly crop: CropOperationValueV1 | null;
  readonly straighten: StraightenOperationValueV1 | null;
  readonly denoise: DenoiseOperationValueV1 | null;
  readonly hasGeometryOrDenoise: boolean;
}

export function splitCreativeAssignmentGraphV1(graph: CreativeAssignmentGraphV1): SplitCreativeAssignmentGraphV1 {
  let crop: CropOperationValueV1 | null = null;
  let straighten: StraightenOperationValueV1 | null = null;
  let denoise: DenoiseOperationValueV1 | null = null;
  const mappedOperations = graph.operations.filter(op => {
    if (op.kind === 'crop') {
      if (op.leftPixels > 0 || op.topPixels > 0 || op.rightPixels > 0 || op.bottomPixels > 0) {
        const { instanceId: _id, scope: _scope, ...value } = op;
        crop = value;
      }
      return false;
    }
    if (op.kind === 'straighten') {
      if (op.angleMillidegrees !== 0) {
        const { instanceId: _id, scope: _scope, ...value } = op;
        straighten = value;
      }
      return false;
    }
    if (op.kind === 'denoise') {
      if (op.denoisePermille > 0) {
        const { instanceId: _id, scope: _scope, ...value } = op;
        denoise = value;
      }
      return false;
    }
    return CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.includes(op.kind);
  });
  return {
    mappedGraph: { ...graph, operations: mappedOperations },
    crop,
    straighten,
    denoise,
    hasGeometryOrDenoise: crop !== null || straighten !== null || denoise !== null,
  };
}

export function denoiseFilterStrengthHV1(denoisePermille: number): number {
  return Math.max(2, Math.min(64, Math.round((Math.max(0, Math.min(1000, denoisePermille)) / 1000) * 64)));
}

export function createSessionDenoiseRunnerV1(customRunner?: DenoiseKernelRunnerV1): Readonly<{
  run: DenoiseKernelRunnerV1;
  dispose: () => void;
}> {
  if (customRunner) {
    return { run: customRunner, dispose: () => {} };
  }
  let workerHost: WholeLayerFilterWorkerHost | null = null;
  let loadingHost: Promise<WholeLayerFilterWorkerHost | null> | null = null;
  let disposed = false;

  const ensureHost = async (): Promise<WholeLayerFilterWorkerHost | null> => {
    if (disposed) return null;
    if (workerHost) return workerHost;
    loadingHost ??= import('@/ui/canvas/pixelOps/wholeLayerFilterWorkerFactory')
      .then(({ createWholeLayerFilterWorkerHost }) => {
        if (disposed) return null;
        workerHost = createWholeLayerFilterWorkerHost();
        return workerHost;
      })
      .catch(() => null);
    return loadingHost;
  };

  return {
    async run(pixels, width, height, h, signal) {
      if (disposed || signal.aborted) return null;
      const host = await ensureHost();
      if (!host || disposed || signal.aborted) return null;
      if (host.busy) {
        host.cancel('Superseded Ask denoise preview.');
      }
      const identity = host.nextIdentity('ask-denoise', 'base', 0);
      const copy = new Uint8ClampedArray(pixels.length);
      copy.set(pixels);
      const searchRadius = Math.max(width, height) <= CREATIVE_PARTNER_DENOISE_DRAFT_EDGE_V1 ? 4 : 5;
      const outcome = await host.run(
        {
          identity,
          method: 'denoiseImage',
          params: { patchRadius: 2, searchRadius, h },
          width,
          height,
          pixels: copy,
        },
        signal,
      );
      if (outcome.kind !== 'ok' || signal.aborted) return null;
      return new Uint8Array(outcome.data.buffer, outcome.data.byteOffset, outcome.data.byteLength);
    },
    dispose() {
      disposed = true;
      workerHost?.dispose();
      workerHost = null;
    },
  };
}

/**
 * Applies straighten rotation to a transient preview document. Without an explicit crop rect,
 * raster layers scale uniformly so the inscribed auto-cropped rectangle fills the frame.
 */
export function applyStraightenPreviewTransformV1(
  document: Document,
  straighten: StraightenOperationValueV1,
  hasExplicitCrop: boolean,
): Document {
  const angle = (straighten.angleMillidegrees * Math.PI) / 180_000;
  if (!angle) return document;
  const rotated = documentForCropRotation(document, angle);
  if (hasExplicitCrop) return rotated;
  const fitted = constrainRotatedCrop({ x: 0, y: 0, w: document.width, h: document.height }, document, angle);
  if (!(fitted.w > 0) || !(fitted.h > 0)) return rotated;
  const zoomFactor = Math.max(document.width / fitted.w, document.height / fitted.h);
  const center = { x: document.width / 2, y: document.height / 2 };
  return {
    ...rotated,
    layers: rotated.layers.map(layer => {
      if (layer.type !== 'raster') return layer;
      if (layer.quad) {
        const quad = layerQuadFromCorners(
          layer.quad.corners.map(point => ({
            x: center.x + (point.x - center.x) * zoomFactor,
            y: center.y + (point.y - center.y) * zoomFactor,
          })),
        );
        return { ...layer, quad: quad ?? layer.quad };
      }
      const lc = layerRotationCenter(layer);
      const sc = {
        x: center.x + (lc.x - center.x) * zoomFactor,
        y: center.y + (lc.y - center.y) * zoomFactor,
      };
      const size = { w: layer.size.w * zoomFactor, h: layer.size.h * zoomFactor };
      return {
        ...layer,
        size,
        offset: { x: sc.x - size.w / 2, y: sc.y - size.h / 2 },
      };
    }),
  };
}

export async function prepareDenoisePreviewDocumentV1(input: Readonly<{
  compiledDocument: Document;
  sourceDocument: Document;
  renderer: Compositor;
  denoisePermille: number;
  signal: AbortSignal;
  runDenoise: DenoiseKernelRunnerV1;
}>): Promise<Readonly<{ document: Document; previewLayerId: string }> | null> {
  const { compiledDocument, sourceDocument, renderer, denoisePermille, signal, runDenoise } = input;
  const baseLayer = sourceDocument.layers[0];
  if (!baseLayer || baseLayer.type !== 'raster') return null;
  const plainBase: Document = {
    ...sourceDocument,
    selection: null,
    layers: [{ ...baseLayer, effects: [] }],
  };
  renderer.invalidate();
  const sample = renderer.captureCompositeSample(plainBase, CREATIVE_PARTNER_DENOISE_DRAFT_EDGE_V1);
  if (
    signal.aborted
    || sample.width < 1
    || sample.height < 1
    || sample.data.length !== sample.width * sample.height * 4
  ) {
    return null;
  }
  const h = denoiseFilterStrengthHV1(denoisePermille);
  const denoised = await runDenoise(sample.data, sample.width, sample.height, h, signal);
  if (!denoised || signal.aborted || denoised.length !== sample.width * sample.height * 4) return null;

  const previewLayerId = createId('cp-denoise-preview');
  renderer.uploadPixelsToLayer(previewLayerId, sample.width, sample.height, denoised);
  const previewDocument: Document = {
    ...compiledDocument,
    activeLayerId: compiledDocument.activeLayerId === baseLayer.id ? previewLayerId : compiledDocument.activeLayerId,
    layers: compiledDocument.layers.map((layer, index) => (
      index === 0 && layer.id === baseLayer.id
        ? { ...layer, id: previewLayerId, sourceSize: { w: sample.width, h: sample.height } }
        : layer
    )),
  };
  return { document: previewDocument, previewLayerId };
}

/**
 * Full-size denoise for Keep: exact NLM at <= 1024 px, and Laplacian-band NLM + high-frequency
 * grain soft-thresholding above 1024 px so 12-50 MP photographs keep full-resolution sharp edges.
 */
export async function computeFullSizeDenoiseV1(
  source: ReadbackPixels,
  denoisePermille: number,
  signal: AbortSignal,
  runDenoise: DenoiseKernelRunnerV1,
): Promise<Uint8Array | null> {
  const { width, height, data } = source;
  const h = denoiseFilterStrengthHV1(denoisePermille);
  const longEdge = Math.max(width, height);
  if (longEdge <= NLM_FULL_RES_WORKING_EDGE) {
    return runDenoise(data, width, height, h, signal);
  }
  const scale = NLM_FULL_RES_WORKING_EDGE / longEdge;
  const workW = Math.max(1, Math.round(width * scale));
  const workH = Math.max(1, Math.round(height * scale));
  const downsampled = resampleBilinearUncached(
    { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) },
    workW,
    workH,
  );
  if (signal.aborted) return null;
  const denoisedLow = await runDenoise(
    new Uint8Array(downsampled.data.buffer, downsampled.data.byteOffset, downsampled.data.byteLength),
    workW,
    workH,
    h,
    signal,
  );
  if (!denoisedLow || signal.aborted) return null;
  const upsampledOrig = resampleBilinearUncached(downsampled, width, height);
  const upsampledLow = resampleBilinearUncached(
    { width: workW, height: workH, data: new Uint8ClampedArray(denoisedLow.buffer, denoisedLow.byteOffset, denoisedLow.byteLength) },
    width,
    height,
  );
  const out = new Uint8Array(data.length);
  const threshold = Math.max(1, Math.round(h * 0.55));
  const origBytes = upsampledOrig.data;
  const lowBytes = upsampledLow.data;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      const detail = data[i + c]! - origBytes[i + c]!;
      const shrunk = detail > threshold ? detail - threshold : detail < -threshold ? detail + threshold : 0;
      const sum = lowBytes[i + c]! + shrunk;
      out[i + c] = sum <= 0 ? 0 : sum >= 255 ? 255 : sum;
    }
    out[i + 3] = data[i + 3]!;
  }
  return out;
}

export function buildGeometryKeepOperationV1(
  size: Readonly<{ width: number; height: number }>,
  crop: CropOperationValueV1 | null,
  straighten: StraightenOperationValueV1 | null,
): Extract<DocumentGeometryOperation, { kind: 'crop' }> {
  const angle = straighten ? (straighten.angleMillidegrees * Math.PI) / 180_000 : 0;
  const baseRect = crop
    ? cropRectFromOperationV1(size, crop)
    : { x: 0, y: 0, w: size.width, h: size.height };
  const out = cropOutputRect({ x: baseRect.x, y: baseRect.y, w: baseRect.w, h: baseRect.h }, size, angle, true);
  return {
    kind: 'crop',
    x: out.x,
    y: out.y,
    width: out.w,
    height: out.h,
    ...(angle !== 0 ? { angle } : {}),
  };
}

export async function commitFullSizeDenoiseKeepV1(input: Readonly<{
  beforeDocument: Document;
  afterModelDocument: Document;
  initialHistory: HistoryState;
  renderer: Compositor;
  bridge: LayerResourceBridge;
  denoisePermille: number;
  hasModelAdjustments: boolean;
  signal: AbortSignal;
  runDenoise: DenoiseKernelRunnerV1;
}>): Promise<
  | Readonly<{ code: 'committed'; historyCommand: Command }>
  | Readonly<{ code: 'refused'; reason: 'cancelled' | 'stale-source' | 'publication-refused' }>
  | Readonly<{ code: 'uncertain' }>
> {
  const {
    beforeDocument, afterModelDocument, initialHistory, renderer, bridge,
    denoisePermille, hasModelAdjustments, signal, runDenoise,
  } = input;
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  const initial = useEditorStore.getState();
  const baseLayer = beforeDocument.layers[0];
  const copyLayerChecked = bridge.copyLayerChecked;
  const restoreLayerChecked = bridge.restoreLayerChecked;
  if (
    initial.document !== beforeDocument
    || initial.history !== initialHistory
    || initial.resourceBridge !== bridge
    || renderer.isContextLost()
    || !baseLayer
    || baseLayer.type !== 'raster'
    || !copyLayerChecked
    || !restoreLayerChecked
  ) {
    return { code: 'refused', reason: 'stale-source' };
  }

  const sourcePixels = renderer.readLayerPixelsSrgb(baseLayer);
  if (!sourcePixels) return { code: 'refused', reason: 'publication-refused' };

  const output = await computeFullSizeDenoiseV1(sourcePixels, denoisePermille, signal, runDenoise);
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  if (!output || output.byteLength !== sourcePixels.data.byteLength) {
    return { code: 'refused', reason: 'publication-refused' };
  }

  const state = useEditorStore.getState();
  if (
    state.document !== beforeDocument
    || state.history !== initialHistory
    || state.resourceBridge !== bridge
    || renderer.isContextLost()
  ) {
    return { code: 'refused', reason: 'stale-source' };
  }

  const label = WHOLE_LAYER_FILTER_CATALOG.denoiseImage.label;
  const backupId = createId('op-backup');
  const finalId = createId('op-final');
  const historyBytes = fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height);

  let witness;
  try {
    witness = commitWholeLayerPixelOpTransaction({
      backupId,
      finalId,
      layerId: baseLayer.id,
      expectedDocumentId: beforeDocument.id,
      expectedRevision: beforeDocument.revision + 1,
      original: sourcePixels,
      expected: { width: sourcePixels.width, height: sourcePixels.height, data: output },
      copyLayer: copyLayerChecked,
      upload: () => renderer.uploadPixelsToLayer(baseLayer.id, sourcePixels.width, sourcePixels.height, output),
      readback: () => renderer.readLayerPixelsSrgb(baseLayer),
      restoreLayer: restoreLayerChecked,
      disposeBackup: bridge.disposeBackup,
      commit: () => (
        hasModelAdjustments
          ? state.commitCompletedDocumentResourceCommand(
              label,
              beforeDocument,
              { ...afterModelDocument, revision: beforeDocument.revision + 1 },
              () => { useEditorStore.getState().resourceBridge?.restoreLayer(finalId, baseLayer.id); },
              () => { useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id); },
              [finalId, backupId],
              historyBytes,
            )
          : state.commitCompletedResourceCommand(
              label,
              () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, baseLayer.id),
              () => { useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id); },
              [finalId, backupId],
              historyBytes,
            )
      ),
    });
  } catch (error) {
    if (error instanceof WholeLayerPixelOpIntegrityError) return { code: 'uncertain' };
    return { code: 'refused', reason: 'publication-refused' };
  }

  const publishedState = useEditorStore.getState();
  const published = publishedState.document;
  const publishedCommand = commandPublishedForDocument(published);
  const publication = {
    witness,
    published,
    publishedCommand,
    topUndoCommand: publishedState.history.undoStack[publishedState.history.undoStack.length - 1],
  };
  if (!wholeLayerPixelOpPublicationIsExact(publication) || commandPublishedForWitness(witness) !== publication.publishedCommand) {
    return { code: 'uncertain' };
  }
  return { code: 'committed', historyCommand: publication.publishedCommand };
}
