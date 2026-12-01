import type { Compositor } from '@/engine/Compositor';
import { tileRectsForDirtyRect } from '@/engine/gl/rawTextureTileSnapshot';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageNativeAdjustmentStep } from '@/lib/automation/generalImage/nativeAdjustmentStepProtocol';
import { consumeGeneralImageNativeAdjustmentBaseWitness, isGeneralImageNativeAdjustmentBaseWitness } from '@/lib/automation/generalImage/nativeAdjustmentStepClient';
import type { GeneralImageNativeAdjustmentStageInput, GeneralImageNativeCurrentAdjustment, GeneralImageNativeAdjustmentStep } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { parseGeneralImageRegionResource } from '@/lib/automation/generalImage/regionProtocol';
import type { GeneralImageAsset, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { addLayer, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import type { AdjustmentParamValue } from '@/model/AdjustmentNode';
import type { LayerResourceBridge } from '@/state/editorStore';
import { createNativeStagePlan, countNativeStageRetainedBytes } from './generalImageNativeStagePlan';
import { createPreparedNativeStage, type PreparedNativeStage } from './generalImageNativeStage';
import type { NativeStageMaskResource, NativeStageAddedLayer } from './generalImageNativeStageTypes';

export type NativeAdjustmentMaskResource = NativeStageMaskResource;
export type GeneralImageNativeAdjustmentLayer = Omit<NativeStageAddedLayer, 'kind'>;

/**
 * The bytes a resident mask must hold for `coverage` (bottom-up rows, as uploaded), flipped to
 * the top-down rows the GPU verifier reads. NaN has no exact byte, so it fails as the tile check does.
 */
function expectedMaskAlpha8(coverage: Float32Array, width: number, height: number): Uint8Array | null {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const from = (height - 1 - y) * width, to = y * width;
    for (let x = 0; x < width; x++) {
      const value = coverage[from + x]!;
      if (value !== value) return null;
      out[to + x] = Math.round(Math.min(1, Math.max(0, value)) * 255);
    }
  }
  return out;
}

/** Mask readback is transient; history retains resource witnesses and the immutable mask recipe, never another mask snapshot. */
export function captureNativeStageAddedState(compositor: Compositor, bridge: LayerResourceBridge, layers: readonly NativeStageAddedLayer[]): (() => boolean) | null {
  try {
    for (const item of layers) if (item.layer.hasMask) {
      if (!bridge.layerMaskMatchesAlpha8 && !bridge.captureDrawableTiles) return null;
      const { w, h } = item.layer.sourceSize;
      const coverage = item.maskResource?.readCoverage() ?? item.mask;
      if (!coverage || coverage.length !== w * h) return null;
      try {
        if (bridge.layerMaskMatchesAlpha8) {
          const expected = expectedMaskAlpha8(coverage, w, h);
          if (!expected || !bridge.layerMaskMatchesAlpha8(item.layer.id, w, h, expected)) return null;
          continue;
        }
        if (!bridge.captureDrawableTiles) return null;
        const rects = tileRectsForDirtyRect({ x: 0, y: 0, w, h }, w, h);
        const tiles = bridge.captureDrawableTiles(item.layer.id, 'mask', item.layer.id, rects);
        if (tiles.length !== rects.length) return null;
        for (let index = 0; index < tiles.length; index++) {
          const tile = tiles[index]!, rect = rects[index]!;
          if (tile.storage !== 'rgba8' || tile.role !== 'resource-mask' || !(tile.data instanceof Uint8Array)
            || tile.x !== rect.x || tile.y !== rect.y || tile.width !== rect.width || tile.height !== rect.height
            || tile.glY !== h - rect.y - rect.height || tile.data.length !== rect.width * rect.height * 4) return null;
          for (let y = 0; y < tile.height; y++) for (let x = 0; x < tile.width; x++) {
            const expected = Math.round(Math.min(1, Math.max(0, coverage[(tile.glY + y) * w + tile.x + x]!)) * 255);
            const offset = (y * tile.width + x) * 4;
            if (tile.data[offset] !== expected || tile.data[offset + 1] !== expected || tile.data[offset + 2] !== expected || tile.data[offset + 3] !== 255) return null;
          }
        }
      } finally { if (item.maskResource) coverage.fill(0); }
    }
    const witnesses = layers.map(item => compositor.captureLayerResourceWitness(item.layer.id, item.layer.sourceSize.w, item.layer.sourceSize.h));
    if (witnesses.some(witness => !witness)) return null;
    return () => witnesses.every(witness => witness !== null && compositor.layerResourceWitnessMatches(witness));
  } catch { return null; }
}
export interface NativeAdjustmentStageContext {
  readonly target: Document;
  readonly compositor: Compositor;
  readonly bridge: LayerResourceBridge;
  readonly historyBytes: number;
  readonly isCurrent: () => boolean;
  readonly reserve: (bytes: number) => boolean;
  readonly refund: (bytes: number) => void;
  readonly install: (layers: readonly GeneralImageNativeAdjustmentLayer[]) => boolean;
  readonly release: (layers: readonly GeneralImageNativeAdjustmentLayer[], prepared?: PreparedNativeStage) => void;
}
export interface NativeAdjustmentStage {
  readonly prepared: PreparedNativeStage;
  readonly document: Document;
  readonly step: GeneralImageNativeAdjustmentStep;
  readonly layers: readonly GeneralImageNativeAdjustmentLayer[];
  readonly pixels: GeneralImagePixels;
  readonly allocationBytes: number;
  readonly source: GeneralImageAsset;
  readonly sourceSha256: string;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly regionIds: readonly string[];
  readonly regionMaskDigests: readonly string[];
  readonly publicationForm: 'overlay' | 'replacement';
}

export function nativeAdjustmentRetainedLayerBytes(layers: readonly GeneralImageNativeAdjustmentLayer[]): number {
  return countNativeStageRetainedBytes(layers.map(layer => ({ ...layer, kind: 'added' as const })));
}

export function prepareGeneralImageNativeAdjustmentResources(
  target: Document,
  draft: Document,
  layers: readonly GeneralImageNativeAdjustmentLayer[],
  hideOriginalRoots: boolean,
  allocationBytes: number,
  context: Pick<NativeAdjustmentStageContext, 'bridge' | 'compositor' | 'install' | 'isCurrent'>,
): PreparedNativeStage | null {
  const plan = createNativeStagePlan(target, draft, layers.map(layer => ({ ...layer, kind: 'added' as const })), hideOriginalRoots);
  if (!plan) return null;
  return createPreparedNativeStage(plan, context.bridge, {
    isCurrent: context.isCurrent,
    isPreviewIdAvailable: context.compositor.layerResourceAbsent.bind(context.compositor),
    captureAddedState: captureNativeStageAddedState.bind(null, context.compositor, context.bridge),
    reserve: bytes => bytes <= allocationBytes,
    refund: () => undefined,
    installAdded: context.install,
  });
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}
function coverageFor(width: number, height: number, alpha: Uint8Array | null, permission: Uint8Array | null, effective: boolean): Float32Array | null {
  if (alpha && alpha.length !== width * height || permission && permission.length !== width * height * 4) return null;
  const coverage = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const input = y * width + x, output = (height - y - 1) * width + x;
    const allowed = permission ? permission[input * 4 + 3]! / 255 : 1;
    const mask = alpha ? alpha[input]! / 255 : allowed;
    if (effective && mask > allowed) { coverage.fill(0); return null; }
    coverage[output] = effective || alpha === null ? mask : mask * allowed;
  }
  return coverage;
}
function maskResource(source: GeneralImageAsset, encodedAlpha: string | null, mask: GeneralImageAsset | null, permission: GeneralImageAsset | null, owner: object, effective: boolean): NativeAdjustmentMaskResource {
  const width = source.width, height = source.height;
  const retained = [{ key: owner, bytes: mask ? mask.rgbaBase64.length * 2 : encodedAlpha?.length ? encodedAlpha.length * 2 : 0 }];
  if (permission && permission !== mask) retained.push({ key: permission, bytes: permission.rgbaBase64.length * 2 });
  // Primitive strings snapshot the checked immutable bytes without copying a mask into every history command.
  const maskPixels = mask?.rgbaBase64 ?? null, permissionPixels = permission?.rgbaBase64 ?? null;
  return Object.freeze({ retained: Object.freeze(retained), readCoverage: () => {
    const allowed = permissionPixels ? decodeGeneralImagePixels({ width, height, rgbaBase64: permissionPixels }) : null;
    let decodedMask: Uint8Array | null = null, alpha: Uint8Array | null = null;
    try {
      if (permissionPixels && !allowed) return null;
      if (maskPixels) {
        decodedMask = decodeGeneralImagePixels({ width, height, rgbaBase64: maskPixels });
        if (!decodedMask) return null;
        alpha = new Uint8Array(width * height);
        for (let index = 0; index < alpha.length; index++) alpha[index] = decodedMask[index * 4 + 3]!;
      } else {
        alpha = encodedAlpha ? decodeGeneralImageBytes(encodedAlpha, width * height) : null;
        if (encodedAlpha && !alpha) return null;
      }
      return coverageFor(width, height, alpha, allowed, effective);
    } finally { allowed?.fill(0); decodedMask?.fill(0); alpha?.fill(0); }
  } });
}
function adjustmentLayer(operation: GeneralImageNativeCurrentAdjustment, width: number, height: number, resource: NativeAdjustmentMaskResource): GeneralImageNativeAdjustmentLayer {
  const node = createAdjustmentNode(operation.adjustment);
  const values: Record<string, AdjustmentParamValue> = operation.adjustment === 'color-balance'
    ? { cyanRed: [...operation.values.cyanRed], magentaGreen: [...operation.values.magentaGreen], yellowBlue: [...operation.values.yellowBlue], preserveLuminosity: true }
    : operation.adjustment === 'hue-saturation'
      ? { hue: [...operation.values.hue], saturation: [...operation.values.saturation], lightness: [...operation.values.lightness], overlap: operation.values.overlap }
      : operation.adjustment === 'brightness-contrast'
        ? { brightness: operation.values.brightness, contrast: operation.values.contrast }
        : { stdDevX: operation.values.stdDevX, stdDevY: operation.values.stdDevY };
  const layer = createAdjustmentLayer({ name: sanitizeFileName(operation.name), width, height, adjustmentSelection: 'ignore', effects: [{ ...node, params: { ...node.params, ...values } }] });
  return Object.freeze({ layer: { ...layer, hasMask: true }, pixels: null, mask: null, maskResource: resource });
}
function preservation(original: Uint8Array, base: Uint8Array, output: Uint8Array, permission: Uint8Array | null, width: number, height: number, resources: readonly NativeAdjustmentMaskResource[]): boolean {
  if (original.length !== output.length || base.length !== output.length || permission && permission.length !== output.length) return false;
  const union = new Uint8Array(width * height);
  for (const resource of resources) {
    const coverage = resource.readCoverage();
    if (!coverage) return false;
    let nonempty = false;
    for (let index = 0; index < coverage.length; index++) if (coverage[index]! > 0) { union[index] = 1; nonempty = true; }
    coverage.fill(0);
    if (!nonempty) return false;
  }
  for (let index = 0; index < width * height; index++) {
    const offset = index * 4, row = Math.floor(index / width), maskIndex = (height - row - 1) * width + index % width;
    if (base[offset + 3] !== original[offset + 3] || output[offset + 3] !== original[offset + 3]) return false;
    for (let channel = 0; channel < 4; channel++) {
      if (permission && permission[offset + 3] === 0 && (base[offset + channel] !== original[offset + channel] || output[offset + channel] !== original[offset + channel])) return false;
      if (union[maskIndex] === 0 && output[offset + channel] !== base[offset + channel]) return false;
    }
  }
  return true;
}

