import { LAYER_EFFECT_CACHE_BUDGET_BYTES } from '@/engine/ops/layerEffectCacheBudget';
import type { Document } from '@/model/Document';

const GIB = 1024 * 1024 * 1024;
const MIB_512 = 512 * 1024 * 1024;
const MAX_LAYERS = 10_000;
const MAX_STRING_LENGTH = 512;
// FboPool.MAX_POOL_SIZE_PER_BUCKET. Keep this mirrored deliberately: an Agent
// operation may arrive while a same-size bucket is retained from prior effects.
const FULL_DOCUMENT_POOL_RETENTION_UNITS = 10;
// renderTextToPixels holds the canvas backing store, ImageData and copied Uint8Array.
const TEXT_CPU_RGBA8_BUFFERS = 3;

export type AgentCanvasActionCapability =
  | { readonly kind: 'resize-canvas'; readonly width: number; readonly height: number }
  | { readonly kind: 'add-text-layer'; readonly width: number; readonly height: number };

export type AgentCanvasRenderPrecision = 'float16' | 'uint8';

export type AgentCanvasCapabilityReason =
  | 'allowed'
  | 'context-lost'
  | 'invalid-input'
  | 'invalid-document'
  | 'texture-limit'
  | 'resource-limit';

export interface AgentCanvasCapabilityInput {
  /** The exact in-memory document being fenced; it is parsed defensively at this boundary. */
  readonly document: Document | unknown;
  readonly action: AgentCanvasActionCapability | unknown;
  readonly maxTextureSize: number;
  readonly precision: AgentCanvasRenderPrecision;
  readonly contextLost: boolean;
}

export interface AgentCanvasCapabilityEstimate {
  readonly allowed: boolean;
  readonly reason: AgentCanvasCapabilityReason;
  /** Conservative bytes needed for this action. It never includes document identifiers or names. */
  readonly estimatedBytes: number | null;
}

export interface AgentDocumentGeometryCapabilityInput {
  readonly document: Document | unknown;
  readonly maxTextureSize: number;
  readonly precision: AgentCanvasRenderPrecision;
  readonly contextLost: boolean;
  /** Complete staged duplicate retained alongside the live renderer working set. */
  readonly stagedBytes: number;
}

interface SafeLayer {
  readonly id: string;
  readonly parentId: string | null;
  readonly type: 'raster' | 'group' | 'adjustment';
  readonly visible: boolean;
  readonly clipToBelow: boolean;
  readonly hasEnabledEffect: boolean;
  /**
   * A raster layer's own native texture pixel count, which is what its cached
   * effected framebuffer is actually allocated at. `null` for every other layer
   * type, and for a raster layer whose dimensions cannot be read safely — those
   * fall back to the action-sized charge rather than rejecting the document.
   */
  readonly sourcePixels: number | null;
}

function ownData(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor || !('value' in descriptor)) throw new Error('unsafe-property');
  return descriptor.value;
}

/** `ownData` for a property that is legitimately absent on hand-authored layers. */
function optionalOwnData(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}

function finiteEdge(record: unknown, key: 'w' | 'h'): number | null {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return null;
  const value = optionalOwnData(record, key);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Mirrors `layerSourceSize`: a finite `sourceSize` edge wins, `size` is the fallback. */
function sourceEdge(sourceSize: unknown, size: unknown, key: 'w' | 'h'): number | null {
  const preferred = finiteEdge(sourceSize, key);
  const value = preferred === null ? finiteEdge(size, key) : preferred;
  if (value === null) return null;
  const rounded = Math.ceil(value);
  return Number.isSafeInteger(rounded) && rounded >= 0 ? rounded : null;
}

/**
 * Native texture pixels of one raster layer, read without invoking accessors.
 * A layer whose dimensions are absent or unusable returns `null`, which charges
 * it exactly as before rather than turning a survivable document into
 * `invalid-document`.
 */
function rasterSourcePixels(raw: object): number | null {
  try {
    const sourceSize = optionalOwnData(raw, 'sourceSize');
    const size = optionalOwnData(raw, 'size');
    const width = sourceEdge(sourceSize, size, 'w');
    const height = sourceEdge(sourceSize, size, 'h');
    return width === null || height === null ? null : safeMultiply(width, height);
  } catch {
    return null;
  }
}

function isSafePositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function safeMultiply(...values: readonly number[]): number | null {
  let result = 1;
  for (const value of values) {
    if (!isSafeNonNegativeInteger(value)) return null;
    result *= value;
    if (!Number.isSafeInteger(result)) return null;
  }
  return result;
}

function safeAdd(...values: readonly number[]): number | null {
  let result = 0;
  for (const value of values) {
    if (!isSafeNonNegativeInteger(value)) return null;
    result += value;
    if (!Number.isSafeInteger(result)) return null;
  }
  return result;
}

function readEnabledEffects(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > MAX_LAYERS) throw new Error('invalid-effects');
  const seen = new Set<object>();
  let hasEnabledEffect = false;
  for (const effect of value) {
    if (effect === null || typeof effect !== 'object' || Array.isArray(effect) || seen.has(effect)) throw new Error('invalid-effect');
    seen.add(effect);
    const enabled = ownData(effect, 'enabled');
    if (typeof enabled !== 'boolean') throw new Error('invalid-effect');
    if (enabled) hasEnabledEffect = true;
  }
  return hasEnabledEffect;
}

