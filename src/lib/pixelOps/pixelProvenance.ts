import type { Document } from '@/model/Document';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { layerSourceSize, type Layer, type LayerStyle } from '@/model/Layer';
import { documentToSourcePoint } from '@/lib/layer/layerTransform';
import type { RgbaColor } from '@/lib/color/color';
import { recordDiagnostic } from '@/lib/platform/errorLog';
import { hasOp, opDisplayLabel } from '@/engine/ops/registry';
import { opSpatialPadPx } from '@/engine/ops/opSpatialClass';

/**
 * A deliberate upper bound for an explicit, full-pipeline inspection.  Sixty-
 * four checkpoints covers a ten-layer document with several adjustments while
 * preventing a pathological thousand-node document from issuing unbounded GPU
 * renders and readbacks on the UI thread.
 */
export const PIXEL_PROVENANCE_STAGE_CAP = 64;

export type PixelProvenanceStageKind = 'source' | 'adjustment' | 'style' | 'mask' | 'opacity' | 'blend';
export type PixelProvenanceEvaluation = 'isolated-point' | 'full-resolution';

/**
 * ΔE76 below one is approximately below a normally-viewed just-noticeable
 * difference. It gives the readability layer a perceptual, colour-managed
 * threshold instead of treating numerically different RGB bytes as visible.
 */
export const PIXEL_PROVENANCE_COLLAPSE_DELTA_E = 1;

export interface PixelProvenanceColor {
  readonly srgb8: readonly [number, number, number, number];
  readonly srgb16: readonly [number, number, number, number] | null;
}

export interface PixelProvenanceStage {
  readonly id: string;
  readonly kind: PixelProvenanceStageKind;
  readonly label: string;
  readonly layerId: string;
  readonly layerName: string;
  readonly value: PixelProvenanceColor;
  readonly parameters: readonly string[];
  /** CIE76 distance from the preceding canonical pipeline checkpoint. */
  readonly deltaE: number;
  /** Spatial/unbounded nodes are sampled from the native full-resolution render. */
  readonly evaluation: PixelProvenanceEvaluation;
  readonly spatial: boolean;
  readonly enabled: boolean;
}

export interface PixelProvenanceCollapsedStages {
  readonly kind: 'collapsed';
  readonly id: string;
  readonly stages: readonly PixelProvenanceStage[];
}

export type PixelProvenanceDisplayStage = PixelProvenanceStage | PixelProvenanceCollapsedStages;

export interface PixelProvenanceLayer {
  readonly id: string;
  readonly name: string;
  readonly type: Layer['type'];
  readonly maskValue: number | null;
  readonly opacity: number;
  readonly blendMode: string;
  readonly stages: readonly PixelProvenanceStage[];
}

export interface PixelProvenanceLargestContributor {
  readonly stageId: string;
  readonly label: string;
  readonly layerName: string;
  readonly deltaE: number;
}

/**
 * CR6b — the process-local sidecar that lets ONE witnessed automation step be
 * named inside an ordinary human provenance reading.
 *
 * Provenance stage ids are serial-position strings and are not stable across
 * revisions, so a sidecar can never be matched by id. It is matched by exact
 * identity — the layer and effect-node the step created, on the revision the
 * step produced — and if any part of that identity has moved (an undo, a
 * reorder, another edit) the marker is simply omitted and the reading is the
 * ordinary one. The sidecar carries no authority whatsoever: it contributes a
 * LABEL beside a stage the compositor rendered anyway, and it cannot change a
 * value, a delta, a stage order, or whether an inspection runs at all.
 */
export interface PixelProvenanceAgentStepBindingV1 {
  readonly actionId: string;
  readonly stepOrdinal: number;
  readonly toolOrFixId: string;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly checkpointDigest: string;
  readonly publicationGeneration: number;
  /** The exact display label, supplied by the caller that owns the copy. */
  readonly markerLabel: string;
  readonly target:
    | Readonly<{ kind: 'effect'; layerId: string; nodeId: string }>
    | Readonly<{ kind: 'layer-stage'; layerId: string; stage: 'mask' | 'opacity' | 'blend' }>;
}

