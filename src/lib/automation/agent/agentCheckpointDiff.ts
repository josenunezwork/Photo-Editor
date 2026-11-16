import {
  AGENT_IMAGE_INSPECTION_MAX_SAMPLES,
  type AgentImageInspectionPixels,
} from './agentImageInspectionProtocol';

/**
 * ADR 0031: the CIEDE2000 sampler (`deltaE2000Srgb8` from
 * `agentColorDifference`) is injected at construction rather than imported —
 * this module rides the eager CanvasView entry path, and the precached-bytes
 * budget pins the perceptual math to the on-demand Agent Run chunk. A store
 * built without a sampler simply omits the optional metric pair.
 */
export type AgentCheckpointDeltaESamplerV1 = (
  r1: number, g1: number, b1: number,
  r2: number, g2: number, b2: number,
) => number;
import {
  computeAgentCheckpointDiffImage,
  type AgentCheckpointDiffImageComputeOptionsV1,
  type AgentCheckpointDiffImageRastersV1,
} from './agentCheckpointDiffImage';
import {
  type AgentCheckpointDiffRequestV1,
  type AgentCheckpointDiffResultV1,
  type AgentDocumentPixelRectV2,
  type AgentObservationScopeV2,
} from './agentObservationContractV2';

/** The baseline is intentionally process-local and cannot be serialized. */
export const AGENT_CHECKPOINT_DIFF_SAMPLER_V1 = 'srgb8-rgba-absolute-v1';

export interface AgentCheckpointDiffCaptureV1 {
  readonly document: object;
  readonly documentId: string;
  readonly revision: number;
  readonly previewDigest: string;
  readonly samplerVersion: string;
  readonly scope: AgentObservationScopeV2;
  readonly rect?: AgentDocumentPixelRectV2;
  readonly documentWidth: number;
  readonly documentHeight: number;
  /** A bounded sRGB8 RGBA sample produced locally by Canvas. */
  readonly pixels: AgentImageInspectionPixels;
}

type Baseline = Readonly<{
  document: object;
  documentId: string;
  revision: number;
  previewDigest: string;
  samplerVersion: string;
  scope: AgentObservationScopeV2;
  rect?: AgentDocumentPixelRectV2;
  documentWidth: number;
  documentHeight: number;
  width: number;
  height: number;
  data: Uint8Array;
}>;
export type AgentCheckpointDiffCapabilityV1 = object;

function sameRect(left: AgentDocumentPixelRectV2 | undefined, right: AgentDocumentPixelRectV2 | undefined): boolean {
  return left?.x === right?.x && left?.y === right?.y && left?.width === right?.width && left?.height === right?.height;
}

function validCapture(value: AgentCheckpointDiffCaptureV1): boolean {
  const pixels = value.pixels;
  const count = pixels.width * pixels.height;
  return value.scope === 'document' && value.rect === undefined && value.document !== null
    && typeof value.documentId === 'string' && value.documentId.length > 0
    && Number.isSafeInteger(value.revision) && value.revision >= 0
    && /^[a-f0-9]{64}$/.test(value.previewDigest)
    && typeof value.samplerVersion === 'string' && value.samplerVersion.length > 0
    && Number.isSafeInteger(value.documentWidth) && Number.isSafeInteger(value.documentHeight)
    && value.documentWidth > 0 && value.documentHeight > 0
    && Number.isSafeInteger(pixels.width) && Number.isSafeInteger(pixels.height)
    && pixels.width > 0 && pixels.height > 0 && Number.isSafeInteger(count)
    && count <= AGENT_IMAGE_INSPECTION_MAX_SAMPLES
    && pixels.data.byteLength === count * 4;
}

/**
 * WeakMap ownership is the ABA fence: an identically named/revised reloaded
 * document has no baseline. The copied bytes never enter a returned DTO.
 */
export class AgentCheckpointDiffBaselineStoreV1 {
  readonly #baselines = new WeakMap<object, Baseline>();
  readonly #capabilities = new WeakMap<object, Readonly<{ baseline: Baseline; generation: number }>>();
  #generation = 0;
  readonly #deltaE: AgentCheckpointDeltaESamplerV1 | null;

  constructor(deltaE: AgentCheckpointDeltaESamplerV1 | null = null) {
    this.#deltaE = typeof deltaE === 'function' ? deltaE : null;
  }