function parseDocument(document: unknown): { readonly width: number; readonly height: number; readonly layers: readonly SafeLayer[] } | null {
  try {
    if (document === null || typeof document !== 'object' || Array.isArray(document)) return null;
    const width = ownData(document, 'width');
    const height = ownData(document, 'height');
    const rawLayers = ownData(document, 'layers');
    if (!isSafePositiveInteger(width) || !isSafePositiveInteger(height) || !Array.isArray(rawLayers) || rawLayers.length > MAX_LAYERS) return null;

    const objectSeen = new Set<object>();
    const ids = new Set<string>();
    const layers: SafeLayer[] = [];
    for (const raw of rawLayers) {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw) || objectSeen.has(raw)) return null;
      objectSeen.add(raw);
      const id = ownData(raw, 'id');
      const parentId = ownData(raw, 'parentId');
      const type = ownData(raw, 'type');
      const visible = ownData(raw, 'visible');
      const clipToBelow = ownData(raw, 'clipToBelow');
      if (typeof id !== 'string' || id.length === 0 || id.length > MAX_STRING_LENGTH || ids.has(id)
        || !(parentId === null || (typeof parentId === 'string' && parentId.length > 0 && parentId.length <= MAX_STRING_LENGTH))
        || !(type === 'raster' || type === 'group' || type === 'adjustment')
        || typeof visible !== 'boolean' || typeof clipToBelow !== 'boolean') return null;
      ids.add(id);
      layers.push({
        id,
        parentId,
        type,
        visible,
        clipToBelow,
        hasEnabledEffect: readEnabledEffects(ownData(raw, 'effects')),
        sourcePixels: type === 'raster' ? rasterSourcePixels(raw) : null,
      });
    }

    const byId = new Map(layers.map((layer) => [layer.id, layer]));
    for (const layer of layers) {
      if (layer.parentId !== null && (!byId.has(layer.parentId) || byId.get(layer.parentId)?.type !== 'group')) return null;
      const traversed = new Set<string>();
      let cursor: SafeLayer | undefined = layer;
      while (cursor?.parentId !== null && cursor !== undefined) {
        if (traversed.has(cursor.id)) return null;
        traversed.add(cursor.id);
        cursor = byId.get(cursor.parentId);
        if (!cursor) return null;
      }
    }
    return { width, height, layers };
  } catch {
    return null;
  }
}

function parseAction(action: unknown): AgentCanvasActionCapability | null {
  try {
    if (action === null || typeof action !== 'object' || Array.isArray(action)) return null;
    const kind = ownData(action, 'kind');
    const width = ownData(action, 'width');
    const height = ownData(action, 'height');
    if (!isSafePositiveInteger(width) || !isSafePositiveInteger(height)) return null;
    if (kind === 'resize-canvas' || kind === 'add-text-layer') return { kind, width, height };
    return null;
  } catch {
    return null;
  }
}

