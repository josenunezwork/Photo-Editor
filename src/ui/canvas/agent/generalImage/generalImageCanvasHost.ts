import { Compositor } from '@/engine/Compositor';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { readDenseDataArray } from '@/lib/automation/core/exactData';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCompositionPlan, GeneralImageCompositionRefusal, GeneralImageStagedComposition } from '@/lib/automation/generalImage/compositionTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImagePixels, GeneralImagePublication, GeneralImageSourceBinding } from '@/lib/automation/generalImage/types';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { addLayer, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import type { AdjustmentParamValue } from '@/model/AdjustmentNode';
import { renderTextToPixels } from '@/lib/text/text';
import { commandPublishedForDocument, commandPublishedForWitness, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import type { PreparedNativeStage } from './generalImageNativeStage';
import { stageGeneralImageNativeAdjustment, nativeAdjustmentRetainedLayerBytes, type GeneralImageNativeAdjustmentLayer, type NativeAdjustmentMaskResource } from './generalImageNativeAdjustmentStage';
import type { GeneralImageNativeAdjustmentStageInput, GeneralImageNativeAdjustmentStep } from '@/lib/automation/generalImage/nativeAdjustmentStepTypes';
import { generalImageBindingMatches, generalImageDimensionsAreAdmissible, generalImageOverlayPixelsAreSparse, generalImagePixelsAreAdmissible, generalImageSignalIsLive } from './generalImageCanvasSafety';

export interface GeneralImageCanvasEnvironment {
  readonly compositor: () => Compositor | null;
  readonly generation: () => number;
}

type SourceRecord = Readonly<{
  document: WeakRef<object>;
  replacementEpoch: number;
  history: WeakRef<object>;
  bridge: LayerResourceBridge;
  compositor: Compositor;
  generation: number;
  resources: WeakRef<NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>>>;
  sourceKey: string;
}>;

type CompositionLayer = GeneralImageNativeAdjustmentLayer;

type StagedComposition = Readonly<{
  binding: GeneralImageSourceBinding;
  capture: SourceRecord;
  compositor: Compositor;
  bridge: LayerResourceBridge;
  document: Document;
  plan: GeneralImageCompositionPlan | null;
  nativeStep?: GeneralImageNativeAdjustmentStep;
  prepared?: PreparedNativeStage;
  publicationForm?: 'overlay' | 'replacement';
  source: GeneralImageAsset;
  taskId: string;
  intentEpoch: number;
  sourceSha256: string;
  regionIds: readonly string[];
  regionMaskDigests: readonly string[];
  layers: readonly CompositionLayer[];
  witnesses: readonly NonNullable<ReturnType<Compositor['captureLayerResourceWitness']>>[];
  pixels: GeneralImagePixels;
  allocationBytes: number;
}>;

function preparedNativeHistoryCallbacks(prepared: PreparedNativeStage, bridge: LayerResourceBridge) {
  const currentBridge = () => {
    if (useEditorStore.getState().resourceBridge !== bridge) throw new Error('Native stage history resource host changed.');
  };
  return {
    redo: () => { currentBridge(); prepared.redoResources(); }, undo: () => { currentBridge(); prepared.undoResources(); },
    options: { disposeRetainedSnapshots: () => prepared.retire(), resourceReplayRecovery: {
      compensateRedo: () => { currentBridge(); prepared.recoverBefore(); prepared.verifyHistoryBefore(); },
      compensateUndo: () => { currentBridge(); prepared.recoverAfter(); prepared.verifyHistoryAfter(); },
      verifyPublishedRedo: () => { currentBridge(); prepared.verifyHistoryAfter(); },
      verifyPublishedUndo: () => { currentBridge(); prepared.verifyHistoryBefore(); },
    } },
  };
}

/** Staging is bounded independently of task assets: previews and temporary GPU resources are never project data. */
const MAX_STAGED_COMPOSITIONS = 2;
const MAX_STAGED_COMPOSITION_BYTES = 192 * 1024 * 1024;

function maskCoverage(resource: GeneralImageRegionResource, source: GeneralImageAsset, protectionMask: GeneralImageAsset | null, restrictToProtection = true): Float32Array | null {
  if (resource.sourceAssetId !== source.id || resource.width !== source.width || resource.height !== source.height) return null;
  const raw = decodeGeneralImageBytes(resource.alpha8Base64, source.width * source.height);
  if (!raw) return null;
  const support = protectionMask ? decodeGeneralImagePixels(protectionMask) : null;
  if (protectionMask && (!support || protectionMask.width !== source.width || protectionMask.height !== source.height)) return null;
  const coverage = new Float32Array(raw.length);
  // Native mask upload uses the opposite row origin from task alpha and source pixels.
  for (let y = 0; y < source.height; y += 1) {
    const inputRow = y * source.width;
    const outputRow = (source.height - 1 - y) * source.width;
    for (let x = 0; x < source.width; x += 1) {
      const index = inputRow + x;
      const permitted = restrictToProtection && support ? (support[index * 4 + 3] ?? 0) / 255 : 1;
      coverage[outputRow + x] = raw[index]! / 255 * permitted;
    }
  }
  return coverage;
}

/** Native compositions may move or reveal pixels, so their rendered preview is the final protection check. */
function previewRespectsProtection(source: GeneralImageAsset, preview: GeneralImagePixels, protectionMask: GeneralImageAsset | null): boolean {
  if (!protectionMask) return true;
  const before = decodeGeneralImagePixels(source);
  const after = decodeGeneralImagePixels(preview);
  const mask = decodeGeneralImagePixels(protectionMask);
  if (!before || !after || !mask || before.length !== after.length || before.length !== mask.length) return false;
  for (let index = 0; index < before.length; index += 4) {
    const changed = before[index] !== after[index] || before[index + 1] !== after[index + 1]
      || before[index + 2] !== after[index + 2] || before[index + 3] !== after[index + 3];
    if (changed && mask[index + 3] === 0) return false;
  }
  return true;
}

function compositionLayerBytes(layers: readonly CompositionLayer[]): number {
  return nativeAdjustmentRetainedLayerBytes(layers);
}

function predictedCompositionBytes(plan: GeneralImageCompositionPlan, source: GeneralImageAsset): number | null {
  const pixelCount = source.width * source.height;
  if (!Number.isSafeInteger(pixelCount) || pixelCount < 1) return null;
  // UTF-16 accounting is conservative for retained base64 source/preview strings.
  const sourceAndPreview = source.rgbaBase64.length * 4;
  const layerBytesPerPixel = plan.kind === 'text-behind-subject' ? 12 : plan.kind === 'masked-adjustment' ? 4 : 8;
  const total = sourceAndPreview + pixelCount * layerBytesPerPixel;
  return Number.isSafeInteger(total) ? total : null;
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

/** The staged recipe is detached from caller-owned proposal objects before resource allocation. */
function clonePlan(plan: GeneralImageCompositionPlan): GeneralImageCompositionPlan {
  if (plan.kind === 'masked-adjustment') {
    if (plan.adjustment === 'hue-saturation') {
      return Object.freeze({ ...plan, values: Object.freeze({
        hue: Object.freeze([...plan.values.hue]),
        saturation: Object.freeze([...plan.values.saturation]),
        lightness: Object.freeze([...plan.values.lightness]),
        overlap: plan.values.overlap,
      }) });
    }
    if (plan.adjustment === 'color-balance') {
      return Object.freeze({ kind: 'masked-adjustment', regionId: plan.regionId, adjustment: plan.adjustment, name: plan.name, values: Object.freeze({
        cyanRed: Object.freeze([plan.values.cyanRed[0], plan.values.cyanRed[1], plan.values.cyanRed[2]] as const),
        magentaGreen: Object.freeze([plan.values.magentaGreen[0], plan.values.magentaGreen[1], plan.values.magentaGreen[2]] as const),
        yellowBlue: Object.freeze([plan.values.yellowBlue[0], plan.values.yellowBlue[1], plan.values.yellowBlue[2]] as const),
        preserveLuminosity: plan.values.preserveLuminosity,
      }) });
    }
    if (plan.adjustment === 'brightness-contrast') {
      return Object.freeze({ kind: 'masked-adjustment', regionId: plan.regionId, adjustment: plan.adjustment, name: plan.name, values: Object.freeze({ brightness: plan.values.brightness, contrast: plan.values.contrast }) });
    }
    return Object.freeze({ kind: 'masked-adjustment', regionId: plan.regionId, adjustment: plan.adjustment, name: plan.name, values: Object.freeze({ stdDevX: plan.values.stdDevX, stdDevY: plan.values.stdDevY }) });
  }
  return Object.freeze({ ...plan });
}

function adjustmentValuesAreNative(plan: Extract<GeneralImageCompositionPlan, { kind: 'masked-adjustment' }>): boolean {
  if (plan.adjustment === 'color-balance') {
    return plan.values.preserveLuminosity === true && [plan.values.cyanRed, plan.values.magentaGreen, plan.values.yellowBlue].every(value => {
      const range = readDenseDataArray(value, 3);
      return range?.length === 3 && range.every(channel => typeof channel === 'number' && Number.isFinite(channel) && channel >= -1 && channel <= 1);
    });
  }
  if (plan.adjustment === 'brightness-contrast') return Number.isFinite(plan.values.brightness) && Number.isFinite(plan.values.contrast);
  if (plan.adjustment === 'gaussian-blur') return Number.isFinite(plan.values.stdDevX) && Number.isFinite(plan.values.stdDevY) && plan.values.stdDevX >= 0 && plan.values.stdDevY >= 0;
  const ranges = [plan.values.hue, plan.values.saturation, plan.values.lightness];
  return ranges.every(range => range.length === 7 && range.every(value => Number.isFinite(value) && value >= -1 && value <= 1))
    && Number.isFinite(plan.values.overlap) && plan.values.overlap >= 0 && plan.values.overlap <= 1;
}

function hasEffectiveSupport(coverage: Float32Array): boolean {
  return coverage.some(value => value > 0);
}

function textVisibility(
  glyphs: Uint8Array, source: Uint8Array, region: GeneralImageRegionResource, protectionMask: GeneralImageAsset | null,
): GeneralImageCompositionRefusal | null | undefined {
  const raw = decodeGeneralImageBytes(region.alpha8Base64, region.width * region.height);
  const allowed = protectionMask ? decodeGeneralImagePixels(protectionMask) : null;
  if (!raw || glyphs.length !== source.length || glyphs.length !== raw.length * 4
    || (protectionMask !== null && (!allowed || allowed.length !== source.length))) return undefined;
  let glyphAlphaSum = 0;
  let visibleAlphaSum = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const offset = index * 4 + 3;
    const glyphAlpha = glyphs[offset]! / 255;
    glyphAlphaSum += glyphAlpha;
    visibleAlphaSum += glyphAlpha * (1 - source[offset]! / 255 * raw[index]! / 255) * (allowed ? allowed[offset]! / 255 : 1);
  }
  if (visibleAlphaSum > 0) return null;
  return Object.freeze({ kind: 'refused', reason: 'text-not-visible', textVisibility: Object.freeze({
    glyphAlphaSum, visibleAlphaSum, visibleFraction: glyphAlphaSum === 0 ? 0 : visibleAlphaSum / glyphAlphaSum,
  }) });
}

/** A lazy canvas host that retains native resource and history authority. */
export function createGeneralImageCanvasPort(environment: GeneralImageCanvasEnvironment): GeneralImageCanvasPort {
  let nextSourceKey = 1;
  let nextStagedComposition = 1;
  let stagedCompositionBytes = 0;
  const captures = new WeakMap<object, SourceRecord>();
  const stagedCompositions = new Map<string, StagedComposition>();
  const pendingReleases = new Map<string, Set<string>>();
  const nativeOrphans = new Map<object, Readonly<{ cleanup: () => boolean; bytes: number }>>();
  const retryNativeOrphans = () => {
    for (const [key, orphan] of nativeOrphans) {
      if (orphan.cleanup()) { nativeOrphans.delete(key); stagedCompositionBytes = Math.max(0, stagedCompositionBytes - orphan.bytes); }
    }
  };
  const forgetStagedComposition = (stagedId: string): StagedComposition | null => {
    const staged = stagedCompositions.get(stagedId) ?? null;
    if (!staged) return null;
    stagedCompositions.delete(stagedId);
    pendingReleases.delete(stagedId);
    stagedCompositionBytes = Math.max(0, stagedCompositionBytes - staged.allocationBytes);
    return staged;
  };
  const resourceWitnesses = new WeakMap<object, Readonly<{
    compositor: Compositor;
    witness: NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>>;
  }>>();
  let currentSource: SourceRecord | null = null;
  const resourceWitnessFor = (document: Document, compositor: Compositor): NonNullable<ReturnType<Compositor['captureDocumentResourceWitness']>> | null => {
    const retained = resourceWitnesses.get(document);
    if (retained?.compositor === compositor && compositor.documentResourceWitnessMatches(retained.witness)) return retained.witness;
    const witness = compositor.captureDocumentResourceWitness(document);
    if (!witness) return null;
    resourceWitnesses.set(document, Object.freeze({ compositor, witness }));
    return witness;
  };
  const sourceResourcesMatch = (record: SourceRecord, document: object): boolean => {
    const resources = record.resources.deref();
    return record.document.deref() === document && resources !== undefined && record.compositor.documentResourceWitnessMatches(resources);
  };
  const sourceIsCurrent = (record: SourceRecord, state: ReturnType<typeof useEditorStore.getState>, compositor: Compositor, generation: number): boolean => {
    const document = state.document;
    const history = record.history.deref();
    return document !== null && history !== undefined && state.history === history
      && state.documentReplacementEpoch === record.replacementEpoch && state.resourceBridge === record.bridge
      && compositor === record.compositor && generation === record.generation && sourceResourcesMatch(record, document);
  };
  const sourceKeyFor = (state: ReturnType<typeof useEditorStore.getState>, compositor: Compositor, generation: number): string | null => {
    const document = state.document;
    if (!document || !state.resourceBridge) return null;
    if (currentSource && sourceIsCurrent(currentSource, state, compositor, generation)) return currentSource.sourceKey;
    const resources = resourceWitnessFor(document, compositor);
    if (!resources) return null;
    const issued = Object.freeze({
      document: new WeakRef(document),
      replacementEpoch: state.documentReplacementEpoch,
      history: new WeakRef(state.history),
      bridge: state.resourceBridge,
      compositor,
      generation,
      resources: new WeakRef(resources),
      sourceKey: `general-image-source-${nextSourceKey++}`,
    });
    currentSource = issued;
    return issued.sourceKey;
  };
  const layersForPlan = (
    plan: GeneralImageCompositionPlan,
    source: GeneralImageAsset,
    region: GeneralImageRegionResource,
    protectionMask: GeneralImageAsset | null,
  ): readonly CompositionLayer[] | null => {
    const coverage = maskCoverage(region, source, protectionMask);
    const sourcePixels = decodeGeneralImagePixels(source);
    if (!coverage || !sourcePixels) return null;
    if ((plan.kind === 'source-cutout' || plan.kind === 'masked-adjustment') && !hasEffectiveSupport(coverage)) return null;
    const cutout = (name: string, transform?: Readonly<{ x: number; y: number; scale: number; rotation: number }>): CompositionLayer => {
      const layer = createRasterLayer({
        name: sanitizeFileName(name.trim() || 'Object cutout'), width: source.width, height: source.height,
        hasMask: true, ...(transform ? {
          offset: { x: transform.x, y: transform.y },
          rotation: transform.rotation,
          sourceSize: { w: source.width, h: source.height },
        } : {}),
      });
      const transformed = transform
        ? { ...layer, size: { w: Math.max(1, Math.round(source.width * transform.scale)), h: Math.max(1, Math.round(source.height * transform.scale)) } }
        : layer;
      return Object.freeze({ layer: transformed, pixels: sourcePixels.slice(), mask: coverage });
    };
    if (plan.kind === 'source-cutout') return Object.freeze([cutout(plan.name)]);
    if (plan.kind === 'layer-transform') {
      // The document draft hides source roots before publishing this layer, so
      // this is isolated-object framing on transparency, never a claimed
      // in-scene relocation with a fabricated clean plate.
      const unconstrained = maskCoverage(region, source, protectionMask, false);
      if (!unconstrained) return null;
      const layer = cutout(plan.name, plan);
      return Object.freeze([Object.freeze({ ...layer, mask: unconstrained })]);
    }
    if (plan.kind === 'masked-adjustment') {
      const node = createAdjustmentNode(plan.adjustment);
      if (!adjustmentValuesAreNative(plan)) return null;
      const values: Record<string, AdjustmentParamValue> = plan.adjustment === 'color-balance'
        ? { cyanRed: [...plan.values.cyanRed], magentaGreen: [...plan.values.magentaGreen], yellowBlue: [...plan.values.yellowBlue], preserveLuminosity: true }
        : plan.adjustment === 'hue-saturation'
          ? { hue: [...plan.values.hue], saturation: [...plan.values.saturation], lightness: [...plan.values.lightness], overlap: plan.values.overlap }
          : plan.adjustment === 'brightness-contrast'
            ? { brightness: plan.values.brightness, contrast: plan.values.contrast }
            : { stdDevX: plan.values.stdDevX, stdDevY: plan.values.stdDevY };
      const layer = createAdjustmentLayer({
        name: sanitizeFileName(plan.name.trim() || 'Masked adjustment'), width: source.width, height: source.height,
        adjustmentSelection: 'ignore',
        effects: [{ ...node, params: { ...node.params, ...values } }],
      });
      return Object.freeze([Object.freeze({ layer: { ...layer, hasMask: true }, pixels: null, mask: coverage })]);
    }
    const foreground = maskCoverage(region, source, protectionMask, false);
    if (!foreground) return null;
    const baseText = createTextContent(source.width, source.height);
    const textLayer = createRasterLayer({ name: sanitizeFileName(plan.name.trim() || 'Text'), width: source.width, height: source.height });
    textLayer.text = {
      ...baseText,
      content: plan.text,
      color: plan.color,
      fontSize: Math.round(plan.fontSize),
      x: Math.max(0, Math.min(source.width - 1, Math.round(plan.x))),
      y: Math.max(0, Math.min(source.height - 1, Math.round(plan.y))),
    };
    return Object.freeze([
      Object.freeze({ layer: textLayer, pixels: renderTextToPixels(textLayer.text, source.width, source.height), mask: null }),
      Object.freeze({ ...cutout(`${plan.name} subject`), mask: foreground }),
    ]);
  };
  const installCompositionResources = (bridge: LayerResourceBridge, layers: readonly CompositionLayer[]): boolean => {
    const installed: string[] = [];
    const coverage = new Map<NativeAdjustmentMaskResource, Float32Array>();
    const uses = new Map<NativeAdjustmentMaskResource, number>();
    for (const item of layers) if (item.maskResource) uses.set(item.maskResource, (uses.get(item.maskResource) ?? 0) + 1);
    try {
      for (const item of layers) {
        if (item.pixels && bridge.installLayerPixelsChecked?.(item.layer, item.layer.sourceSize.w, item.layer.sourceSize.h, item.pixels) !== true) throw new Error('layer-install-failed');
        // Register before mask creation so a partial mask allocation is also released.
        installed.push(item.layer.id);
        if (item.layer.hasMask) {
          let mask = item.mask;
          if (!mask && item.maskResource) {
            mask = coverage.get(item.maskResource) ?? item.maskResource.readCoverage();
            if (mask) coverage.set(item.maskResource, mask);
          }
          if (!mask) throw new Error('layer-mask-missing');
          bridge.createMask(item.layer, 1);
          bridge.uploadMask(item.layer.id, item.layer.sourceSize.w, item.layer.sourceSize.h, mask);
          if (item.maskResource) {
            const remaining = (uses.get(item.maskResource) ?? 1) - 1;
            uses.set(item.maskResource, remaining);
            if (remaining === 0) { mask.fill(0); coverage.delete(item.maskResource); }
          }
        }
      }
      return true;
    } catch {
      for (const id of installed.reverse()) {
        try { bridge.disposeLayer(id); } catch { /* The original refusal remains authoritative. */ }
      }
      return false;
    } finally { for (const mask of coverage.values()) mask.fill(0); }
  };
  const compositionInstallerFor = (bridge: LayerResourceBridge) =>
    (layers: readonly CompositionLayer[]) => installCompositionResources(bridge, layers);
  const releaseCompositionResources = (bridge: LayerResourceBridge, layers: readonly CompositionLayer[]): void => {
    for (const item of [...layers].reverse()) {
      try { bridge.disposeLayer(item.layer.id); } catch { /* Release cannot repair a lost canvas host. */ }
    }
  };
  const releaseStagedInsideGate = (stagedId: string): boolean => {
    const staged = stagedCompositions.get(stagedId);
    if (!staged) return true;
    if (staged.prepared) {
      if (!staged.prepared.releasePreview()) return false;
      try { staged.prepared.retire(); } catch { return false; }
      forgetStagedComposition(stagedId); return true;
    }
    const pending = pendingReleases.get(stagedId) ?? new Set(staged.layers.map(item => item.layer.id));
    pendingReleases.set(stagedId, pending);
    for (const item of [...staged.layers].reverse()) {
      if (!pending.has(item.layer.id)) continue;
      try { staged.bridge.disposeLayer(item.layer.id); pending.delete(item.layer.id); } catch { /* Retain failed resources for a later release attempt. */ }
    }
    if (pending.size) return false;
    forgetStagedComposition(stagedId); return true;
  };
  const releaseStagedComposition = async (stagedId: string): Promise<void> => {
    await automationExecutionGate.runExclusive(async () => {
      retryNativeOrphans();
      if (!releaseStagedInsideGate(stagedId)) throw new Error('Native composition resources could not be released.');
    });
  };
  return Object.freeze({
    capture: async (signal: AbortSignal, options?: Readonly<{ selection: 'ignore' | 'editable' | 'protected' }>) => {
      if (!generalImageSignalIsLive(signal)) return null;
      const before = useEditorStore.getState();
      const source = before.document;
      const selectionMode = options?.selection ?? 'ignore';
      const selection = selectionMode === 'ignore' ? null : source?.selection ?? null;
      const compositor = environment.compositor();
      const generation = environment.generation();
      if (!source || !compositor || !before.resourceBridge || !generalImageDimensionsAreAdmissible(source.width, source.height)) return null;
      if (selection && (selection.width !== source.width || selection.height !== source.height || selection.data.length !== source.width * source.height)) return null;
      const sourceKey = sourceKeyFor(before, compositor, generation);
      if (!sourceKey) return null;
      let raw;
      try {
        raw = readPixelOnlyDocumentOutput('general-image-capture', source, (target) => compositor.readCompositePixelsSrgb(target));
        checkedRgba8BufferByteLength(raw.width, raw.height, 'General image source');
      } catch { return null; }
      const binding = Object.freeze({ documentId: source.id, revision: source.revision, generation });
      if (currentSource === null) return null;
      captures.set(binding, currentSource);
      const capture = currentSource;
      if (raw.width !== source.width || raw.height !== source.height || !generalImageSignalIsLive(signal)
        || environment.compositor() !== compositor
        || !capture || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
        || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
        || (selection !== null && useEditorStore.getState().document?.selection !== selection)) return null;
      const pixels = encodeGeneralImagePixels(raw.width, raw.height, raw.data);
      if (!pixels || !generalImageSignalIsLive(signal) || environment.compositor() !== compositor
        || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
        || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
        || (selection !== null && useEditorStore.getState().document?.selection !== selection)) return null;
      let selectionMask: ReturnType<typeof encodeGeneralImagePixels> = null;
      if (selection) {
        const mask = new Uint8Array(source.width * source.height * 4);
        for (let index = 0; index < selection.data.length; index += 1) {
          const coverage = Math.min(1, Math.max(0, selection.data[index] ?? 0));
          const alpha = Math.round((selectionMode === 'protected' ? 1 - coverage : coverage) * 255);
          const offset = index * 4;
          mask[offset] = 255; mask[offset + 1] = 255; mask[offset + 2] = 255; mask[offset + 3] = alpha;
        }
        selectionMask = encodeGeneralImagePixels(source.width, source.height, mask);
        if (!selectionMask) return null;
      }
      return Object.freeze({
        binding,
        sourceKey,
        asset: Object.freeze({ id: 'source', name: source.name || 'Current photo', role: 'source' as const, ...pixels }),
        ...(selectionMask ? { selectionMask: Object.freeze({ id: 'selection', name: selectionMode === 'protected' ? 'Protected selection complement' : 'Current selection', role: 'mask' as const, ...selectionMask }) } : {}),
      });
    },
    publish: async ({ binding, pixels, name, form, signal }: Parameters<GeneralImageCanvasPort['publish']>[0]): Promise<GeneralImagePublication> => {
      if (!generalImageSignalIsLive(signal) || !generalImagePixelsAreAdmissible(pixels)) {
        return Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'invalid' as const });
      }
      return automationExecutionGate.runExclusive(async () => {
        if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
        const initial = useEditorStore.getState();
        const target = initial.document;
        const initialBridge = initial.resourceBridge;
        const historyBefore = initial.history;
        const capture = captures.get(binding);
        const compositor = environment.compositor();
        if (!target || !initialBridge || !capture || !compositor || !sourceIsCurrent(capture, initial, compositor, environment.generation())
          || !generalImageBindingMatches(binding, target, environment.generation())) return Object.freeze({ status: 'stale' as const });
        if (pixels.width !== target.width || pixels.height !== target.height) return Object.freeze({ status: 'invalid' as const });
        const decoded = decodeGeneralImagePixels(pixels);
        if (!decoded) return Object.freeze({ status: 'invalid' as const });
        if (form === 'overlay' && !generalImageOverlayPixelsAreSparse(decoded)) return Object.freeze({ status: 'invalid' as const });
        const candidate = decoded.slice();
        if (!generalImageSignalIsLive(signal)) return Object.freeze({ status: 'cancelled' as const });
        if (!generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return Object.freeze({ status: 'stale' as const });
        const layer = createRasterLayer({ name: sanitizeFileName(name.trim() || 'General image candidate'), width: pixels.width, height: pixels.height });
        // A candidate is a complete composite; visible source roots would refill
        // transparent output pixels. History retains their original visibility.
        const hiddenSource = form === 'replacement' ? { ...target, layers: target.layers.map(sourceLayer => sourceLayer.parentId === null ? { ...sourceLayer, visible: false } : sourceLayer) } : target;
        const draft = { ...addLayer(hiddenSource, layer), revision: target.revision };
        const admission = admitPredictedDocumentByteGrowth({
          beforeDocument: target,
          predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft),
          historyBytes: historyBefore.estimatedMemoryBytes,
          additionalCommandHistoryBytes: candidate.byteLength,
        });
        if (!admission.admitted) return Object.freeze({ status: 'failed' as const });
        const installedBridgeRef: { current: LayerResourceBridge | null } = { current: null };
        const dispose = () => {
          try { installedBridgeRef.current?.disposeLayer(layer.id); } catch { /* A refused provisional resource must not publish. */ }
        };
        const installInitial = () => {
          const live = useEditorStore.getState();
          const bridge = live.resourceBridge;
          const installPixels = bridge?.installLayerPixelsChecked;
          if (!generalImageSignalIsLive(signal) || bridge !== initialBridge || !installPixels
            || !sourceIsCurrent(capture, live, compositor, environment.generation())
            || !generalImageBindingMatches(binding, live.document, environment.generation())
            || installPixels.call(bridge, layer, pixels.width, pixels.height, candidate) !== true) {
            throw new Error('General image candidate lost its checked publication boundary.');
          }
          installedBridgeRef.current = bridge;
        };
        const redo = () => {
          const bridge = useEditorStore.getState().resourceBridge;
          const installPixels = bridge?.installLayerPixelsChecked;
          if (!installPixels || installPixels.call(bridge, layer, pixels.width, pixels.height, candidate) !== true) {
            throw new Error('General image candidate could not restore its checked resource.');
          }
          installedBridgeRef.current = bridge;
        };
        installedBridgeRef.current = initialBridge;
        try { installInitial(); } catch {
          dispose();
          return Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'failed' as const });
        }
        const installedResources = compositor.captureLayerResourceWitness(layer.id, pixels.width, pixels.height);
        if (!installedResources) { dispose(); return Object.freeze({ status: 'failed' as const }); }
        const beforeCommit = useEditorStore.getState();
        if (!generalImageSignalIsLive(signal)) { dispose(); return Object.freeze({ status: 'cancelled' as const }); }
        if (beforeCommit.document !== target || beforeCommit.resourceBridge !== initialBridge
          || !sourceIsCurrent(capture, beforeCommit, compositor, environment.generation())
          || environment.compositor() !== compositor || environment.generation() !== capture.generation
          || !compositor.layerResourceWitnessMatches(installedResources)
          || !generalImageBindingMatches(binding, beforeCommit.document, environment.generation())) { dispose(); return Object.freeze({ status: 'stale' as const }); }
        const label = 'Keep general image candidate';
        let commitAttempted = false;
        try {
          commitAttempted = true;
          const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
            label, target, draft, redo, () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id), undefined, candidate.byteLength,
          );
          const published = useEditorStore.getState();
          const command = commandPublishedForWitness(witness);
          if (witness?.documentId === target.id && witness.revision === target.revision + 1
            && published.document?.id === target.id && published.document.revision === witness.revision
            && command !== null && command === commandPublishedForDocument(published.document)
            && published.history.undoStack.includes(command) && !historyBefore.undoStack.includes(command)
            && published.document.layers.some(publishedLayer => publishedLayer.id === layer.id)
            && published.resourceBridge === initialBridge && published.documentReplacementEpoch === initial.documentReplacementEpoch
            && environment.compositor() === compositor && environment.generation() === capture.generation
            && sourceResourcesMatch(capture, target) && compositor.layerResourceWitnessMatches(installedResources)) {
            const sourceKey = sourceKeyFor(published, compositor, environment.generation());
            if (!sourceKey) return Object.freeze({ status: 'uncertain' as const });
            return Object.freeze({ status: 'published' as const, historyEntryId: `general-image-${layer.id}`, layerId: layer.id, form, binding, sourceKey });
          }
          if (published.document?.layers.some((candidateLayer) => candidateLayer.id === layer.id)
            || (command !== null && published.history.undoStack.includes(command))) return Object.freeze({ status: 'uncertain' as const });
        } catch {
          const live = useEditorStore.getState();
          if (commitAttempted || live.document?.layers.some((candidateLayer) => candidateLayer.id === layer.id)) return Object.freeze({ status: 'uncertain' as const });
        }
        dispose();
        return Object.freeze({ status: 'failed' as const });
      }, { signal }).catch(() => Object.freeze({ status: signal.aborted ? 'cancelled' as const : 'unavailable' as const }));
    },
    stageComposition: async ({ binding, source, plan, regions, protectionMask, signal }: Parameters<NonNullable<GeneralImageCanvasPort['stageComposition']>>[0]): Promise<GeneralImageStagedComposition | GeneralImageCompositionRefusal | null> => {
      if (!generalImageSignalIsLive(signal)
        || (protectionMask !== null && (source.width !== protectionMask.width || source.height !== protectionMask.height))) return null;
      let stagedPlan: GeneralImageCompositionPlan;
      try {
        if (plan.kind === 'masked-adjustment' && plan.adjustment === 'color-balance' && !adjustmentValuesAreNative(plan)) return null;
        stagedPlan = clonePlan(plan);
      } catch { return null; }
      return automationExecutionGate.runExclusive(async () => {
        if (!generalImageSignalIsLive(signal)) return null;
        const current = useEditorStore.getState();
        const target = current.document;
        const bridge = current.resourceBridge;
        const capture = captures.get(binding);
        const compositor = environment.compositor();
        if (!target || !bridge || !capture || !compositor || source.role !== 'source'
          || !sourceIsCurrent(capture, current, compositor, environment.generation())
          || !generalImageBindingMatches(binding, target, environment.generation())) return null;
        const regionId = stagedPlan.regionId;
        const region = regions.find(candidate => candidate.id === regionId) ?? null;
        if (!region || regions.some(candidate => candidate.taskId !== region.taskId || candidate.intentEpoch !== region.intentEpoch)) return null;
        retryNativeOrphans();
        let allocationBytes = predictedCompositionBytes(stagedPlan, source);
        if (allocationBytes === null || stagedCompositions.size + nativeOrphans.size >= MAX_STAGED_COMPOSITIONS
          || allocationBytes > MAX_STAGED_COMPOSITION_BYTES - stagedCompositionBytes) return null;
        const stagedSource = Object.freeze({ ...source });
        const currentPixels = readPixelOnlyDocumentOutput('general-image-capture', target, (document) => compositor.readCompositePixelsSrgb(document));
        const suppliedPixels = decodeGeneralImagePixels(stagedSource);
        if (currentPixels.width !== stagedSource.width || currentPixels.height !== stagedSource.height || !suppliedPixels || !sameBytes(currentPixels.data, suppliedPixels)) return null;
        let sourceDigest: string;
        try { sourceDigest = await sha256Bytes(suppliedPixels); } catch { return null; }
        if (sourceDigest !== region.sourceSha256 || !generalImageSignalIsLive(signal)
          || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
          || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())) return null;
        const layers = layersForPlan(stagedPlan, stagedSource, region, protectionMask);
        if (!layers || !generalImageSignalIsLive(signal)) return null;
        if (stagedPlan.kind === 'text-behind-subject' && layers[0]?.pixels) {
          const refusal = textVisibility(layers[0].pixels, suppliedPixels, region, protectionMask);
          if (refusal === undefined) return null;
          if (refusal) return refusal;
        }
        const compositionBase = stagedPlan.kind === 'layer-transform'
          ? { ...target, layers: target.layers.map(layer => layer.parentId === null ? { ...layer, visible: false } : layer) }
          : target;
        let draft: Document = compositionBase;
        for (const item of layers) draft = addLayer(draft, item.layer);
        draft = { ...draft, revision: target.revision };
        allocationBytes += Math.max(0, estimateDocumentRetainedBytes(draft) - estimateDocumentRetainedBytes(target));
        if (allocationBytes > MAX_STAGED_COMPOSITION_BYTES - stagedCompositionBytes) return null;
        const historyBytes = compositionLayerBytes(layers);
        const admission = admitPredictedDocumentByteGrowth({
          beforeDocument: target,
          predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft),
          historyBytes: current.history.estimatedMemoryBytes,
          additionalCommandHistoryBytes: historyBytes,
        });
        if (!admission.admitted || !generalImageSignalIsLive(signal)) return null;
        if (!installCompositionResources(bridge, layers)) return null;
        let witnessed: readonly NonNullable<ReturnType<Compositor['captureLayerResourceWitness']>>[] | null = null;
        try {
          const witnesses = layers.map(item => compositor.captureLayerResourceWitness(item.layer.id, item.layer.sourceSize.w, item.layer.sourceSize.h));
          if (witnesses.some(witness => !witness) || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
            || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
            || !generalImageSignalIsLive(signal)) throw new Error('stage-stale');
          witnessed = witnesses as readonly NonNullable<ReturnType<Compositor['captureLayerResourceWitness']>>[];
          const raw = readPixelOnlyDocumentOutput('general-image-capture', draft, (document) => compositor.readCompositePixelsSrgb(document));
          const pixels = encodeGeneralImagePixels(raw.width, raw.height, raw.data);
          if (!pixels || raw.width !== source.width || raw.height !== source.height
            || !previewRespectsProtection(source, pixels, protectionMask)
            || !generalImageSignalIsLive(signal)
            || !sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
            || !generalImageBindingMatches(binding, useEditorStore.getState().document, environment.generation())
            || witnessed.some(witness => !compositor.layerResourceWitnessMatches(witness))) throw new Error('stage-preview-stale');
          const stagedId = `general-image-composition-${nextStagedComposition++}`;
          const staged = Object.freeze({
            binding,
            capture,
            compositor,
            bridge,
            document: draft,
            plan: stagedPlan,
            source: stagedSource,
            taskId: region.taskId,
            intentEpoch: region.intentEpoch,
            sourceSha256: region.sourceSha256,
            regionIds: Object.freeze([region.id]),
            regionMaskDigests: Object.freeze([region.maskSha256]),
            layers,
            witnesses: witnessed,
            pixels,
            allocationBytes,
          });
          stagedCompositions.set(stagedId, staged);
          stagedCompositionBytes += allocationBytes;
          return Object.freeze({ stagedId, pixels: Object.freeze({ ...pixels }), plan: stagedPlan });
        } catch {
          releaseCompositionResources(bridge, layers);
          return null;
        }
      }, { signal }).catch(() => null);
    },
    stageNativeAdjustmentStep: async (input: GeneralImageNativeAdjustmentStageInput) => {
      if (!generalImageSignalIsLive(input.signal) || !generalImagePixelsAreAdmissible(input.source)) return null;
      return automationExecutionGate.runExclusive(async () => {
        const state = useEditorStore.getState(), compositor = environment.compositor(), target = state.document, bridge = state.resourceBridge;
        const capture = captures.get(input.binding);
        const current = () => compositor !== null && target !== null && bridge !== null && capture !== undefined
          && sourceIsCurrent(capture, useEditorStore.getState(), compositor, environment.generation())
          && generalImageBindingMatches(input.binding, useEditorStore.getState().document, environment.generation());
        if (!compositor || !target || !bridge || !capture || !current()) return null;
        retryNativeOrphans();
        const orphanKey = Object.freeze({}); let reservedBytes = 0;
        const refund = (bytes: number) => { if (!nativeOrphans.has(orphanKey)) stagedCompositionBytes = Math.max(0, stagedCompositionBytes - bytes); };
        const releaseNative = (layers: readonly CompositionLayer[], prepared?: PreparedNativeStage) => {
          const remaining = new Set(layers.map(item => item.layer.id));
          const cleanup = () => {
            if (prepared) {
              if (!prepared.releasePreview()) return false;
              try { prepared.retire(); return true; } catch { return false; }
            }
            for (const id of [...remaining]) { try { bridge.disposeLayer(id); remaining.delete(id); } catch { /* Retain failed native allocations until cleanup succeeds. */ } }
            return remaining.size === 0;
          };
          if (!cleanup()) nativeOrphans.set(orphanKey, { cleanup, bytes: reservedBytes });
          else nativeOrphans.delete(orphanKey);
        };
        const native = await stageGeneralImageNativeAdjustment(input, { target, compositor, bridge, historyBytes: state.history.estimatedMemoryBytes,
          isCurrent: current,
          reserve: bytes => {
            if (stagedCompositions.size + nativeOrphans.size >= MAX_STAGED_COMPOSITIONS || bytes > MAX_STAGED_COMPOSITION_BYTES - stagedCompositionBytes) return false;
            reservedBytes = bytes; stagedCompositionBytes += bytes; return true;
          }, refund,
          install: compositionInstallerFor(bridge), release: releaseNative,
        });
        if (!native) return null;
        try {
          const witnesses = native.layers.map(item => compositor.captureLayerResourceWitness(item.layer.id, item.layer.sourceSize.w, item.layer.sourceSize.h));
          if (witnesses.some(witness => !witness) || !current() || !generalImageSignalIsLive(input.signal)
            || native.step.base === 'CURRENT' && !input.base?.isCurrent()) throw new Error('native-stage-stale');
          const stagedId = `general-image-native-step-${nextStagedComposition++}`;
          stagedCompositions.set(stagedId, Object.freeze({ ...native, binding: input.binding, capture, compositor, bridge, plan: null, nativeStep: native.step,
            witnesses: witnesses as readonly NonNullable<ReturnType<Compositor['captureLayerResourceWitness']>>[] }));
          return Object.freeze({ stagedId, pixels: native.pixels, step: native.step });
        } catch { releaseNative(native.layers, native.prepared); refund(native.allocationBytes); return null; }
      }, { signal: input.signal }).catch(() => null);
    },
    publishComposition: async ({ stagedId, signal }: Parameters<NonNullable<GeneralImageCanvasPort['publishComposition']>>[0]): Promise<GeneralImagePublication> => {
      if (!generalImageSignalIsLive(signal)) { await releaseStagedComposition(stagedId).catch(() => undefined); return Object.freeze({ status: 'cancelled' as const }); }
      return automationExecutionGate.runExclusive(async () => {
        const staged = stagedCompositions.get(stagedId);
        if (!staged) return Object.freeze({ status: 'stale' as const });
        if (pendingReleases.has(stagedId)) return Object.freeze({ status: 'stale' as const });
        if (!generalImageSignalIsLive(signal)) {
          releaseStagedInsideGate(stagedId);
          return Object.freeze({ status: 'cancelled' as const });
        }
        const current = useEditorStore.getState();
        const target = current.document;
        if (!target || current.resourceBridge !== staged.bridge || environment.compositor() !== staged.compositor
          || !sourceIsCurrent(staged.capture, current, staged.compositor, environment.generation())
          || !generalImageBindingMatches(staged.binding, target, environment.generation())
          || !staged.witnesses.every(witness => staged.compositor.layerResourceWitnessMatches(witness))) {
          releaseStagedInsideGate(stagedId);
          return Object.freeze({ status: 'stale' as const });
        }
        const historyBefore = current.history;
        const retainedLayers = staged.layers, retainedBridge = staged.bridge, prepared = staged.prepared;
        const preparedCallbacks = prepared ? preparedNativeHistoryCallbacks(prepared, retainedBridge) : null;
        const redo = preparedCallbacks?.redo ?? (() => {
          const bridge = useEditorStore.getState().resourceBridge;
          if (!bridge || !installCompositionResources(bridge, retainedLayers)) throw new Error('Native composition resources could not be restored.');
        });
        const undo = preparedCallbacks?.undo ?? (() => {
          releaseCompositionResources(useEditorStore.getState().resourceBridge ?? retainedBridge, retainedLayers);
        });
        let attempted = false;
        try {
          prepared?.publishResources();
          attempted = true;
          const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
            'Keep native composition', target, staged.document, redo, undo, undefined, prepared?.retainedBytes ?? compositionLayerBytes(staged.layers),
            preparedCallbacks?.options,
          );
          const published = useEditorStore.getState();
          const command = commandPublishedForWitness(witness);
          if (witness?.documentId === target.id && witness.revision === target.revision + 1
            && published.document?.id === target.id && published.document.revision === witness.revision
            && command !== null && command === commandPublishedForDocument(published.document)
            && published.history.undoStack.includes(command) && !historyBefore.undoStack.includes(command)
            && staged.layers.every(item => published.document?.layers.some(layer => layer.id === item.layer.id))
            && published.resourceBridge === staged.bridge && published.documentReplacementEpoch === current.documentReplacementEpoch
            && environment.compositor() === staged.compositor && environment.generation() === staged.capture.generation
            && sourceResourcesMatch(staged.capture, target) && staged.witnesses.every(item => staged.compositor.layerResourceWitnessMatches(item))) {
            const sourceKey = sourceKeyFor(published, staged.compositor, environment.generation());
            if (prepared && !prepared.transferToHistory()) nativeOrphans.set(prepared, { cleanup: () => prepared.releasePreview(), bytes: staged.allocationBytes });
            const heldCleanup = prepared && nativeOrphans.has(prepared);
            forgetStagedComposition(stagedId);
            if (heldCleanup) stagedCompositionBytes += staged.allocationBytes;
            if (!sourceKey) return Object.freeze({ status: 'uncertain' as const });
            return Object.freeze({ status: 'published' as const, historyEntryId: `general-image-composition-${stagedId}`, layerId: staged.layers[staged.layers.length - 1]!.layer.id, form: staged.publicationForm ?? (staged.plan?.kind === 'layer-transform' ? 'replacement' as const : 'overlay' as const), binding: staged.binding, sourceKey });
          }
          if (published.document?.layers.some(layer => staged.layers.some(item => item.layer.id === layer.id)) || (command !== null && published.history.undoStack.includes(command))) {
            if (prepared && !prepared.transferToHistory()) nativeOrphans.set(prepared, { cleanup: () => prepared.releasePreview(), bytes: staged.allocationBytes });
            const heldCleanup = prepared && nativeOrphans.has(prepared);
            forgetStagedComposition(stagedId);
            if (heldCleanup) stagedCompositionBytes += staged.allocationBytes;
            return Object.freeze({ status: 'uncertain' as const });
          }
        } catch {
          const live = useEditorStore.getState();
          if (attempted || prepared && !prepared.verifyBefore() || live.document?.layers.some(layer => staged.layers.some(item => item.layer.id === layer.id))) {
            if (prepared && !prepared.transferToHistory()) nativeOrphans.set(prepared, { cleanup: () => prepared.releasePreview(), bytes: staged.allocationBytes });
            const heldCleanup = prepared && nativeOrphans.has(prepared);
            forgetStagedComposition(stagedId);
            if (heldCleanup) stagedCompositionBytes += staged.allocationBytes;
            return Object.freeze({ status: 'uncertain' as const });
          }
        }
        releaseStagedInsideGate(stagedId);
        return Object.freeze({ status: 'failed' as const });
      }, { signal }).catch(() => {
        if (signal.aborted) {
          // Waiting cancellation never enters the gate. Queue resource release
          // after its inert slot so it cannot race the current owner.
          void releaseStagedComposition(stagedId).catch(() => undefined);
          return Object.freeze({ status: 'cancelled' as const });
        }
        return Object.freeze({ status: 'unavailable' as const });
      });
    },
    releaseComposition: async (stagedId: string): Promise<void> => {
      await releaseStagedComposition(stagedId);
    },
  });
}