  capture(input: AgentCheckpointDiffCaptureV1): AgentCheckpointDiffRequestV1 | null {
    this.#generation += 1;
    if (!validCapture(input)) return null;
    const baseline: Baseline = Object.freeze({
      document: input.document,
      documentId: input.documentId,
      revision: input.revision,
      previewDigest: input.previewDigest,
      samplerVersion: input.samplerVersion,
      scope: input.scope,
      ...(input.rect ? { rect: Object.freeze({ ...input.rect }) } : {}),
      documentWidth: input.documentWidth,
      documentHeight: input.documentHeight,
      width: input.pixels.width,
      height: input.pixels.height,
      data: input.pixels.data.slice(),
    });
    this.#baselines.set(input.document, baseline);
    return Object.freeze({
      version: 'checkpoint-diff-v1', algorithm: AGENT_CHECKPOINT_DIFF_SAMPLER_V1,
      scope: baseline.scope, ...(baseline.rect ? { rect: baseline.rect } : {}),
      samplerVersion: baseline.samplerVersion, documentWidth: baseline.documentWidth,
      documentHeight: baseline.documentHeight, baselineRevision: baseline.revision,
      baselinePreviewDigest: baseline.previewDigest,
    });
  }

  /** Canvas keeps this opaque capability private to one live run transition. */
  captureWithCapability(input: AgentCheckpointDiffCaptureV1): Readonly<{ request: AgentCheckpointDiffRequestV1; capability: AgentCheckpointDiffCapabilityV1 }> | null {
    const request = this.capture(input);
    if (!request) return null;
    const baseline = this.#baselines.get(input.document);
    if (!baseline) return null;
    const capability = Object.freeze(Object.create(null));
    this.#capabilities.set(capability, Object.freeze({ baseline, generation: this.#generation }));
    return Object.freeze({ request, capability });
  }

  diff(input: AgentCheckpointDiffCaptureV1): AgentCheckpointDiffResultV1 | null {
    if (!validCapture(input)) return null;
    const baseline = this.#baselines.get(input.document);
    if (!baseline || baseline.documentId !== input.documentId || baseline.revision > input.revision
      || baseline.samplerVersion !== input.samplerVersion || baseline.scope !== input.scope
      || !sameRect(baseline.rect, input.rect) || baseline.documentWidth !== input.documentWidth
      || baseline.documentHeight !== input.documentHeight || baseline.width !== input.pixels.width
      || baseline.height !== input.pixels.height) return null;
    let changed = 0;
    let total = 0;
    let maximum = 0;
    // ADR 0031: perceptual CIEDE2000 deltas over the same bounded sample,
    // computed only when a sampler was injected. Values are basis points of
    // ΔE00 = 100 (1 bp = 0.01 ΔE00), clamped at the domain edge; the histogram
    // resolution equals the reported unit, so the p95 read is exact.
    const deltaE = this.#deltaE;
    let deltaETotalBp = 0;
    const deltaEHistogram = deltaE ? new Uint32Array(10_001) : null;
    const current = input.pixels.data;
    for (let pixel = 0; pixel < current.byteLength; pixel += 4) {
      let pixelChanged = false;
      for (let channel = 0; channel < 4; channel += 1) {
        const delta = Math.abs((current[pixel + channel] ?? 0) - (baseline.data[pixel + channel] ?? 0));
        total += delta;
        if (delta > maximum) maximum = delta;
        if (delta !== 0) pixelChanged = true;
      }
      if (pixelChanged) changed += 1;
      if (deltaE && deltaEHistogram) {
        let deltaEBp = 0;
        if (pixelChanged) {
          const sampled = deltaE(
            baseline.data[pixel] ?? 0, baseline.data[pixel + 1] ?? 0, baseline.data[pixel + 2] ?? 0,
            current[pixel] ?? 0, current[pixel + 1] ?? 0, current[pixel + 2] ?? 0,
          );
          deltaEBp = Number.isFinite(sampled) ? Math.max(0, Math.min(10_000, Math.round(sampled * 100))) : 10_000;
        }
        deltaETotalBp += deltaEBp;
        deltaEHistogram[deltaEBp] += 1;
      }
    }
    const count = input.pixels.width * input.pixels.height;
    const basisPoints = (numerator: number, denominator: number): number => Math.round((numerator * 10_000) / denominator);
    let deltaEPair: Readonly<{ 'mean-delta-e': number; 'p95-delta-e': number }> | null = null;
    if (deltaEHistogram) {
      const p95Target = Math.ceil(count * 0.95);
      let p95DeltaEBp = 10_000;
      let cumulative = 0;
      for (let level = 0; level < deltaEHistogram.length; level += 1) {
        cumulative += deltaEHistogram[level] ?? 0;
        if (cumulative >= p95Target) { p95DeltaEBp = level; break; }
      }
      deltaEPair = Object.freeze({
        'mean-delta-e': Math.max(0, Math.min(10_000, Math.round(deltaETotalBp / count))),
        'p95-delta-e': p95DeltaEBp,
      });
    }
    return Object.freeze({
      version: 'checkpoint-diff-v1', algorithm: AGENT_CHECKPOINT_DIFF_SAMPLER_V1,
      scope: baseline.scope, ...(baseline.rect ? { rect: baseline.rect } : {}),
      samplerVersion: baseline.samplerVersion, documentWidth: baseline.documentWidth,
      documentHeight: baseline.documentHeight, baselineRevision: baseline.revision,
      baselinePreviewDigest: baseline.previewDigest, revision: input.revision,
      previewDigest: input.previewDigest,
      metrics: Object.freeze({
        'changed-pixel-coverage': basisPoints(changed, count),
        'mean-absolute-rgba-delta': basisPoints(total, count * 4 * 255),
        'max-absolute-rgba-delta': basisPoints(maximum, 255),
        ...(deltaEPair ?? {}),
      }),
    });
  }