/** Returns peak full-document GPU targets for the compositor structure, not a pixel-level estimate. */
function structuralUnits(layers: readonly SafeLayer[]): number | null {
  const children = new Map<string | null, SafeLayer[]>();
  for (const layer of layers) {
    const siblings = children.get(layer.parentId) ?? [];
    siblings.push(layer);
    children.set(layer.parentId, siblings);
  }
  const groups = new Map(layers.filter((layer) => layer.type === 'group').map((layer) => [layer.id, layer]));
  const visiting = new Set<string>();
  const peakForLayer = (layer: SafeLayer): number | null => {
    if (layer.type !== 'group') return 1;
    if (visiting.has(layer.id)) return null;
    visiting.add(layer.id);
    const childPeak = peakForSiblings(children.get(layer.id) ?? []);
    visiting.delete(layer.id);
    return childPeak === null ? null : safeAdd(2, childPeak);
  };
  const peakForSiblings = (siblings: readonly SafeLayer[]): number | null => {
    let peak = 0;
    for (let index = 0; index < siblings.length; index += 1) {
      const base = siblings[index];
      if (!base) return null;
      const members = [base];
      let next = index + 1;
      while (siblings[next]?.clipToBelow === true) {
        const member = siblings[next];
        if (!member) return null;
        members.push(member);
        next += 1;
      }
      const memberPeaks = members.map(peakForLayer);
      if (memberPeaks.some((value) => value === null)) return null;
      const memberPeak = Math.max(...(memberPeaks as number[]));
      const unit = members.length > 1 ? safeAdd(3, memberPeak) : memberPeak;
      if (unit === null) return null;
      peak = Math.max(peak, unit);
      index = next - 1;
    }
    return peak;
  };
  // A clipped root is malformed for resource planning: no deterministic base is available.
  if (children.get(null)?.[0]?.clipToBelow) return null;
  for (const layer of layers) if (layer.type === 'group' && !groups.has(layer.id)) return null;
  return peakForSiblings(children.get(null) ?? []);
}

/**
 * Bytes the effected-layer cache retains *beyond* the action-sized charge that
 * `cacheUnits` already folds into `totalGpuUnits`.
 *
 * An action-sized charge is the right one for a group's cache entry — the
 * compositor applies group effects to a document-aligned pool target
 * (`Compositor.drawGroup`) — but a raster layer's entry is allocated from its
 * OWN texture (`OpExecutor.applyLayerEffects` sizes it from `source.width /
 * source.height`), and that size is independent of the canvas: `resize-canvas`
 * and `crop` are non-physical in `documentGeometry`, so `layer.sourceSize` is
 * carried through untouched. A photo imported at 8000x6000 and scaled down onto
 * a 1200x900 canvas therefore retains a 384 MB entry that the action-sized
 * charge prices at 8 MB.
 *
 * Charged as the shortfall only, and clamped to the cache's own enforced
 * ceiling exactly as `estimateLayerEffectCacheBytes` clamps — `OpExecutor`
 * evicts down to `LAYER_EFFECT_CACHE_BUDGET_BYTES` before every insert, so the
 * uncapped sum would refuse work the executor would never actually hold.
 * (The one residency this still under-states is a single entry larger than the
 * whole cache budget, which eviction cannot free; that is the executor's gap,
 * not this estimate's, and the retained-session estimator makes the same
 * trade.)
 */
function oversizedEffectCacheBytes(
  layers: readonly SafeLayer[],
  actionPixels: number,
  bytesPerGpuTexel: number,
): number {
  let bytes = 0;
  for (const layer of layers) {
    if (layer.type !== 'raster' || !layer.hasEnabledEffect || layer.sourcePixels === null) continue;
    const extraPixels = layer.sourcePixels - actionPixels;
    if (extraPixels <= 0) continue;
    const extraBytes = safeMultiply(extraPixels, bytesPerGpuTexel);
    if (extraBytes === null || bytes + extraBytes >= LAYER_EFFECT_CACHE_BUDGET_BYTES) {
      return LAYER_EFFECT_CACHE_BUDGET_BYTES;
    }
    bytes += extraBytes;
  }
  return bytes;
}