/** Where a matched sidecar's display-only marker belongs. */
export interface PixelProvenanceAgentStepMarkerV1 {
  /** The real stage the marker is rendered immediately BEFORE. */
  readonly stageId: string;
  readonly label: string;
  readonly actionId: string;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly publicationGeneration: number;
}

export interface PixelProvenanceInspection {
  readonly status: 'ok';
  readonly coordinate: Readonly<{ x: number; y: number }>;
  readonly final: PixelProvenanceColor;
  readonly layers: readonly PixelProvenanceLayer[];
  readonly largestContributor: PixelProvenanceLargestContributor | null;
  readonly stageCap: Readonly<{ limit: number; evaluated: number; omitted: number; hit: boolean }>;
  /** Null unless a sidecar was supplied AND its exact identity still holds. */
  readonly agentStep: PixelProvenanceAgentStepMarkerV1 | null;
}

export interface PixelProvenanceUnavailable {
  readonly status: 'outside-document' | 'renderer-unavailable' | 'nothing-composited' | 'error';
  readonly message: string;
}

export type PixelProvenanceResult = PixelProvenanceInspection | PixelProvenanceUnavailable;

export interface PixelProvenanceCompositor {
  isRendererAvailable(): boolean;
  /**
   * One mask texel as coverage (0..1); `null` when the layer has no mask
   * resource. Deliberately the one-texel sampler and not the whole-mask
   * readback: this inspection reads exactly one byte per masked layer.
   */
  sampleMaskPixelSrgb(layer: Layer, x: number, y: number): number | null;
  sampleCompositePixel(document: Document, x: number, y: number): RgbaColor | null;
  sampleCompositePixelSrgb16(document: Document, x: number, y: number): Uint16Array | null;
}

interface PlannedStage {
  readonly kind: PixelProvenanceStageKind;
  readonly label: string;
  readonly parameters: readonly string[];
  readonly node: AdjustmentNode | null;
  readonly effects: AdjustmentNode[];
  readonly includeBackdrop: boolean;
  readonly stageLayer: (layer: Layer) => Layer;
  readonly enabled: boolean;
}

const BELOW_LAYER_STYLES = new Set<LayerStyle['type']>(['drop-shadow', 'outer-glow']);

function rgbaToColor(value: RgbaColor, deep: Uint16Array | null): PixelProvenanceColor {
  const toByte = (channel: number) => Math.round(Math.max(0, Math.min(1, channel)) * 255);
  return {
    srgb8: [toByte(value.r), toByte(value.g), toByte(value.b), toByte(value.a)],
    srgb16: deep && deep.length === 4
      ? [deep[0] ?? 0, deep[1] ?? 0, deep[2] ?? 0, deep[3] ?? 0]
      : null,
  };
}

function stageRevision(serial: number): number {
  // Negative revisions are the established render-only namespace.  Keep -1
  // reserved for Compositor.invalidate(), and never publish this document.
  return -2 - serial;
}

function isDescendantOf(layers: readonly Layer[], layer: Layer, ancestorId: string): boolean {
  const parentById = new Map(layers.map((candidate) => [candidate.id, candidate.parentId]));
  const seen = new Set<string>([layer.id]);
  let parentId = layer.parentId;
  while (parentId !== null) {
    if (parentId === ancestorId) return true;
    if (seen.has(parentId)) return false;
    seen.add(parentId);
    parentId = parentById.get(parentId) ?? null;
  }
  return false;
}

function isAncestorOf(layers: readonly Layer[], ancestor: Layer, child: Layer): boolean {
  return isDescendantOf(layers, child, ancestor.id);
}

/**
 * Builds a render-only prefix document.  It does not alter the editor's
 * document object, history, revision, or GPU resources; the compositor still
 * executes the normal layer/effect/style shaders for every checkpoint.
 */
