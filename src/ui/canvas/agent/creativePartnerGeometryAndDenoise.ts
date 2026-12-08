import { resampleBilinearUncached } from '@/lib/bilinearResample';
import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { layerQuadFromCorners } from '@/lib/layer/layerQuad';
import { layerRotationCenter } from '@/lib/layer/layerTransform';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CreativeAssignmentNativeEffectIdV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { describeCreativeAssignmentProgramV1, readCreativeAssignmentProgramV1, updateCreativeAssignmentProgramV1, writeCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentProgram';
import {
  cropRectFromOperationV1,
  type CropOperationValueV1,
  type DenoiseOperationValueV1,
  type StraightenOperationValueV1,
} from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { creativeAssignmentHistoryLabelV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { findSolidSubjectBackdropV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { addSubjectContactShadow, frameSubjectOnBackground, replaceSubjectBackground, upsampleAlpha8Bilinear, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createId, createRasterLayer } from '@/model/Layer';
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

export type FrameSubjectOperationValueV1 = Extract<CreativeAssignmentOperationValueV1, { kind: 'frame-subject' }>;
export type FloorShadowOperationValueV1 = Extract<CreativeAssignmentOperationValueV1, { kind: 'floor-shadow' }>;

export interface SubjectFrameRenderContextV1 {
  readonly getWorking: (signal: AbortSignal) => Promise<Readonly<{ width: number; height: number; alpha: Uint8Array; sourceAlphaCutout?: boolean }> | null>;
  readonly getFullAlpha: (signal: AbortSignal) => Promise<Uint8Array | null>;
}

export interface SplitCreativeAssignmentGraphV1 {
  readonly mappedGraph: CreativeAssignmentGraphV1;
  readonly crop: CropOperationValueV1 | null;
  readonly straighten: StraightenOperationValueV1 | null;
  readonly denoise: DenoiseOperationValueV1 | null;
  readonly frameSubject: FrameSubjectOperationValueV1 | null;
  readonly floorShadow: FloorShadowOperationValueV1 | null;
  readonly markRemoval: Extract<CreativeAssignmentGraphV1['operations'][number], { kind: 'mark-removal' }> | null;
  /** “Lift this” / “duplicate this”: the marked region's pixels onto a new layer at Keep; the draft changes nothing. */
  readonly layerFromArea: Readonly<{ cut: boolean; regionId: string }> | null;
  readonly backdropRgb: readonly [number, number, number] | null;
  readonly changesDocumentPixelsOrGeometry: boolean;
}

export function splitCreativeAssignmentGraphV1(graph: CreativeAssignmentGraphV1): SplitCreativeAssignmentGraphV1 {
  const program = readCreativeAssignmentProgramV1(graph);
  const operations = program?.pre.map(layer => layer.operation) ?? graph.operations;
  let crop: CropOperationValueV1 | null = null;
  let straighten: StraightenOperationValueV1 | null = null;
  let denoise: DenoiseOperationValueV1 | null = null;
  let frameSubject: FrameSubjectOperationValueV1 | null = null;
  let floorShadow: FloorShadowOperationValueV1 | null = null;
  let markRemoval: SplitCreativeAssignmentGraphV1['markRemoval'] = null;
  let layerFromArea: SplitCreativeAssignmentGraphV1['layerFromArea'] = null;
  const backdrop = operations.some(op => op.kind === 'frame-subject' || op.kind === 'floor-shadow')
    ? findSolidSubjectBackdropV1(graph) : null;
  const mappedOperations = operations.filter(op => {
    if (op.kind === 'crop') {
      if (op.leftPixels > 0 || op.topPixels > 0 || op.rightPixels > 0 || op.bottomPixels > 0 || (op.outputSquarePixels ?? 0) > 0) {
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
    if (op.kind === 'frame-subject') {
      const { instanceId: _id, scope: _scope, ...value } = op;
      frameSubject = value;
      return false;
    }
    if (op.kind === 'floor-shadow') {
      const { instanceId: _id, scope: _scope, ...value } = op;
      floorShadow = value;
      return false;
    }
    if (op.kind === 'mark-removal') {
      if (op.retouchPermille > 0) markRemoval = op;
      return false;
    }
    if (op.kind === 'layer-from-area') {
      if (op.scope.kind === 'region') layerFromArea = { cut: op.cut === 1, regionId: op.scope.regionId };
      return false;
    }
    return op.instanceId !== backdrop?.instanceId && CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.includes(op.kind);
  });
  // A region only the backdrop fill or a new layer used compiles to nothing; its mask stays with the candidate.
  const splitRegionIds = new Set([backdrop?.scope.regionId, (layerFromArea as SplitCreativeAssignmentGraphV1['layerFromArea'])?.regionId].filter(id => id !== undefined));
  const mappedRegions = splitRegionIds.size > 0 ? graph.regions.filter(region => !splitRegionIds.has(region.regionId)
    || mappedOperations.some(op => op.scope.kind === 'region' && op.scope.regionId === region.regionId)
    || graph.protection?.regionId === region.regionId) : graph.regions;
  let mappedGraph = graph;
  if (mappedOperations.length !== operations.length || mappedRegions !== graph.regions) {
    const mapped = program && updateCreativeAssignmentProgramV1(program, mappedOperations, mappedRegions);
    if (mapped && program) {
      const intent = program.intent.filter(item => mapped.pre.some(layer => layer.id === item.layerId));
      mappedGraph = writeCreativeAssignmentGraphV1(describeCreativeAssignmentProgramV1(mapped, intent, program.steerEpoch));
    } else {
      mappedGraph = { ...graph, operations: mappedOperations, regions: mappedRegions };
    }
  }
  return {
    mappedGraph,
    crop,
    straighten,
    denoise,
    frameSubject,
    floorShadow,
    markRemoval,
    layerFromArea,
    backdropRgb: backdrop ? [backdrop.redByte, backdrop.greenByte, backdrop.blueByte] : null,
    changesDocumentPixelsOrGeometry: crop !== null || straighten !== null || denoise !== null || frameSubject !== null || floorShadow !== null || markRemoval !== null || layerFromArea !== null,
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
    ...((crop?.outputSquarePixels ?? 0) > 0 ? { outputSquarePixels: crop?.outputSquarePixels } : {}),
  };
}

/**
 * Raster effects ahead of the frame stay on the source raster. Later effects need the
 * cropped backdrop, where a spatial filter can no longer sample pixels outside the frame.
 */
export function installOrderedFrameEffectsV1(
  after: Document,
  compiled: Document,
  graph: CreativeAssignmentGraphV1,
  effectIds: readonly CreativeAssignmentNativeEffectIdV1[],
  adjustmentLayerId: string,
): Document {
  const border = graph.operations.findIndex(op => op.kind === 'crop' || op.kind === 'straighten');
  const trailingInstances = new Set(graph.operations.slice(border + 1).map(op => op.instanceId));
  const trailingIds = new Set(effectIds.filter(effect => trailingInstances.has(effect.instanceId)).map(effect => effect.effectId));
  const trailing: AdjustmentNode[] = [];
  const beforeOnly = (effects: readonly AdjustmentNode[]) => effects.filter(effect => {
    if (!trailingIds.has(effect.id)) return true;
    trailing.push(effect);
    return false;
  });
  const layers = after.layers.map((layer, index) =>
    index === 0 ? { ...layer, effects: beforeOnly(compiled.layers[0]?.effects ?? layer.effects) } : layer);
  const size = { w: after.width, h: after.height };
  for (const layer of compiled.layers.slice(after.layers.length)) {
    const effects = beforeOnly(layer.effects);
    if (effects.length) layers.push({ ...layer, effects, size, sourceSize: size });
  }
  if (trailing.length) layers.push(createAdjustmentLayer({
    id: adjustmentLayerId, name: after.name, width: after.width, height: after.height, effects: trailing,
  }));
  return { ...after, layers };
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

const SUBJECT_FRAME_PREVIEW_MAX_EDGE = 1000;

function resolveBackdropRgbForSubjectFrame(
  rgba: Uint8Array,
  width: number,
  height: number,
  sourceAlphaCutout: boolean,
  preferredBackgroundRgb?: readonly [number, number, number] | null,
  sweep?: ReturnType<typeof estimateStudioSweepField> | null,
): readonly [number, number, number] | null {
  if (preferredBackgroundRgb) return preferredBackgroundRgb;
  if (sourceAlphaCutout) return [255, 255, 255];
  const border = cutoutBorderStatistics({ width, height, data: rgba });
  if (border) {
    return [Math.round(border.mean[0]!), Math.round(border.mean[1]!), Math.round(border.mean[2]!)];
  }
  const resolvedSweep = sweep !== undefined ? sweep : estimateStudioSweepField({ width, height, data: rgba });
  if (resolvedSweep) {
    return [
      Math.round(resolvedSweep.borderRgb[0]),
      Math.round(resolvedSweep.borderRgb[1]),
      Math.round(resolvedSweep.borderRgb[2]),
    ];
  }
  return null;
}

function renderSubjectFrameOrShadowPixels(input: Readonly<{
  width: number;
  height: number;
  rgba: Uint8Array;
  subjectAlpha: Uint8Array;
  background: readonly [number, number, number];
  sourceAlphaCutout: boolean;
  replaceBackdrop: boolean;
  frameSubject: FrameSubjectOperationValueV1 | null;
  floorShadow: FloorShadowOperationValueV1 | null;
  targetWidth: number;
  targetHeight: number;
  sweep?: ReturnType<typeof estimateStudioSweepField> | null;
}>): Readonly<{ width: number; height: number; rgba: Uint8Array }> | null {
  const { width, height, rgba, subjectAlpha, background, sourceAlphaCutout, replaceBackdrop, frameSubject, floorShadow, targetWidth, targetHeight } = input;
  const sweep = input.sweep !== undefined ? input.sweep : (sourceAlphaCutout ? null : estimateStudioSweepField({ width, height, data: rgba }));
  const shadowStrength = floorShadow ? floorShadow.strengthPermille / 500 : 1;
  try {
    if (frameSubject) {
      const targetFill = Math.max(0.3, Math.min(0.96, 1 - 2 * (frameSubject.marginPermille / 1000)));
      const framed = frameSubjectOnBackground({
        width,
        height,
        rgba,
        subjectAlpha,
        background,
        sourceHasStraightAlpha: sourceAlphaCutout,
        targetSize: { width: targetWidth, height: targetHeight },
        targetFill,
        shadow: floorShadow ? 'rebuild' : (sourceAlphaCutout ? 'none' : 'keep'),
        shadowStrength,
        allowNearBottomShadow: floorShadow !== null,
        sweep,
      });
      return { width: framed.width, height: framed.height, rgba: framed.rgba };
    }
    if (floorShadow) {
      if (!sourceAlphaCutout && !replaceBackdrop) {
        return { width, height, rgba: addSubjectContactShadow(width, height, rgba, subjectAlpha, shadowStrength) };
      }
      const bbox = wholeProductBounds(subjectAlpha, { width, height });
      const borderBand = Math.max(8, Math.round(Math.min(width, height) * 0.045));
      // Tightly cropped cutouts touching the bottom edge need a subtle floor margin so the rebuilt shadow is visible.
      if (bbox && sourceAlphaCutout && bbox.y + bbox.height - 1 >= height - borderBand) {
        const framed = frameSubjectOnBackground({
          width,
          height,
          rgba,
          subjectAlpha,
          background,
          sourceHasStraightAlpha: true,
          targetSize: { width: targetWidth, height: targetHeight },
          targetFill: 0.88,
          shadow: 'rebuild',
          shadowStrength,
          allowNearBottomShadow: true,
          sweep: null,
        });
        return { width: framed.width, height: framed.height, rgba: framed.rgba };
      }
      const shadowed = replaceSubjectBackground({
        width,
        height,
        rgba,
        subjectAlpha,
        background,
        sourceHasStraightAlpha: sourceAlphaCutout,
        shadow: 'rebuild',
        shadowStrength,
        allowNearBottomShadow: true,
        sweep,
      });
      return { width: shadowed.width, height: shadowed.height, rgba: shadowed.rgba };
    }
    return null;
  } catch {
    return null;
  }
}

export async function prepareSubjectFrameOrShadowPreviewDocumentV1(input: Readonly<{
  compiledDocument: Document;
  sourceDocument: Document;
  renderer: Compositor;
  frameSubject: FrameSubjectOperationValueV1 | null;
  floorShadow: FloorShadowOperationValueV1 | null;
  backdropRgb: SplitCreativeAssignmentGraphV1['backdropRgb'];
  context: SubjectFrameRenderContextV1;
  signal: AbortSignal;
}>): Promise<Readonly<{ document: Document; previewLayerId: string }> | null> {
  const { compiledDocument, sourceDocument, renderer, frameSubject, floorShadow, backdropRgb, context, signal } = input;
  const baseLayer = sourceDocument.layers[0];
  if (!baseLayer || baseLayer.type !== 'raster') return null;
  const working = await context.getWorking(signal);
  if (!working || signal.aborted) return null;

  const plainBase: Document = {
    ...sourceDocument,
    selection: null,
    layers: [{ ...baseLayer, effects: [] }],
  };
  renderer.invalidate();
  const sample = renderer.captureCompositeSample(plainBase, SUBJECT_FRAME_PREVIEW_MAX_EDGE);
  if (signal.aborted || sample.width < 1 || sample.height < 1 || sample.data.length !== sample.width * sample.height * 4) {
    return null;
  }
  const sourceAlphaCutout = working.sourceAlphaCutout === true;
  const sweep = sourceAlphaCutout ? null : estimateStudioSweepField({ width: sample.width, height: sample.height, data: sample.data });
  const background = resolveBackdropRgbForSubjectFrame(
    sample.data,
    sample.width,
    sample.height,
    sourceAlphaCutout,
    backdropRgb,
    sweep,
  );
  if (!background) return null;

  const subjectAlpha = working.width === sample.width && working.height === sample.height
    ? working.alpha
    : upsampleAlpha8Bilinear(working.alpha, working.width, working.height, sample.width, sample.height);

  const squareSide = Math.max(sourceDocument.width, sourceDocument.height);
  const targetDocWidth = frameSubject?.square === 1 ? squareSide : sourceDocument.width;
  const targetDocHeight = frameSubject?.square === 1 ? squareSide : sourceDocument.height;
  const previewScale = Math.min(1, SUBJECT_FRAME_PREVIEW_MAX_EDGE / Math.max(targetDocWidth, targetDocHeight));
  const previewW = Math.max(1, Math.round(targetDocWidth * previewScale));
  const previewH = Math.max(1, Math.round(targetDocHeight * previewScale));

  const rendered = renderSubjectFrameOrShadowPixels({
    width: sample.width,
    height: sample.height,
    rgba: sample.data,
    subjectAlpha,
    background,
    sourceAlphaCutout,
    replaceBackdrop: backdropRgb !== null,
    frameSubject,
    floorShadow,
    targetWidth: previewW,
    targetHeight: previewH,
    sweep,
  });
  if (!rendered || signal.aborted) return null;

  const previewLayerId = createId('cp-subject-frame-preview');
  const framedLayer = {
    ...baseLayer,
    ...compiledDocument.layers[0],
    id: previewLayerId,
    size: { w: targetDocWidth, h: targetDocHeight },
    sourceSize: { w: rendered.width, h: rendered.height },
  };
  if (!renderer.installLayerPixelsChecked(framedLayer, rendered.width, rendered.height, rendered.rgba)) return null;
  const previewDocument: Document = {
    ...compiledDocument,
    width: targetDocWidth,
    height: targetDocHeight,
    activeLayerId: compiledDocument.activeLayerId === baseLayer.id ? previewLayerId : compiledDocument.activeLayerId,
    layers: compiledDocument.layers.map((layer, index) => (
      index === 0 && layer.id === baseLayer.id
        ? framedLayer
        : { ...layer, size: { w: targetDocWidth, h: targetDocHeight } }
    )),
  };
  return { document: previewDocument, previewLayerId };
}

export async function commitFullSizeSubjectFrameOrShadowKeepV1(input: Readonly<{
  beforeDocument: Document;
  afterModelDocument: Document;
  graph: CreativeAssignmentGraphV1;
  initialHistory: HistoryState;
  renderer: Compositor;
  bridge: LayerResourceBridge;
  frameSubject: FrameSubjectOperationValueV1 | null;
  floorShadow: FloorShadowOperationValueV1 | null;
  backdropRgb: SplitCreativeAssignmentGraphV1['backdropRgb'];
  context: SubjectFrameRenderContextV1;
  hasModelAdjustments: boolean;
  signal: AbortSignal;
}>): Promise<
  | Readonly<{ code: 'committed'; historyCommand: Command }>
  | Readonly<{ code: 'refused'; reason: 'cancelled' | 'stale-source' | 'publication-refused' }>
  | Readonly<{ code: 'uncertain' }>
> {
  const {
    beforeDocument, afterModelDocument, graph, initialHistory, renderer, bridge,
    frameSubject, floorShadow, backdropRgb, context, hasModelAdjustments, signal,
  } = input;
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  const initial = useEditorStore.getState();
  const baseLayer = beforeDocument.layers[0];
  if (
    initial.document !== beforeDocument
    || initial.history !== initialHistory
    || initial.resourceBridge !== bridge
    || renderer.isContextLost()
    || !baseLayer
    || baseLayer.type !== 'raster'
  ) {
    return { code: 'refused', reason: 'stale-source' };
  }

  const sourcePixels = renderer.readLayerPixelsSrgb(baseLayer);
  if (!sourcePixels) return { code: 'refused', reason: 'publication-refused' };

  const working = await context.getWorking(signal);
  if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
  if (!working) return { code: 'refused', reason: 'publication-refused' };
  const sourceAlphaCutout = working.sourceAlphaCutout === true;

  let fullAlpha: Uint8Array | null = null;
  if (sourceAlphaCutout) {
    fullAlpha = Uint8Array.from({ length: sourcePixels.width * sourcePixels.height }, (_, i) => sourcePixels.data[i * 4 + 3]!);
  } else {
    fullAlpha = await context.getFullAlpha(signal);
    if (signal.aborted) return { code: 'refused', reason: 'cancelled' };
    if (!fullAlpha || fullAlpha.length !== sourcePixels.width * sourcePixels.height) {
      fullAlpha = upsampleAlpha8Bilinear(working.alpha, working.width, working.height, sourcePixels.width, sourcePixels.height);
    }
  }

  let sweep: ReturnType<typeof estimateStudioSweepField> | null = null;
  if (!sourceAlphaCutout) {
    if (sourcePixels.width * sourcePixels.height > 1_000_000) {
      const plainBase: Document = {
        ...beforeDocument,
        selection: null,
        layers: [{ ...baseLayer, effects: [] }],
      };
      const workingSample = renderer.captureCompositeSample(plainBase, SUBJECT_FRAME_PREVIEW_MAX_EDGE);
      if (workingSample.width > 0 && workingSample.height > 0 && workingSample.data.length === workingSample.width * workingSample.height * 4) {
        sweep = estimateStudioSweepField({ width: workingSample.width, height: workingSample.height, data: workingSample.data });
      }
    } else {
      sweep = estimateStudioSweepField({ width: sourcePixels.width, height: sourcePixels.height, data: sourcePixels.data });
    }
  }

  const background = resolveBackdropRgbForSubjectFrame(
    sourcePixels.data,
    sourcePixels.width,
    sourcePixels.height,
    sourceAlphaCutout,
    backdropRgb,
    sweep,
  );
  if (!background) return { code: 'refused', reason: 'publication-refused' };

  const squareSide = Math.max(beforeDocument.width, beforeDocument.height);
  const targetWidth = frameSubject?.square === 1 ? squareSide : beforeDocument.width;
  const targetHeight = frameSubject?.square === 1 ? squareSide : beforeDocument.height;

  const rendered = renderSubjectFrameOrShadowPixels({
    width: sourcePixels.width,
    height: sourcePixels.height,
    rgba: sourcePixels.data,
    subjectAlpha: fullAlpha,
    background,
    sourceAlphaCutout,
    replaceBackdrop: backdropRgb !== null,
    frameSubject,
    floorShadow,
    targetWidth,
    targetHeight,
    sweep,
  });
  if (!rendered || signal.aborted) return { code: 'refused', reason: signal.aborted ? 'cancelled' : 'publication-refused' };

  const state = useEditorStore.getState();
  if (
    state.document !== beforeDocument
    || state.history !== initialHistory
    || state.resourceBridge !== bridge
    || renderer.isContextLost()
  ) {
    return { code: 'refused', reason: 'stale-source' };
  }

  const label = creativeAssignmentHistoryLabelV1(graph);

  // Dimension-changing Keep (e.g. 543x1000 -> 1000x1000 Extend to 1:1): install a fresh raster layer
  // and commit as one History command so Undo restores original dimensions and untouched source pixels.
  if (targetWidth !== beforeDocument.width || targetHeight !== beforeDocument.height) {
    const nextLayer = {
      ...createRasterLayer({
        name: baseLayer.name,
        width: targetWidth,
        height: targetHeight,
        sourceSize: { w: rendered.width, h: rendered.height },
      }),
      effects: hasModelAdjustments ? structuredClone(afterModelDocument.layers[0]?.effects ?? []) : [],
    };
    const extraLayers = hasModelAdjustments
      ? afterModelDocument.layers.slice(beforeDocument.layers.length).map(layer => ({
          ...structuredClone(layer),
          size: { w: targetWidth, h: targetHeight },
        }))
      : [];
    const afterDoc: Document = {
      ...beforeDocument,
      width: targetWidth,
      height: targetHeight,
      activeLayerId: nextLayer.id,
      layers: [nextLayer, ...extraLayers],
      revision: beforeDocument.revision,
    };
    const install = () => {
      if (!renderer.installLayerPixelsChecked(nextLayer, rendered.width, rendered.height, rendered.rgba)) {
        throw new Error('The framed photo could not be installed.');
      }
      renderer.invalidate();
    };
    const remove = () => {
      useEditorStore.getState().resourceBridge?.disposeLayer(nextLayer.id);
      renderer.invalidate();
    };
    try {
      install();
    } catch {
      remove();
      return { code: 'refused', reason: 'publication-refused' };
    }
    const witness = state.commitCompletedDocumentResourceCommand(
      label,
      beforeDocument,
      afterDoc,
      install,
      remove,
      [],
      rendered.rgba.byteLength,
    );
    if (!witness) {
      remove();
      return { code: 'refused', reason: 'publication-refused' };
    }
    const publishedState = useEditorStore.getState();
    const published = publishedState.document;
    const publishedCommand = commandPublishedForDocument(published);
    if (!published || !publishedCommand || commandPublishedForWitness(witness) !== publishedCommand
      || publishedState.history.undoStack.at(-1) !== publishedCommand) {
      return { code: 'uncertain' };
    }
    return { code: 'committed', historyCommand: publishedCommand };
  }

  // Same-size Keep: commit atomically through the verified whole-layer pixel transaction.
  const copyLayerChecked = bridge.copyLayerChecked;
  const restoreLayerChecked = bridge.restoreLayerChecked;
  if (!copyLayerChecked || !restoreLayerChecked) {
    return { code: 'refused', reason: 'stale-source' };
  }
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
      expected: { width: rendered.width, height: rendered.height, data: rendered.rgba },
      copyLayer: copyLayerChecked,
      upload: () => renderer.uploadPixelsToLayer(baseLayer.id, rendered.width, rendered.height, rendered.rgba),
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
              () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, baseLayer.id),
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