  /**
   * Native commits replace immutable document objects. This private capability
   * carries the exact pre-commit baseline while the caller independently
   * fences the supplied post-commit object against the live store. Equal or
   * regressing revisions reject ABA/reload replacements.
   */
  diffWithCapability(capability: AgentCheckpointDiffCapabilityV1, input: AgentCheckpointDiffCaptureV1): AgentCheckpointDiffResultV1 | null {
    const baseline = this.#consumeCapabilityBaseline(capability, input);
    if (!baseline) return null;
    const prior = this.#baselines.get(input.document);
    this.#baselines.set(input.document, baseline);
    const result = this.diff(input);
    if (prior) this.#baselines.set(input.document, prior); else this.#baselines.delete(input.document);
    return result;
  }

  /**
   * Derives local diagnostic rasters (changed-pixel mask + alpha-aware delta
   * heatmap) for the same one-use post-commit transition contract as
   * `diffWithCapability`. Only derived rasters leave this store — neither the
   * baseline bytes nor the current sample bytes enter the returned value.
   */
  diffImageWithCapability(capability: AgentCheckpointDiffCapabilityV1, input: AgentCheckpointDiffCaptureV1, options: AgentCheckpointDiffImageComputeOptionsV1 = {}): AgentCheckpointDiffImageRastersV1 | null {
    const baseline = this.#consumeCapabilityBaseline(capability, input);
    if (!baseline) return null;
    return computeAgentCheckpointDiffImage(
      { width: baseline.width, height: baseline.height, data: baseline.data },
      input.pixels,
      options,
    );
  }

  /** One-use consumption plus the full identity/shape fence shared by the capability diffs. */
  #consumeCapabilityBaseline(capability: AgentCheckpointDiffCapabilityV1, input: AgentCheckpointDiffCaptureV1): Baseline | null {
    const capabilityRecord = this.#capabilities.get(capability);
    this.#capabilities.delete(capability);
    const baseline = capabilityRecord?.generation === this.#generation ? capabilityRecord.baseline : undefined;
    if (!baseline || !validCapture(input) || input.document === baseline.document || input.documentId !== baseline.documentId || input.revision <= baseline.revision
      || baseline.samplerVersion !== input.samplerVersion || baseline.scope !== input.scope || !sameRect(baseline.rect, input.rect)
      || baseline.documentWidth !== input.documentWidth || baseline.documentHeight !== input.documentHeight
      || baseline.width !== input.pixels.width || baseline.height !== input.pixels.height) return null;
    return baseline;
  }
}