function documentAtStage(
  document: Document,
  targetIndex: number,
  checkpoint: PlannedStage,
  serial: number,
): Document {
  const target = document.layers[targetIndex];
  if (!target) return document;

  return {
    ...document,
    revision: stageRevision(serial),
    layers: document.layers.map((layer, index) => {
      if (index === targetIndex) {
        return checkpoint.stageLayer(layer);
      }

      // A group needs its descendants and a nested target needs its ancestor
      // groups. Everything above the target is hidden for its stage prefix.
      const targetOwnsLayer = target.type === 'group' && isDescendantOf(document.layers, layer, target.id);
      const layerOwnsTarget = layer.type === 'group' && isAncestorOf(document.layers, layer, target);
      if (index > targetIndex && !targetOwnsLayer && !layerOwnsTarget) {
        return { ...layer, visible: false };
      }

      // Source/effect/style/mask/opacity checkpoints deliberately use a
      // transparent backdrop. This makes the source sample truthful instead
      // of silently baking lower layers into it. The final Blend checkpoint
      // alone restores the accumulated backdrop and invokes the normal blend
      // shader. Group descendants remain, because they *are* its source.
      if (!checkpoint.includeBackdrop && index < targetIndex && !layerOwnsTarget) {
        return { ...layer, visible: false };
      }

      return layer;
    }),
  };
}

function formatParameterValue(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? value.toFixed(Math.abs(value) >= 10 ? 0 : 2).replace(/\.00$/, '') : 'Invalid';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return '[' + value.map((item) => formatParameterValue(item)).join(', ') + ']';
  return 'Configured';
}

function adjustmentParameters(node: AdjustmentNode, looks: Document['lutAssets']): readonly string[] {
  // A look's own values are two ids. A person knows it by its title: its file's, or the photo Match Color took it from.
  if (node.type === '3d-lut') return Object.values(looks).flatMap(({ id, title }) => title && id === node.params.assetId ? [title] : []);
  return Object.entries(node.params).map(([name, value]) => `${name}: ${formatParameterValue(value)}`);
}

function styleParameters(style: LayerStyle): readonly string[] {
  return Object.entries(style.params).map(([name, value]) => `${name}: ${formatParameterValue(value)}`);
}

function adjustmentLabel(node: AdjustmentNode): string {
  if (node.type === '3d-lut') return 'Look';
  return hasOp(node.type) ? opDisplayLabel(node.type) : node.type;
}

