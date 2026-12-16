import type { DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { layerQuadFromCorners } from '@/lib/layer/layerQuad';
import { layerRotationCenter, rotatePointAround } from '@/lib/layer/layerTransform';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { CreativeAssignmentNativeEffectIdV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { Compositor } from '@/engine/Compositor';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { describeCreativeAssignmentProgramV1, readCreativeAssignmentProgramV1, updateCreativeAssignmentProgramV1, writeCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentProgram';
import {
  cropRectFromOperationV1,
  type CropOperationValueV1,
  type DenoiseOperationValueV1,
  type StraightenOperationValueV1,
} from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { findSolidSubjectBackdropV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { addSubjectContactShadow, frameSubjectOnBackground, replaceSubjectBackground, upsampleAlpha8Bilinear, wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createId, type Layer } from '@/model/Layer';
import { constrainRotatedCrop, cropOutputRect, documentForCropRotation } from '@/tools/cropGeometry';
import { mapLayerMaskOffset } from '@/lib/document/documentReorientation';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';

/** Draft preview edge for destructive denoise, matching desktop viewport width inside NLM's 1024 cap. */
export const CREATIVE_PARTNER_DENOISE_DRAFT_EDGE_V1 = 896;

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
 * raster layers and the masks of looks scale uniformly so the inscribed auto-cropped rectangle fills the frame.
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
    layers: rotated.layers.map(rotatedLayer => {
      if (rotatedLayer.type !== 'raster' && !rotatedLayer.hasMask) return rotatedLayer;
      const layer = mapLayerMaskOffset(rotatedLayer, offset => ({ x: offset.x * zoomFactor, y: offset.y * zoomFactor }));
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
  // The photo layer's own pixels, as Keep reads them. After a kept crop or rotation that layer is larger than the
  // canvas or turned, and it stays where it is in the draft.
  const { w: width, h: height } = baseLayer.sourceSize;
  const plainBase: Document = {
    ...sourceDocument,
    width,
    height,
    selection: null,
    layers: [{ ...baseLayer, effects: [], offset: { x: 0, y: 0 }, size: { w: width, h: height }, rotation: 0, quad: undefined }],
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
 * The framed photo's layers with the draft's look. A look kept earlier that the draft replaces is no longer in the
 * compiled document, so its layer goes too: left in place, both looks would apply.
 */
export function framedLayersWithLookV1(after: Document, compiled: Document,
  pick: (effects: readonly AdjustmentNode[]) => readonly AdjustmentNode[] = effects => effects): Layer[] {
  const size = { w: after.width, h: after.height };
  const framed = new Map(after.layers.map(layer => [layer.id, layer]));
  return compiled.layers.flatMap(layer => {
    const existing = framed.get(layer.id), effects = structuredClone([...pick(layer.effects)]);
    return existing ? [{ ...existing, effects }]
      : effects.length ? [{ ...structuredClone(layer), effects, size: { ...size }, sourceSize: { ...size } }] : [];
  });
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
  const layers = framedLayersWithLookV1(after, compiled, beforeOnly);
  // The frame's own look layer ignores a marquee drawn after Keep, as every other owned Ask layer does.
  if (trailing.length) layers.push(createAdjustmentLayer({
    id: adjustmentLayerId, name: after.name, width: after.width, height: after.height, effects: trailing, adjustmentSelection: 'ignore',
  }));
  return { ...after, layers };
}

/**
 * The cropped photo for a preview, with each look layer that has a mask moved and turned whole, as a turn's preview
 * shows it. A preview only lays the crop out; it cannot cut a mask on the frame's grid as Keep does, and an uncut
 * mask under a layer the size of the new frame would show out of place.
 */
export function previewMaskedLayersOnFrameV1(after: Document, before: Document,
  crop: Extract<DocumentGeometryOperation, { kind: 'crop' }>): Document {
  const angle = crop.angle ?? 0, scale = (crop.outputSquarePixels ?? crop.width) / crop.width;
  const center = { x: before.width / 2, y: before.height / 2 };
  // A see-through background is drawn in place whatever its layer's place is, so moving its layer would misplace it.
  const moved = new Map(before.layers.filter(layer => layer.type !== 'raster' && layer.hasMask
    && !layer.effects.some(effect => effect.type === 'color-fill' && effect.params.transparent === true)).map(layer => {
    const turned = rotatePointAround(layerRotationCenter(layer), center, angle);
    const size = { w: layer.size.w * scale, h: layer.size.h * scale };
    const placed = mapLayerMaskOffset(layer, offset => {
      const point = rotatePointAround(offset, { x: 0, y: 0 }, angle);
      return { x: point.x * scale, y: point.y * scale };
    });
    return [layer.id, { ...placed, size, rotation: layer.rotation + angle,
      offset: { x: (turned.x - crop.x) * scale - size.w / 2, y: (turned.y - crop.y) * scale - size.h / 2 } }] as const;
  }));
  return moved.size === 0 ? after : { ...after, layers: after.layers.map(layer => {
    const whole = moved.get(layer.id);
    return whole ? { ...whole, effects: layer.effects } : layer;
  }) };
}

export const SUBJECT_FRAME_PREVIEW_MAX_EDGE = 1000;

export function resolveBackdropRgbForSubjectFrame(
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

export function renderSubjectFrameOrShadowPixels(input: Readonly<{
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