/** The host reserves a shared staging slot before decoded pixels, coverage, GPU masks or history resources are allocated. */
export async function stageGeneralImageNativeAdjustment(input: GeneralImageNativeAdjustmentStageInput, context: NativeAdjustmentStageContext): Promise<NativeAdjustmentStage | null> {
  const step = parseGeneralImageNativeAdjustmentStep(input.step);
  const source = Object.freeze({ ...input.source }), permission = input.protectionMask ? Object.freeze(input.protectionMask) : null;
  const width = source.width, height = source.height, pixels = width * height;
  const base = input.base;
  const live = () => !input.signal.aborted && context.isCurrent() && (step?.base !== 'CURRENT' || base?.isCurrent() === true);
  if (!step || !live() || source.role !== 'source' || context.target.width !== width || context.target.height !== height
    || permission && (permission.width !== width || permission.height !== height)
    || step.base === 'ORIGINAL' && base !== null || step.base === 'CURRENT' && (!base || input.regions.length || !isGeneralImageNativeAdjustmentBaseWitness(base))) return null;
  const regionById = new Map(input.regions.map(region => [region.id, region]));
  const regions = step.base === 'ORIGINAL' ? step.operations.map(operation => parseGeneralImageRegionResource(regionById.get(operation.regionId))) : [];
  if (regions.some(region => !region || region.sourceAssetId !== source.id || region.width !== width || region.height !== height)
    || regions.some(region => region?.taskId !== regions[0]?.taskId || region?.intentEpoch !== regions[0]?.intentEpoch)) return null;
  const resources = step.base === 'CURRENT'
    ? [maskResource(source, null, base!.footprint ?? permission, base!.footprint ? permission : null, base!.footprint ?? permission ?? Object.freeze({}), true)]
    : regions.map(region => maskResource(source, region!.alpha8Base64, null, permission, region!, false));
  let draft = step.base === 'CURRENT' ? { ...context.target, layers: context.target.layers.map(layer => layer.parentId === null ? { ...layer, visible: false } : layer) } : context.target;
  const layers: GeneralImageNativeAdjustmentLayer[] = [];
  if (step.base === 'CURRENT') {
    const layer = createRasterLayer({ name: 'Accepted current base', width, height });
    layers.push({ layer, pixels: null, mask: null }); draft = addLayer(draft, layer);
  }
  step.operations.forEach((operation, index) => { const layer = adjustmentLayer(operation, width, height, resources[step.base === 'CURRENT' ? 0 : index]!); layers.push(layer); draft = addLayer(draft, layer.layer); });
  draft = { ...draft, revision: context.target.revision };
  const gpuBytes = Math.max(0, estimateDocumentRetainedBytes(draft) - estimateDocumentRetainedBytes(context.target));
  const retainedBytes = nativeAdjustmentRetainedLayerBytes(layers) + (step.base === 'CURRENT' ? pixels * 4 : 0);
  const baseEncoding = step.base === 'CURRENT' ? base!.pixels.rgbaBase64.length * 2 : 0;
  const previewEncoding = Math.ceil(pixels * 4 / 3) * 4 * 2;
  // Covers decoded original/base readback, preview, permission, one mask expansion and the union/readback workspace.
  const temporaryBytes = pixels * (permission ? 40 : 32);
  const allocationBytes = source.rgbaBase64.length * 2 + baseEncoding + previewEncoding + retainedBytes + gpuBytes + temporaryBytes;
  if (!Number.isSafeInteger(allocationBytes) || allocationBytes <= 0 || !context.reserve(allocationBytes)) return null;
  let installationAttempted = false, retained = false;
  let prepared: PreparedNativeStage | undefined;
  try {
    const originalPixels = decodeGeneralImagePixels(source), allowed = permission ? decodeGeneralImagePixels(permission) : null;
    if (!originalPixels || permission && !allowed || !live()) return null;
    const current = readPixelOnlyDocumentOutput('general-image-capture', context.target, document => context.compositor.readCompositePixelsSrgb(document));
    if (current.width !== width || current.height !== height || !equalBytes(current.data, originalPixels)) return null;
    const sourceSha256 = await sha256Bytes(originalPixels);
    if (!live()) return null;
    for (const region of regions) {
      const raw = decodeGeneralImageBytes(region!.alpha8Base64, pixels);
      if (!raw || region!.sourceSha256 !== sourceSha256 || await sha256Bytes(raw) !== region!.maskSha256 || !live()) return null;
    }
    const basePixels = step.base === 'CURRENT' ? decodeGeneralImagePixels(base!.pixels) : originalPixels;
    if (!basePixels || basePixels.length !== originalPixels.length || !live()) return null;
    if (step.base === 'CURRENT') {
      const footprint = base!.footprint ? Object.freeze(base!.footprint) : null;
      const footprintPixels = footprint ? decodeGeneralImagePixels(footprint) : null;
      if (footprint && (footprint.role !== 'mask' || footprint.width !== width || footprint.height !== height || !footprintPixels)) return null;
      if (base!.attestation.footprint.kind === 'registered-effective-mask'
        ? !footprintPixels || await sha256Bytes(footprintPixels) !== base!.attestation.footprint.maskSha256
        : footprint !== permission) return null;
      if ((allowed ? await sha256Bytes(allowed) : null) !== base!.attestation.protectionMaskSha256 || !live()) return null;
      if (base!.pixels.width !== width || base!.pixels.height !== height || base!.attestation.sourceSha256 !== sourceSha256
        || await sha256Bytes(basePixels) !== base!.attestation.candidatePixelDigest || !live()) return null;
      if (!preservation(originalPixels, originalPixels, basePixels, allowed, width, height, resources)) return null;
      layers[0] = Object.freeze({ ...layers[0]!, pixels: basePixels });
    } else if (!preservation(originalPixels, originalPixels, originalPixels, allowed, width, height, resources)) return null;
    const admission = admitPredictedDocumentByteGrowth({ beforeDocument: context.target, predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft), historyBytes: context.historyBytes, additionalCommandHistoryBytes: nativeAdjustmentRetainedLayerBytes(layers) });
    if (!admission.admitted || !live()) return null;
    if (step.base === 'CURRENT' && (!base || !consumeGeneralImageNativeAdjustmentBaseWitness(base))) return null;
    prepared = prepareGeneralImageNativeAdjustmentResources(context.target, draft, layers, step.base === 'CURRENT', allocationBytes, context) ?? undefined;
    if (!prepared) return null;
    installationAttempted = true;
    if (!prepared.prepare() || !live()) return null;
    const raw = readPixelOnlyDocumentOutput('general-image-capture', prepared.renderDocument, document => context.compositor.readCompositePixelsSrgb(document));
    if (raw.width !== width || raw.height !== height || !preservation(originalPixels, basePixels, raw.data, allowed, width, height, resources) || !live()) return null;
    const encoded = encodeGeneralImagePixels(width, height, raw.data);
    if (!encoded || !live()) return null;
    retained = true;
    return Object.freeze({ prepared, document: draft, step, layers: Object.freeze(layers), pixels: Object.freeze(encoded), allocationBytes, source, sourceSha256,
      taskId: step.base === 'CURRENT' ? base!.attestation.taskId : regions[0]!.taskId, intentEpoch: step.base === 'CURRENT' ? base!.attestation.intentEpoch : regions[0]!.intentEpoch,
      regionIds: Object.freeze(regions.map(region => region!.id)), regionMaskDigests: Object.freeze(regions.map(region => region!.maskSha256)), publicationForm: step.base === 'CURRENT' ? 'replacement' : 'overlay' });
  } finally { if (!retained) { if (installationAttempted) context.release(layers, prepared); context.refund(allocationBytes); } }
}