export function estimateAgentCanvasCapability(input: AgentCanvasCapabilityInput): AgentCanvasCapabilityEstimate {
  if (input.contextLost) return { allowed: false, reason: 'context-lost', estimatedBytes: null };
  if (!isSafePositiveInteger(input.maxTextureSize) || !(input.precision === 'float16' || input.precision === 'uint8')) {
    return { allowed: false, reason: 'invalid-input', estimatedBytes: null };
  }
  const document = parseDocument(input.document);
  const action = parseAction(input.action);
  if (!document) return { allowed: false, reason: 'invalid-document', estimatedBytes: null };
  if (!action) return { allowed: false, reason: 'invalid-input', estimatedBytes: null };
  if (action.kind === 'add-text-layer' && (action.width !== document.width || action.height !== document.height)) {
    return { allowed: false, reason: 'invalid-input', estimatedBytes: null };
  }
  if (action.width > input.maxTextureSize || action.height > input.maxTextureSize) {
    return { allowed: false, reason: 'texture-limit', estimatedBytes: null };
  }

  const pixels = safeMultiply(action.width, action.height);
  const structure = structuralUnits(document.layers);
  // OpExecutor does not eagerly discard a cache when a layer becomes hidden,
  // so residency cannot be inferred from current visibility. Count every
  // enabled-effect layer, not only groups or visible layers. The pool can
  // retain ten action-sized targets per bucket; adding it to the active peak
  // intentionally overestimates reuse. This is an action-size admission
  // estimate, not a claim about unknowable multi-size global VRAM residency —
  // with one exception that is NOT unknowable: a raster layer's cache entry is
  // allocated at the layer's own native size, which the canvas never bounds.
  // `oversizedEffectCacheBytes` charges that shortfall separately below.
  const cacheUnits = document.layers.filter((layer) => layer.hasEnabledEffect).length;
  const totalGpuUnits = structure === null ? null : safeAdd(2, structure, FULL_DOCUMENT_POOL_RETENTION_UNITS, cacheUnits);
  const bytesPerGpuTexel = input.precision === 'float16' ? 8 : 4;
  if (pixels === null || totalGpuUnits === null) return { allowed: false, reason: 'invalid-document', estimatedBytes: null };
  const gpuBytes = safeMultiply(pixels, totalGpuUnits, bytesPerGpuTexel);
  if (gpuBytes === null) return { allowed: false, reason: 'invalid-document', estimatedBytes: null };

  // Text creation first retains three full RGBA8 CPU buffers. Upload then has
  // a new precision layer, a conservative second precision conversion target,
  // and the actual RGBA8 staging texture alive at once. This is intentionally
  // above the current implementation's minimum to remain safe across drivers.
  const extraTextBytes = action.kind === 'add-text-layer'
    ? safeMultiply(pixels, bytesPerGpuTexel * 2 + 4 + TEXT_CPU_RGBA8_BUFFERS * 4)
    : 0;
  const oversizedCacheBytes = oversizedEffectCacheBytes(document.layers, pixels, bytesPerGpuTexel);
  const estimatedBytes = extraTextBytes === null ? null : safeAdd(gpuBytes, extraTextBytes, oversizedCacheBytes);
  if (estimatedBytes === null) return { allowed: false, reason: 'resource-limit', estimatedBytes: null };
  const budget = action.kind === 'resize-canvas' ? GIB : MIB_512;
  return estimatedBytes <= budget
    ? { allowed: true, reason: 'allowed', estimatedBytes }
    : { allowed: false, reason: 'resource-limit', estimatedBytes };
}

/** Conservatively admits a same-pixel geometry transaction plus its staged GPU duplicate. */
export function estimateAgentDocumentGeometryCapability(
  input: AgentDocumentGeometryCapabilityInput,
): AgentCanvasCapabilityEstimate {
  if (!isSafeNonNegativeInteger(input.stagedBytes)) {
    return { allowed: false, reason: 'invalid-input', estimatedBytes: null };
  }
  let width: unknown;
  let height: unknown;
  try {
    if (input.document === null || typeof input.document !== 'object' || Array.isArray(input.document)) {
      return { allowed: false, reason: 'invalid-document', estimatedBytes: null };
    }
    width = ownData(input.document, 'width');
    height = ownData(input.document, 'height');
  } catch {
    return { allowed: false, reason: 'invalid-document', estimatedBytes: null };
  }
  if (!isSafePositiveInteger(width) || !isSafePositiveInteger(height)) {
    return { allowed: false, reason: 'invalid-document', estimatedBytes: null };
  }
  const baseline = estimateAgentCanvasCapability({
    action: { kind: 'resize-canvas', width, height },
    contextLost: input.contextLost,
    document: input.document,
    maxTextureSize: input.maxTextureSize,
    precision: input.precision,
  });
  if (!baseline.allowed || baseline.estimatedBytes === null) return baseline;
  const estimatedBytes = safeAdd(baseline.estimatedBytes, input.stagedBytes);
  return estimatedBytes !== null && estimatedBytes <= GIB
    ? { allowed: true, reason: 'allowed', estimatedBytes }
    : { allowed: false, reason: 'resource-limit', estimatedBytes };
}