function styleLabel(style: LayerStyle): string {
  return style.type.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

function canonicalStageLayer(
  layer: Layer,
  effects: AdjustmentNode[],
  styles: LayerStyle[],
  options: Readonly<{ applyMask?: boolean; opacity?: number; blend?: boolean }> = {},
): Layer {
  return {
    ...layer,
    effects,
    styles,
    hasMask: options.applyMask === true ? layer.hasMask : false,
    maskEnabled: options.applyMask === true ? layer.maskEnabled : false,
    opacity: options.opacity ?? 1,
    blendMode: options.blend === true ? layer.blendMode : 'normal',
    // Blend If is blend-stage coverage, so it follows `blend` exactly as blendMode does. An
    // isolated stage renders onto transparent black, where an Underlying-Layer band would
    // annihilate the very pixels the inspector is trying to attribute.
    blendIf: options.blend === true ? layer.blendIf : undefined,
  };
}

function plannedStages(layer: Layer, looks: Document['lutAssets']): readonly PlannedStage[] {
  const adjustmentUsesBackdrop = layer.type === 'adjustment';
  const stages: PlannedStage[] = [{
    kind: 'source', label: layer.type === 'adjustment' ? 'Backdrop sample' : 'Source sample',
    parameters: [], node: null, effects: [], includeBackdrop: adjustmentUsesBackdrop, enabled: true,
    stageLayer: (candidate) => canonicalStageLayer(candidate, [], []),
  }];

  for (let index = 0; index < layer.effects.length; index += 1) {
    const node = layer.effects[index];
    if (!node) continue;
    const effects = layer.effects.slice(0, index + 1);
    stages.push({
      kind: 'adjustment', label: adjustmentLabel(node) + (node.enabled ? '' : ' (Disabled)'),
      parameters: adjustmentParameters(node, looks), node, effects, includeBackdrop: adjustmentUsesBackdrop,
      enabled: node.enabled,
      stageLayer: (candidate) => canonicalStageLayer(candidate, effects, []),
    });
  }

  if (layer.type === 'raster') {
    const below = layer.styles.filter((style) => style.enabled && BELOW_LAYER_STYLES.has(style.type));
    const above = layer.styles.filter((style) => style.enabled && !BELOW_LAYER_STYLES.has(style.type));
    for (let index = 0; index < below.length; index += 1) {
      const style = below[index]!;
      stages.push({
        kind: 'style', label: styleLabel(style), parameters: styleParameters(style), node: null,
        effects: layer.effects, includeBackdrop: false, enabled: true,
        stageLayer: (candidate) => canonicalStageLayer(candidate, candidate.effects, below.slice(0, index + 1)),
      });
    }
    for (let index = 0; index < above.length; index += 1) {
      const style = above[index]!;
      stages.push({
        kind: 'style', label: styleLabel(style), parameters: styleParameters(style), node: null,
        effects: layer.effects, includeBackdrop: false, enabled: true,
        stageLayer: (candidate) => canonicalStageLayer(candidate, candidate.effects, [...below, ...above.slice(0, index + 1)]),
      });
    }
  }

  if (layer.type === 'raster' && layer.hasMask && layer.maskEnabled) {
    stages.push({
      kind: 'mask', label: 'Layer Mask', parameters: [], node: null, effects: layer.effects,
      includeBackdrop: false, enabled: true,
      stageLayer: (candidate) => canonicalStageLayer(candidate, candidate.effects, candidate.styles, { applyMask: true }),
    });
  }

  if (layer.type !== 'adjustment' && layer.opacity !== 1) {
    stages.push({
      kind: 'opacity', label: 'Opacity', parameters: [`opacity: ${Math.round(layer.opacity * 100)}%`], node: null,
      effects: layer.effects, includeBackdrop: false, enabled: true,
      stageLayer: (candidate) => canonicalStageLayer(candidate, candidate.effects, candidate.styles, {
        applyMask: candidate.hasMask && candidate.maskEnabled,
        opacity: candidate.opacity,
      }),
    });
  }

  stages.push({
    kind: 'blend', label: layer.type === 'adjustment' ? 'Adjustment Mix' : 'Blend With Backdrop',
    parameters: layer.type === 'adjustment'
      ? [`opacity: ${Math.round(layer.opacity * 100)}%`]
      : [`blend mode: ${layer.blendMode}`, `opacity: ${Math.round(layer.opacity * 100)}%`],
    node: null, effects: layer.effects, includeBackdrop: true, enabled: true,
    stageLayer: (candidate) => candidate,
  });
  return stages;
}

function isSpatialStage(checkpoint: PlannedStage, layer: Layer, document: Document): boolean {
  if (checkpoint.kind === 'style' || checkpoint.kind === 'mask' || checkpoint.kind === 'opacity' || checkpoint.kind === 'blend') return true;
  const size = layer.type === 'adjustment' || layer.type === 'group'
    ? { w: document.width, h: document.height }
    : layerSourceSize(layer);
  // `null` is intentionally conservative: an unknown/unbounded op is never
  // reported as a local sample.
  return checkpoint.effects.some((node) => node.enabled && opSpatialPadPx(node, size) !== 0);
}

/**
 * One mask byte, read as one texel.  The whole-mask readback this replaced
 * allocated a mask-sized CPU buffer and a mask-sized RGBA8 framebuffer per
 * masked layer to index a single byte, and threw above
 * `MAX_RGBA8_BUFFER_BYTES` — failing the entire inspection through the outer
 * catch.  `sampleMaskPixelSrgb` returns the identical byte (same shader, same
 * `1.0 - v` flip, same index) and reports 0 for an out-of-source point, so the
 * reported coverage is unchanged at every coordinate.
 */
function readMaskValue(compositor: PixelProvenanceCompositor, layer: Layer, x: number, y: number): number | null {
  if (!layer.hasMask || !layer.maskEnabled) return 1;
  if (layer.type !== 'raster') return null;
  const source = documentToSourcePoint(layer, { x: x + 0.5, y: y + 0.5 });
  const stored = compositor.sampleMaskPixelSrgb(layer, Math.floor(source.x), Math.floor(source.y));
  return stored !== null && layer.maskProperties?.inverted ? 1 - stored : stored;
}

function srgbByteToLabChannel(value: number): number {
  const encoded = value / 255;
  return encoded <= 0.04045 ? encoded / 12.92 : Math.pow((encoded + 0.055) / 1.055, 2.4);
}

function labFromColor(color: PixelProvenanceColor): readonly [number, number, number] {
  const [r8, g8, b8] = color.srgb8;
  const r = srgbByteToLabChannel(r8);
  const g = srgbByteToLabChannel(g8);
  const b = srgbByteToLabChannel(b8);
  const x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const z = (r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883;
  const f = (value: number) => value > 0.008856451679 ? Math.cbrt(value) : value * 7.787037037 + 16 / 116;
  const fx = f(x); const fy = f(y); const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIE76 ΔE is a perceptual Lab distance, deliberately never raw RGB distance. */
export function pixelProvenanceDeltaE(before: PixelProvenanceColor, after: PixelProvenanceColor): number {
  const [l1, a1, b1] = labFromColor(before);
  const [l2, a2, b2] = labFromColor(after);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

function isAlwaysVisibleStage(stage: PixelProvenanceStage, largestStageId: string | null): boolean {
  return stage.id === largestStageId
    || stage.kind === 'source'
    || stage.kind === 'mask'
    || stage.kind === 'opacity'
    || stage.kind === 'blend';
}

/**
 * Keeps the actual GPU pipeline order intact while compacting only adjacent
 * perceptually-invisible adjustments/styles. The caller may expand a summary
 * to inspect every underlying exact checkpoint.
 */
export function collapsePixelProvenanceStages(
  stages: readonly PixelProvenanceStage[],
  largestStageId: string | null,
): readonly PixelProvenanceDisplayStage[] {
  const display: PixelProvenanceDisplayStage[] = [];
  let quiet: PixelProvenanceStage[] = [];
  const flushQuiet = () => {
    if (quiet.length === 1) display.push(quiet[0]!);
    else if (quiet.length > 1) display.push({
      kind: 'collapsed',
      id: `collapsed:${quiet[0]!.id}:${quiet[quiet.length - 1]!.id}`,
      stages: quiet,
    });
    quiet = [];
  };

  for (const stage of stages) {
    const collapsible = stage.deltaE < PIXEL_PROVENANCE_COLLAPSE_DELTA_E
      && !isAlwaysVisibleStage(stage, largestStageId);
    if (collapsible) {
      quiet.push(stage);
    } else {
      flushQuiet();
      display.push(stage);
    }
  }
  flushQuiet();
  return display;
}

function largestContributor(layers: readonly PixelProvenanceLayer[]): PixelProvenanceLargestContributor | null {
  let largest: PixelProvenanceLargestContributor | null = null;
  for (const layer of layers) {
    for (const stage of layer.stages) {
      if (stage.deltaE > 0 && (!largest || stage.deltaE > largest.deltaE)) {
        largest = { stageId: stage.id, label: stage.label, layerName: layer.name, deltaE: stage.deltaE };
      }
    }
  }
  return largest;
}

/**
 * Executes only normal compositor variants.  No operation, blend, style, or
 * colour transform is reimplemented on the CPU: TypeScript only plans bounded
 * checkpoints and formats the GPU readback the renderer actually produced.
 */
export function inspectPixelProvenance(
  compositor: PixelProvenanceCompositor,
  document: Document | null,
  x: number,
  y: number,
  stageCap = PIXEL_PROVENANCE_STAGE_CAP,
  agentStepBinding: PixelProvenanceAgentStepBindingV1 | null = null,
): PixelProvenanceResult {
  if (!document) return { status: 'nothing-composited', message: 'Open or create a document before inspecting a pixel.' };
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= document.width || y >= document.height) {
    return { status: 'outside-document', message: 'Choose a pixel inside the document canvas.' };
  }
  if (!compositor.isRendererAvailable()) return { status: 'renderer-unavailable', message: 'The photo display is unavailable right now, so this pixel can’t be inspected. Try again in a moment.' };
  // NaN fails every comparison, so without the fallback `evaluated >= NaN` never stops.
  const safeCap = Number.isNaN(stageCap)
    ? PIXEL_PROVENANCE_STAGE_CAP
    : Math.max(1, Math.min(PIXEL_PROVENANCE_STAGE_CAP, Math.floor(stageCap)));

  try {
    const layers: PixelProvenanceLayer[] = [];
    // The sidecar is admitted only against the revision its own publication
    // produced. An undo, a reorder, or any later edit moves the revision, and
    // the marker is then absent rather than wrong.
    const binding = agentStepBinding && agentStepBinding.revisionAfter === document.revision
      ? agentStepBinding
      : null;
    let agentStepStageId: string | null = null;
    let serial = 0;
    let evaluated = 0;
    let omitted = 0;
    let previous: PixelProvenanceColor | null = null;
    const pointX = Math.floor(x);
    const pointY = Math.floor(y);

    for (let layerIndex = 0; layerIndex < document.layers.length; layerIndex += 1) {
      const layer = document.layers[layerIndex]!;
      if (!layer.visible || layer.opacity <= 0) continue;
      const stages: PixelProvenanceStage[] = [];
      const plan = plannedStages(layer, document.lutAssets);
      for (const checkpoint of plan) {
        if (evaluated >= safeCap) {
          omitted += 1;
          continue;
        }
        serial += 1;
        const variant = documentAtStage(document, layerIndex, checkpoint, serial);
        const color = compositor.sampleCompositePixel(variant, pointX, pointY);
        if (!color) return { status: 'nothing-composited', message: 'The renderer has not produced a composite for this document.' };
        const deep = compositor.sampleCompositePixelSrgb16(variant, pointX, pointY);
        const value = rgbaToColor(color, deep);
        const spatial = isSpatialStage(checkpoint, layer, document);
        const stageId = `${layer.id}:${checkpoint.kind}:${serial}`;
        if (binding && agentStepStageId === null && layer.id === binding.target.layerId) {
          const matched = binding.target.kind === 'effect'
            ? checkpoint.node !== null && checkpoint.node.id === binding.target.nodeId
            : checkpoint.kind === binding.target.stage;
          if (matched) agentStepStageId = stageId;
        }
        stages.push({
          id: stageId,
          kind: checkpoint.kind,
          label: checkpoint.label,
          layerId: layer.id,
          layerName: layer.name,
          value,
          parameters: checkpoint.parameters,
          // Pointwise entries minimise CPU/GPU transfer to a single pixel.  A
          // spatial or unbounded op is always sampled from its full native
          // render, never an incorrectly cropped neighbourhood approximation.
          evaluation: spatial ? 'full-resolution' : 'isolated-point',
          spatial,
          enabled: checkpoint.enabled,
          deltaE: previous ? pixelProvenanceDeltaE(previous, value) : 0,
        });
        previous = value;
        evaluated += 1;
      }
      if (stages.length > 0) {
        layers.push({
          id: layer.id,
          name: layer.name,
          type: layer.type,
          maskValue: readMaskValue(compositor, layer, pointX, pointY),
          opacity: layer.opacity,
          blendMode: layer.blendMode,
          stages,
        });
      }
    }

    const finalRgba = compositor.sampleCompositePixel(document, pointX, pointY);
    if (!finalRgba) return { status: 'nothing-composited', message: 'The renderer has not produced a composite for this document.' };
    const final = rgbaToColor(finalRgba, compositor.sampleCompositePixelSrgb16(document, pointX, pointY));
    return {
      status: 'ok', coordinate: { x: pointX, y: pointY }, final, layers,
      largestContributor: largestContributor(layers),
      stageCap: { limit: safeCap, evaluated, omitted, hit: omitted > 0 },
      agentStep: binding && agentStepStageId !== null
        ? {
            stageId: agentStepStageId,
            label: binding.markerLabel,
            actionId: binding.actionId,
            revisionBefore: binding.revisionBefore,
            revisionAfter: binding.revisionAfter,
            publicationGeneration: binding.publicationGeneration,
          }
        : null,
    };
  } catch (error) {
    recordDiagnostic({ kind: 'error', message: String(error) });
    return {
      status: 'error',
      message: 'This pixel could not be inspected. Your photo is unchanged. Try another point.',
    };
  }
}
