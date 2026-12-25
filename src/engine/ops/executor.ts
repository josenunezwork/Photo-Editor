import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { adjustmentAreaKey } from '@/model/AdjustmentArea';
import { documentAdjustmentAreaRecords } from '@/model/adjustmentAreaRecords';
import type { Document } from '@/model/Document';
import type { DocumentLutAssets, LutAsset } from '@/model/LutAsset';
import { homographyToColumnMajor, type Homography } from '@/lib/homography';
import { linearToSrgbChannel } from '@/lib/color/color';
import { readFloorShadow } from '@/lib/selection/floorShadowMap';
import { sampleGradientStops } from '@/tools/paint/gradient';

import type { GLTextureFormats } from '@/engine/gl/context';
import { FboPool } from '@/engine/gl/fboPool';
import { Framebuffer } from '@/engine/gl/framebuffer';
import type { Program } from '@/engine/gl/program';
import { ProgramCache } from '@/engine/gl/programCache';
import { FullscreenQuad } from '@/engine/gl/quad';
import { Texture } from '@/engine/gl/texture';
import { Texture3D } from '@/engine/gl/texture3d';
import { fullscreenVertexShader } from '@/engine/shaders/common';
import {
  booleanParam,
  buildCurveLut,
  colorParam,
  curveParam,
  gradientParam,
  desaturateMode,
  floatArrayParam,
  gaussianHalf,
  gaussianHalfUnbounded,
  levelsParam,
  numberParam,
  orientationCode,
  stringParam,
  tuple3Param,
} from './curveMath';
import { AdjustmentAreaTextures } from './adjustmentAreaTextures';
import { exactGaussianDirectFits, gaussianPyramidPlan } from './gaussianPyramid';
import { isNeutralShadowsHighlights, shadowsHighlightsRadius } from './shadowsHighlights';
import { maskedColorFillFragmentShader } from '@/engine/shaders/ops/maskedColorFill';
import {
  edgeSafeDetailFragmentShader, edgeSafeGuideCoefficientsFragmentShader, edgeSafeGuidePackFragmentShader,
} from '@/engine/shaders/ops/edgeSafeDetail';
import { clarityGuideSigma } from './edgeSafeDetail';
import { smoothSkinAmount, smoothSkinFineSigma, smoothSkinSpotSigma } from './smoothSkin';
import { shadowsHighlightsFragmentShader } from '@/engine/shaders/ops/shadowsHighlights';
import { smoothSkinCoefficientsFragmentShader, smoothSkinFragmentShader, smoothSkinPackFragmentShader } from '@/engine/shaders/ops/smoothSkin';
import { LAYER_EFFECT_CACHE_BUDGET_BYTES, layerEffectCacheEntryBytes } from './layerEffectCacheBudget';
import { effectsHash, lensCorrectionReadsYFromTop, lensFlareReadsYFromTop, stableParamHash, usesChannelBoundSelectiveColor, usesEdgeSafeDetail, usesEvenGrain, usesSmoothBlurTaps, usesSmoothRgbShift } from './registry';
import {
  BOX_STRIDED_MIN_RADIUS,
  boxBlurFragmentShader,
  boxBlurStridedFragmentShader,
  clarityFragmentShader,
  gaussianFragmentShader,
  highPassFragmentShader,
  MOTION_STRIDED_MIN_TAPS,
  motionBlurFragmentShader,
  motionBlurStridedFragmentShader,
  radialBlurFragmentShader,
  tiltShiftCompositeFragmentShader,
  unsharpFragmentShader,
} from '@/engine/shaders/ops/blur';
import { blackWhiteFragmentShader, channelMixerFragmentShader, colorBalanceFragmentShader, colorFillFragmentShader, colorTemperatureFragmentShader, gradientMapFragmentShader, hueSaturationFragmentShader, lut3dFragmentShader, photoFilterFragmentShader, selectiveColorChannelBoundFragmentShader, selectiveColorFragmentShader, sepiaFragmentShader, splitToningFragmentShader, tritoneFragmentShader, vibranceFragmentShader } from '@/engine/shaders/ops/color';
import { copyFragmentShader, downsampleFragmentShader, effectFadeFragmentShader, glowCompositeFragmentShader, selectionClipFragmentShader, upsampleFragmentShader } from '@/engine/shaders/ops/composite';
import { chromaticAberrationFragmentShader, kaleidoscopeFragmentShader, lensCorrectionFragmentShader, lensDistortionFragmentShader, pinchFragmentShader, polarFragmentShader, rippleFragmentShader, twirlFragmentShader, wavesFragmentShader } from '@/engine/shaders/ops/distort';
import { cloudsFragmentShader, filmGrainFragmentShader, spreadFragmentShader } from '@/engine/shaders/ops/noise';
import {
  oilPaintHorizFragmentShader,
  oilPaintResolveFragmentShader,
  oilPaintVertFragmentShader,
  pixelizeHorizFragmentShader,
  pixelizeResolveFragmentShader,
  pixelizeVertFragmentShader,
} from '@/engine/shaders/ops/pixel';
import { regionalGaussianBlurMixFragmentShader } from '@/engine/shaders/ops/regionalGaussianBlur';
import { maskedBlurInputFragmentShader, maskedBlurResolveFragmentShader } from '@/engine/shaders/ops/maskedGaussianBlur';
import { brightPassFragmentShader, comicFragmentShader, ditherFragmentShader, edgeDetectFragmentShader, embossFragmentShader, glitchFragmentShader, halftoneFragmentShader, lensFlareFragmentShader, lightLeakFragmentShader, scanlinesFragmentShader, sketchFragmentShader, solarizeFragmentShader, vignetteFragmentShader } from '@/engine/shaders/ops/stylize';
import { curvesFragmentShader, levelsFragmentShader, pointFragmentShader, studioLightFieldFragmentShader } from '@/engine/shaders/ops/tone';
import { readStudioLightField, studioLightFieldBounds, type StudioLightField } from './studioLightField';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Effect Cache Contracts    — Layer, curve, gradient, and 3D LUT cache records share the executor's GPU residency policy.
//   2. Execution Result Contracts — Effect outputs and selection clips define the checked handoff back to the compositor.
//   3. GPU Operation Executor    — Shader dispatch, caches, regional invalidation, LUTs, and framebuffer cleanup share one GL owner.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Effect Cache Contracts ─────────────────────────────────────────────────

interface CachedLayerEffects {
  key: string;
  baseKey?: string;
  nodeHashes?: readonly string[];
  framebuffer: Framebuffer;
  /** Retained VRAM for this entry's framebuffer texture, in bytes. */
  bytes: number;
}

interface PrefixCacheEntry {
  baseKey: string;
  nodeHashes: readonly string[];
  framebuffer: Framebuffer;
  bytes: number;
}


interface LutCacheEntry {
  kind: 'curve' | 'gradient-ramp' | 'floor-shadow';
  key: string;
  texture: Texture;
}

interface Lut3dCacheEntry {
  key: string;
  texture: Texture3D;
}

/** A full-document GL coordinate frame for a pass that renders only a window of the document. */
interface DocumentCoordFrame {
  readonly glOriginX: number;
  readonly glOriginY: number;
  readonly fullWidth: number;
  readonly fullHeight: number;
}

/** Keep optional document-local LUT textures bounded even on long-lived tabs. */
const MAX_3D_LUT_TEXTURES = 16;
const RADIAL_SMOOTH_TAPS = 12;

/** The two passes in which guided filters differ, each a program's cache key and fragment shader. */
interface GuidePasses { readonly pack: readonly [string, string]; readonly coefficients: readonly [string, string] }
const CLARITY_GUIDE: GuidePasses = {
  pack: ['edge-safe-guide-pack', edgeSafeGuidePackFragmentShader],
  coefficients: ['edge-safe-guide-coefficients', edgeSafeGuideCoefficientsFragmentShader],
};
const SMOOTH_SKIN_GUIDE: GuidePasses = {
  pack: ['smooth-skin-pack', smoothSkinPackFragmentShader],
  coefficients: ['smooth-skin-coefficients', smoothSkinCoefficientsFragmentShader],
};

// The compositor flips layer textures on upload, so shader Y starts at the bottom.
function bottomUpY(topDownY: number): number {
  return 1 - topDownY;
}

/**
 * Leases one pool target for a single pass. A pass that faults (a program that
 * will not compile, a lookup texture that will not allocate, a lost context)
 * hands the target back, or the pool counts it in use for the rest of the session.
 */
function leasePass(pool: FboPool, width: number, height: number, draw: (target: Framebuffer) => void): Framebuffer {
  const target = pool.acquire(width, height);
  try {
    draw(target);
  } catch (error) {
    pool.release(target);
    throw error;
  }
  return target;
}

/**
 * Copies into a retained cache framebuffer, reusing `existing` when there is
 * one. A framebuffer created for this copy is destroyed when the copy faults:
 * no cache entry references it yet, so nothing else ever would.
 */
function fillCacheFramebuffer(
  existing: Framebuffer | null | undefined,
  width: number,
  height: number,
  create: () => Framebuffer,
  fill: (target: Framebuffer) => void,
): Framebuffer {
  const target = existing ?? create();
  try {
    if (target.texture.width !== width || target.texture.height !== height) {
      target.setSize(width, height);
    }
    fill(target);
  } catch (error) {
    if (!existing) target.destroy();
    throw error;
  }
  return target;
}

/**
 * Everything a layer's cached effect result depends on apart from the effect
 * stack itself. `head` precedes the stack hash in a cache key and `tail`
 * follows it; joined without a hash they are the stack-independent base key.
 */
function layerEffectKeyParts(
  sourceRevision: number | string,
  source: { readonly width: number; readonly height: number },
  samplingMask: Texture | null,
  frame: DocumentCoordFrame | null | undefined,
  exactSpatialOps: boolean | undefined,
): { head: string; tail: string } {
  const coordKey = frame ? `:doc:${frame.glOriginX},${frame.glOriginY},${frame.fullWidth},${frame.fullHeight}` : '';
  const exactKey = exactSpatialOps ? ':exact' : '';
  const maskKey = samplingMask ? ':mask:' + String(samplingMask.storageMutationGeneration) : '';
  return {
    head: String(sourceRevision) + ':' + String(source.width) + 'x' + String(source.height),
    tail: coordKey + exactKey + maskKey,
  };
}

/** The identity of one enabled node inside a layer's effect stack: any change to it recomputes that node and all above it. */
function effectNodeHash(effect: AdjustmentNode): string {
  return `${effect.id}:${effect.type}:${effect.opacity ?? 1}:${adjustmentAreaKey(effect.area)}:${stableParamHash(effect.params)}`;
}

// ── 2. Execution Result Contracts ───────────────────────────────────────────────

interface PictureSize {
  readonly width: number;
  readonly height: number;
}

export interface EffectResult {
  texture: Texture;
  framebuffer: Framebuffer | null;
}

// ── 3. GPU Operation Executor ─────────────────────────────────────────────────

export class OpExecutor {
  private readonly gl: WebGL2RenderingContext;
  private readonly formats: GLTextureFormats;
  private readonly pool: FboPool;
  private readonly quad: FullscreenQuad;
  readonly programCache: ProgramCache;
  /**
   * Insertion order is recency order: a cache hit re-inserts to mark recency.
   * Under budget pressure `evictLayerCache` sacrifices the *most* recent end —
   * see its doc comment for why that is the right end for this access pattern.
   */
  private readonly layerCache = new Map<string, CachedLayerEffects>();
  /**
   * Single-slot upstream prefix checkpoint for the multi-node effect stack
   * currently being edited, so dragging a downstream parameter never recomputes
   * unchanged upstream nodes.
   */
  private readonly prefixCache = new Map<string, PrefixCacheEntry>();
  /**
   * Single-slot intermediate blur checkpoint for composite spatial ops so
   * dragging non-radius sliders skips recomputing the unchanged Gaussian blur.
   */
  private cachedIntermediateBlur: {
    layerId: string;
    baseKey: string;
    blurKey: string;
    framebuffer: Framebuffer;
  } | null = null;
  /** Quiet window matching `FboPool.IDLE_RETIREMENT_MS` before drag-only FBOs retire. */
  static readonly DRAG_CACHE_IDLE_RETIREMENT_MS = 15_000;
  private dragCacheUseCount = 0;
  private dragCacheIdleSinceMs: number | null = null;
  private dragCacheIdleSinceUses = 0;
  private activeEffectInputContext: {
    layerId: string;
    baseKey: string;
    upstreamHash: string;
  } | null = null;
  private readonly lutCache = new Map<string, LutCacheEntry>();
  /** Per-node Curve/Gradient LUTs are tiny but may be produced by long edit sessions. */
  private static readonly MAX_RETAINED_LUTS = 128;
  private readonly lut3dCache = new Map<string, Lut3dCacheEntry>();
  private lutAssets: DocumentLutAssets = {};
  private readonly areaTextures: AdjustmentAreaTextures;
  /** Optional full-document GL coordinate frame when rendering a windowed Ask draft region. */
  private docCoordFrame: DocumentCoordFrame | null = null;
  /** Reused column-major upload buffer for the optional quad clip homography. */
  private readonly homographyScratch = new Float32Array(9);
  /** Forces full-resolution direct separable FIR kernels for export readbacks. */
  private exactSpatialOps = false;
  private blurPlanSize: PictureSize | null = null;

  constructor(gl: WebGL2RenderingContext, formats: GLTextureFormats, pool: FboPool, quad: FullscreenQuad) {
    this.gl = gl;
    this.formats = formats;
    this.pool = pool;
    this.quad = quad;
    this.areaTextures = new AdjustmentAreaTextures(gl);
    this.programCache = new ProgramCache(gl, fullscreenVertexShader);
  }

  isExactSpatialOps(): boolean {
    return Boolean(this.exactSpatialOps);
  }

  withExactSpatialOps<T>(fn: () => T): T {
    const previous = this.exactSpatialOps;
    this.exactSpatialOps = true;
    try {
      return fn();
    } finally {
      this.exactSpatialOps = previous;
    }
  }

  setDocumentCoordFrame(frame: DocumentCoordFrame | null): void {
    this.docCoordFrame = frame;
  }

  private centerInPassUv(node: AdjustmentNode, width: number, height: number): [number, number] {
    const x = numberParam(node, 'centerX', 0.5);
    const y = bottomUpY(numberParam(node, 'centerY', 0.5));
    const frame = this.docCoordFrame;
    if (!frame) return [x, y];

    // A windowed pass has its own vUv. Keep the center at the same document pixel,
    // including when that pixel is outside the window.
    return [
      (x * frame.fullWidth - frame.glOriginX) / width,
      (y * frame.fullHeight - frame.glOriginY) / height,
    ];
  }

  /**
   * Called by the compositor before each document render, so an area no adjustment uses any more frees its texture.
   */
  keepAdjustmentAreas(document: Pick<Document, 'layers'>): void {
    this.areaTextures.keepOnly(new Set(documentAdjustmentAreaRecords(document).map((record) => record.id)));
  }

  /** True while something drawn since {@link forgetRefusedAreas} lacks an adjustment whose area the card refused. */
  get drewWithoutAnArea(): boolean {
    return this.areaTextures.drewWithout;
  }

  /**
   * True when the graphics card refused an area since the last call. Every cached layer result is then stale: a group's
   * or an adjustment layer's key names the layers below it, not whether their areas were drawn.
   */
  forgetRefusedAreas(): boolean {
    if (!this.areaTextures.takeRefusal()) return false;
    for (const layerId of new Set([...this.layerCache.keys(), ...(this.prefixCache?.keys() ?? [])])) this.markLayerStale(layerId);
    return true;
  }

  /** Called by the compositor for each document render; no global asset registry exists. */
  setDocumentLutAssets(assets: DocumentLutAssets): void {
    this.lutAssets = assets;
    const live = new Set(Object.values(assets).map((asset) => asset.digest));
    for (const [id, entry] of this.lut3dCache) {
      if (!live.has(entry.key)) {
        entry.texture.destroy();
        this.lut3dCache.delete(id);
      }
    }
  }

  cachedLayerIds(): Iterable<string> {
    return this.layerCache.keys();
  }

  peekCachedLayerEffects(
    layerId: string,
    source: Texture,
    effects: AdjustmentNode[],
    sourceRevision: number | string,
    samplingMask: Texture | null = null,
  ): Texture | null {
    const enabled = effects.filter((effect) => effect.enabled && !isNeutralShadowsHighlights(effect));
    if (enabled.length === 0) {
      return source;
    }
    const { head, tail } = layerEffectKeyParts(sourceRevision, source, samplingMask, this.docCoordFrame, this.exactSpatialOps);
    const key = head + ':' + effectsHash(enabled) + tail;
    const cached = this.layerCache.get(layerId);
    return cached && cached.key === key ? cached.framebuffer.texture : null;
  }

  applyLayerEffects(
    layerId: string,
    source: Texture,
    effects: AdjustmentNode[],
    sourceRevision: number | string,
    samplingMask: Texture | null = null,
  ): Texture {
    const enabled = effects.filter((effect) => effect.enabled && !isNeutralShadowsHighlights(effect));

    if (enabled.length === 0) {
      this.invalidateLayer(layerId);
      return source;
    }

    const { head, tail } = layerEffectKeyParts(sourceRevision, source, samplingMask, this.docCoordFrame, this.exactSpatialOps);
    const baseKey = head + tail;
    const key = head + ':' + effectsHash(enabled) + tail;
    const cached = this.layerCache.get(layerId);

    if (cached && cached.key === key) {
      // Re-insert so the Map's insertion order stays LRU order.
      this.layerCache.delete(layerId);
      this.layerCache.set(layerId, cached);
      return cached.framebuffer.texture;
    }

    const nodeHashes = enabled.map(effectNodeHash);
    const bytes = layerEffectCacheEntryBytes(source.width, source.height, this.formats.type !== this.gl.UNSIGNED_BYTE);

    // Keep the upstream prefix checkpoint bounded to the single multi-effect layer being edited.
    if (this.prefixCache) {
      for (const [otherId, otherEntry] of [...this.prefixCache]) {
        if (otherId !== layerId || enabled.length < 2) {
          otherEntry.framebuffer.destroy();
          this.prefixCache.delete(otherId);
        }
      }
    }

    // If a new node was appended onto an already-cached effect stack on this layer, promote the
    // existing cached output directly into `prefixCache` before `cached.framebuffer` is overwritten
    // so even the very first frame of the newly added node skips all upstream nodes.
    if (
      this.prefixCache
      && enabled.length >= 2
      && cached
      && cached.key !== ''
      && cached.baseKey === baseKey
      && cached.nodeHashes
      && cached.nodeHashes.length >= 1
      && cached.nodeHashes.length < enabled.length
      && cached.nodeHashes.every((hash, idx) => hash === nodeHashes[idx])
    ) {
      const prefixFb = fillCacheFramebuffer(
        this.prefixCache.get(layerId)?.framebuffer,
        source.width,
        source.height,
        () => this.createFramebuffer(source.width, source.height),
        (target) => this.copyInto(cached.framebuffer.texture, target),
      );
      this.prefixCache.set(layerId, {
        baseKey,
        nodeHashes: cached.nodeHashes,
        framebuffer: prefixFb,
        bytes,
      });
      this.touchDragCaches?.();
    }

    // Make room *before* the stack runs rather than evicting after the insert.
    // Insert-then-evict peaked one whole entry above the budget, and it
    // destroyed a framebuffer of exactly the shape the incoming entry was about
    // to allocate — 96 MB of alloc+free per effected layer per composite at
    // 4000x3000. `applyEffects` never reads or writes `layerCache`, so the
    // headroom reserved here still holds when the entry lands below.
    const recycled = this.evictLayerCache(layerId, bytes, cached ? null : source);
    let result: EffectResult;
    const previousInputContext = this.activeEffectInputContext;
    this.activeEffectInputContext = { layerId, baseKey, upstreamHash: '' };

    try {
      result = this.prefixCache && enabled.length >= 2
        ? this.applyEffectsWithPrefixCache(
            layerId,
            baseKey,
            nodeHashes,
            bytes,
            source,
            enabled,
            cached,
            samplingMask,
          )
        : this.applyEffects(source, enabled, source.width, source.height, samplingMask);
    } catch (error) {
      // Eviction now precedes the stack, so a throwing pass must not strand the
      // framebuffer it handed back: nothing else references it any more.
      recycled?.destroy();
      throw error;
    } finally {
      this.activeEffectInputContext = previousInputContext ?? null;
    }

    let framebuffer: Framebuffer;

    try {
      framebuffer = this.retainPassResult(result.texture, result.framebuffer, cached?.framebuffer ?? recycled, source.width, source.height);
    } catch (error) {
      // The stack ran but its result never reached the cache. A recycled victim
      // already left the map, and the resident entry may have been resized or
      // half written, so it must miss rather than answer for its old key.
      recycled?.destroy();
      if (cached) {
        cached.key = '';
        cached.baseKey = '';
      }
      throw error;
    }

    this.layerCache.delete(layerId);
    this.layerCache.set(layerId, { key, baseKey, nodeHashes, framebuffer, bytes });

    return framebuffer.texture;
  }

  private applyEffectsWithPrefixCache(
    layerId: string,
    baseKey: string,
    nodeHashes: readonly string[],
    bytes: number,
    source: Texture,
    enabled: AdjustmentNode[],
    previousCached: CachedLayerEffects | undefined,
    samplingMask: Texture | null,
  ): EffectResult {
    if (!this.prefixCache || enabled.length < 2) {
      return this.applyEffects(source, enabled, source.width, source.height, samplingMask);
    }

    const prefixEntry = this.prefixCache.get(layerId);
    if (
      prefixEntry
      && prefixEntry.baseKey === baseKey
      && prefixEntry.nodeHashes.length >= 1
      && prefixEntry.nodeHashes.length < enabled.length
      && prefixEntry.nodeHashes.every((hash, idx) => hash === nodeHashes[idx])
    ) {
      this.touchDragCaches?.();
      const startIdx = prefixEntry.nodeHashes.length;
      if (startIdx < enabled.length - 1) {
        // Extend the prefix checkpoint up to the earliest node that changed relative to the last render.
        let targetPrefixLen = startIdx;
        if (previousCached && previousCached.baseKey === baseKey && previousCached.nodeHashes) {
          let diffIdx = startIdx;
          const limit = Math.min(enabled.length - 1, previousCached.nodeHashes.length);
          while (diffIdx < limit && previousCached.nodeHashes[diffIdx] === nodeHashes[diffIdx]) {
            diffIdx += 1;
          }
          targetPrefixLen = diffIdx;
        }
        if (targetPrefixLen > startIdx) {
          if (this.activeEffectInputContext) {
            this.activeEffectInputContext.upstreamHash = nodeHashes.slice(0, startIdx).join('|');
          }
          const midResult = this.applyEffects(
            prefixEntry.framebuffer.texture,
            enabled.slice(startIdx, targetPrefixLen),
            source.width,
            source.height,
            samplingMask,
          );
          // The extended checkpoint was rendered from the old one, which is no longer read.
          const nextFb = this.retainPassResult(midResult.texture, midResult.framebuffer, prefixEntry.framebuffer, source.width, source.height);
          this.prefixCache.set(layerId, {
            baseKey,
            nodeHashes: nodeHashes.slice(0, targetPrefixLen),
            framebuffer: nextFb,
            bytes,
          });
          this.touchDragCaches?.();
          if (this.activeEffectInputContext) {
            this.activeEffectInputContext.upstreamHash = nodeHashes.slice(0, targetPrefixLen).join('|');
          }
          return this.applyEffects(nextFb.texture, enabled.slice(targetPrefixLen), source.width, source.height, samplingMask);
        }
      }
      if (this.activeEffectInputContext) {
        this.activeEffectInputContext.upstreamHash = nodeHashes.slice(0, startIdx).join('|');
      }
      return this.applyEffects(
        prefixEntry.framebuffer.texture,
        enabled.slice(startIdx),
        source.width,
        source.height,
        samplingMask,
      );
    }

    // Determine how many leading nodes stayed unchanged since the previous render of this layer
    // (defaulting to `enabled.length - 1` so editing the topmost node checkpoints `0 .. length - 2`).
    let splitIdx = enabled.length - 1;
    if (previousCached && previousCached.baseKey === baseKey && previousCached.nodeHashes) {
      let diffIdx = 0;
      const limit = Math.min(enabled.length - 1, previousCached.nodeHashes.length);
      while (diffIdx < limit && previousCached.nodeHashes[diffIdx] === nodeHashes[diffIdx]) {
        diffIdx += 1;
      }
      splitIdx = diffIdx;
    }

    if (splitIdx <= 0) {
      if (this.activeEffectInputContext) {
        this.activeEffectInputContext.upstreamHash = '';
      }
      return this.applyEffects(source, enabled, source.width, source.height, samplingMask);
    }

    if (this.activeEffectInputContext) {
      this.activeEffectInputContext.upstreamHash = '';
    }
    const prefixResult = this.applyEffects(
      source,
      enabled.slice(0, splitIdx),
      source.width,
      source.height,
      samplingMask,
    );
    const prefixFb = this.retainPassResult(prefixResult.texture, prefixResult.framebuffer, prefixEntry?.framebuffer, source.width, source.height);
    this.prefixCache.set(layerId, {
      baseKey,
      nodeHashes: nodeHashes.slice(0, splitIdx),
      framebuffer: prefixFb,
      bytes,
    });
    this.touchDragCaches?.();

    const savedPrefix = this.prefixCache.get(layerId)!;
    if (this.activeEffectInputContext) {
      this.activeEffectInputContext.upstreamHash = nodeHashes.slice(0, splitIdx).join('|');
    }
    return this.applyEffects(
      savedPrefix.framebuffer.texture,
      enabled.slice(splitIdx),
      source.width,
      source.height,
      samplingMask,
    );
  }

  /**
   * Makes a finished pass result the retained framebuffer of a cache slot and
   * consumes the lease. A pool lease of the right size is kept as it is, with
   * no copy: the pool forgets it, and takes the slot's previous framebuffer
   * (`existing`) in exchange, so neither side grows. Copying it instead cost
   * one more full-layer RGBA16F pass per recompute (96 MB written at 4000x3000).
   * A result that is not a lease (the untouched source) is still copied.
   *
   * The pool and `createFramebuffer` build identical storage (same formats,
   * NEAREST, CLAMP_TO_EDGE); keep them identical or this exchange is wrong.
   */
  private retainPassResult(
    texture: Texture,
    lease: Framebuffer | null,
    existing: Framebuffer | null | undefined,
    width: number,
    height: number,
  ): Framebuffer {
    if (lease && lease.texture === texture && texture.width === width && texture.height === height) {
      this.pool.detach(lease);
      if (existing) {
        if (existing.texture.width === width && existing.texture.height === height) {
          this.pool.adopt(existing);
        } else {
          existing.destroy();
        }
      }
      return lease;
    }

    try {
      return fillCacheFramebuffer(
        existing,
        width,
        height,
        () => this.createFramebuffer(width, height),
        (target) => this.copyInto(texture, target),
      );
    } finally {
      if (lease) this.pool.release(lease);
    }
  }

  /**
   * Retained VRAM currently held by the effected-layer cache, in bytes. Summed
   * on demand rather than tracked incrementally so every existing invalidation
   * path stays correct without bookkeeping of its own.
   */
  layerCacheRetainedBytes(): number {
    let bytes = 0;

    for (const entry of this.layerCache.values()) {
      bytes += entry.bytes;
    }

    return bytes;
  }

  prefixCacheRetainedBytes(): number {
    if (!this.prefixCache) {
      return 0;
    }

    let bytes = 0;
    for (const entry of this.prefixCache.values()) {
      bytes += entry.bytes;
    }
    return bytes;
  }

  intermediateBlurRetainedBytes(): number {
    const cached = this.cachedIntermediateBlur;
    if (!cached) {
      return 0;
    }
    const { width, height } = cached.framebuffer.texture;
    return layerEffectCacheEntryBytes(width, height, this.formats.type !== this.gl.UNSIGNED_BYTE);
  }

  private hasDragCaches(): boolean {
    return ((this.prefixCache?.size ?? 0) > 0) || Boolean(this.cachedIntermediateBlur);
  }

  private touchDragCaches(): void {
    this.dragCacheUseCount = (this.dragCacheUseCount ?? 0) + 1;
    this.dragCacheIdleSinceMs = null;
  }

  /**
   * Destroys drag-only checkpoints (`prefixCache` and `cachedIntermediateBlur`)
   * once slider interaction has been quiet for {@link DRAG_CACHE_IDLE_RETIREMENT_MS},
   * leaving `layerCache` warm for normal compositing.
   */
  retireIdleDragCaches(nowMs: number): void {
    if (!this.hasDragCaches()) {
      this.dragCacheIdleSinceMs = null;
      return;
    }
    if (!Number.isFinite(nowMs)) {
      return;
    }
    const uses = this.dragCacheUseCount ?? 0;
    if (
      this.dragCacheIdleSinceMs === null
      || this.dragCacheIdleSinceMs === undefined
      || this.dragCacheIdleSinceUses !== uses
    ) {
      this.dragCacheIdleSinceMs = nowMs;
      this.dragCacheIdleSinceUses = uses;
      return;
    }
    if (nowMs - this.dragCacheIdleSinceMs < OpExecutor.DRAG_CACHE_IDLE_RETIREMENT_MS) {
      return;
    }
    if (this.cachedIntermediateBlur) {
      this.cachedIntermediateBlur.framebuffer.destroy();
      this.cachedIntermediateBlur = null;
    }
    if (this.prefixCache) {
      for (const prefix of this.prefixCache.values()) {
        prefix.framebuffer.destroy();
      }
      this.prefixCache.clear();
    }
    this.dragCacheIdleSinceMs = null;
    this.dragCacheIdleSinceUses = uses;
  }

  /** Milliseconds until {@link retireIdleDragCaches} can free drag checkpoints, or `null` when none are held. */
  nextIdleDragCacheDelayMs(nowMs: number): number | null {
    if (!this.hasDragCaches()) {
      return null;
    }
    const uses = this.dragCacheUseCount ?? 0;
    if (
      this.dragCacheIdleSinceMs === null
      || this.dragCacheIdleSinceMs === undefined
      || this.dragCacheIdleSinceUses !== uses
    ) {
      return OpExecutor.DRAG_CACHE_IDLE_RETIREMENT_MS;
    }
    return Math.max(0, OpExecutor.DRAG_CACHE_IDLE_RETIREMENT_MS - (nowMs - this.dragCacheIdleSinceMs));
  }

  /**
   * Frees cached entries until an incoming entry of `incomingBytes` fits inside
   * the byte budget, and returns a framebuffer the caller may reuse for it
   * instead of allocating a fresh one (`null` when nothing reusable was freed).
   *
   * `keepLayerId` is the layer being recomputed: its entry is never freed —
   * either its texture is the one the caller is about to return, or it is the
   * resident stale framebuffer `applyLayerEffects` overwrites in place — so its
   * current bytes are discounted from the projection instead of counted twice.
   * Every other entry's texture was already consumed by the layer that produced
   * it earlier in this frame.
   *
   * **Victims are taken most-recently-used first.** The compositor's access
   * pattern is a fixed-order scan of the layer list (`renderLayerSequence`)
   * repeated once per composite, and LRU is the provable worst case for a
   * cyclic scan larger than the cache: with three 96 MB effected layers against
   * the 256 MiB budget (capacity two), LRU settles into a fixed point where the
   * entry it frees is always the one needed next, so every composite misses on
   * every layer forever. Under a repeating scan the most recently used entry is
   * the one needed furthest in the future, which makes freeing it the
   * Belady-optimal choice; the same three layers then hold a 50% hit rate. Only
   * the sacrificed end changes — the hit path still re-inserts, so insertion
   * order keeps meaning "recency", and an entry never touched this frame is
   * still preferred over one that was.
   */
  private evictLayerCache(
    keepLayerId: string,
    incomingBytes: number,
    recycleSize: { readonly width: number; readonly height: number } | null,
  ): Framebuffer | null {
    let bytes = this.layerCacheRetainedBytes() - (this.layerCache.get(keepLayerId)?.bytes ?? 0) + incomingBytes;

    if (bytes <= LAYER_EFFECT_CACHE_BUDGET_BYTES) {
      return null;
    }

    let recycled: Framebuffer | null = null;

    // Iterating a copy: the loop deletes from the Map it walks.
    for (const [layerId, entry] of [...this.layerCache].reverse()) {
      if (bytes <= LAYER_EFFECT_CACHE_BUDGET_BYTES) {
        break;
      }

      // Reversing visits the keep entry first, so the skip has to stay ahead of
      // the destroy: that texture is live.
      if (layerId === keepLayerId) {
        continue;
      }

      this.layerCache.delete(layerId);
      bytes -= entry.bytes;

      // Only an exact dimension match is free. A mismatched framebuffer would
      // need `setSize`, which reallocates the texture storage anyway, so those
      // victims are destroyed exactly as before.
      if (
        recycled === null &&
        recycleSize !== null &&
        entry.framebuffer.texture.width === recycleSize.width &&
        entry.framebuffer.texture.height === recycleSize.height
      ) {
        recycled = entry.framebuffer;
        continue;
      }

      entry.framebuffer.destroy();
    }

    return recycled;
  }

  applyEffects(source: Texture, effects: AdjustmentNode[], width: number, height: number, samplingMask: Texture | null = null): EffectResult {
    let current = source;
    let owned: Framebuffer | null = null;
    const ctx = this.activeEffectInputContext ?? null;
    let upstreamHash = ctx ? ctx.upstreamHash : '';

    // `pending` is the current node's pool framebuffer until it becomes `owned`; a faulting pass
    // must hand both back, or the pool counts them in use for the rest of the session.
    let pending: Framebuffer | null = null;

    try {
      for (const effect of effects) {
        // An area whose coverage is lost, or whose texture the graphics card refused, leaves the picture alone; it must never widen to the whole layer.
        const area = effect.enabled && effect.area ? this.areaTextures.clip(effect.area) : null;
        if (!effect.enabled || (effect.area && !area)) {
          continue;
        }
        if (ctx) {
          ctx.upstreamHash = upstreamHash;
        }

        const opacity = Math.min(1, Math.max(0, effect.opacity ?? 1));
        pending = samplingMask && effect.type === 'gaussian-blur' && effect.params.subjectSafeMask === true
          ? this.applyMaskedGaussianBlur(current, samplingMask, width, height, numberParam(effect, 'stdDevX', 1.5), numberParam(effect, 'stdDevY', 1.5))
          : samplingMask && effect.type === 'color-fill' && effect.params.subjectSafeMask === true
            ? this.applyMaskedColorFill(effect, current, samplingMask, width, height)
            : this.applyNode(effect, current, width, height);

        if (opacity < 1) {
          const faded = this.mixTextures(current, pending.texture, width, height, opacity);
          this.pool.release(pending);
          pending = faded;
        }

        if (area) {
          const clipped = this.applyAreaClip(current, pending.texture, width, height, area.texture, area.map);
          this.pool.release(pending);
          pending = clipped;
        }

        if (owned) {
          this.pool.release(owned);
        }

        owned = pending;
        pending = null;
        current = owned.texture;
        if (ctx) {
          const effectHash = effectNodeHash(effect);
          upstreamHash = upstreamHash ? `${upstreamHash}|${effectHash}` : effectHash;
          ctx.upstreamHash = upstreamHash;
        }
      }
    } catch (error) {
      if (pending) this.pool.release(pending);
      if (owned) this.pool.release(owned);
      throw error;
    }

    return { texture: current, framebuffer: owned };
  }

  release(result: EffectResult): void {
    if (result.framebuffer) {
      this.pool.release(result.framebuffer);
    }
  }

  /**
   * Deliberately narrow public primitive for reviewed Regional Blur. This is
   * not a general mask/effect API: sigma and the 53-tap FIR kernel are fixed
   * by the guarded workflow contract.
   */
  applyFixedRegionalGaussianBlur(
    source: Texture,
    reviewedMask: Texture,
    documentSize: readonly [number, number],
    layerOffset: readonly [number, number],
    layerSize: readonly [number, number],
    layerRotation: number,
    invertStoredMask = false,
  ): Framebuffer {
    let blurred: Framebuffer | null = null;
    let target: Framebuffer | null = null;
    try {
      blurred = this.applyGaussianBlurDirect(source, source.width, source.height, 8, 8, true, true);
      target = this.pool.acquire(source.width, source.height);
      const program = this.program('reviewed-regional-gaussian-blur-v1', regionalGaussianBlurMixFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      blurred.texture.bind(1);
      reviewedMask.bind(2);
      program.setUniform('uOriginal', { kind: 'sampler2D', value: 0 });
      program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
      program.setUniform('uMask', { kind: 'sampler2D', value: 2 });
      program.setUniform('uInvertMask', { kind: 'int', value: invertStoredMask ? 1 : 0 });
      program.setUniform('uSourceSize', [source.width, source.height]);
      program.setUniform('uDocumentSize', documentSize);
      program.setUniform('uLayerOffset', layerOffset);
      program.setUniform('uLayerSize', layerSize);
      program.setUniform('uLayerRotation', layerRotation);
      this.quad.drawFullscreen(program);
      return target;
    } catch (error) {
      if (target) this.pool.release(target);
      throw error;
    } finally {
      if (blurred) this.pool.release(blurred);
    }
  }

  /**
   * Frees a layer's cached effect result. Use only when the layer's GPU
   * resources are genuinely going away (layer disposed, effect stack emptied,
   * context teardown) — a plain content edit wants `markLayerStale`.
   */
  invalidateLayer(layerId: string): void {
    if (this.cachedIntermediateBlur?.layerId === layerId) {
      this.cachedIntermediateBlur.framebuffer.destroy();
      this.cachedIntermediateBlur = null;
    }

    const prefix = this.prefixCache?.get(layerId);
    if (prefix) {
      prefix.framebuffer.destroy();
      this.prefixCache.delete(layerId);
    }

    const cached = this.layerCache.get(layerId);

    if (!cached) {
      return;
    }

    cached.framebuffer.destroy();
    this.layerCache.delete(layerId);
  }

  /**
   * Marks a layer's cached effect result stale *without* freeing its
   * framebuffer. Every paint/clone/smudge/liquify dab bumps the layer's source
   * revision, and freeing here made each pointermove destroy and reallocate a
   * full-layer RGBA16F FBO (~96 MB of alloc+free per frame at 4000x3000) for a
   * texture `applyLayerEffects` immediately reallocates at the same size.
   *
   * `''` is a safe miss sentinel: every real key is
   * `<revision>:<w>x<h>:<effectsHash><selectionKey>` and therefore always
   * contains at least one `:`, so it can never compare equal to `''`. The next
   * `applyLayerEffects` misses, reuses the retained framebuffer (resizing it via
   * `setSize` if the source dimensions moved), and overwrites it in place.
   */
  markLayerStale(layerId: string): void {
    if (this.cachedIntermediateBlur?.layerId === layerId) {
      this.cachedIntermediateBlur.baseKey = '';
      this.cachedIntermediateBlur.blurKey = '';
    }

    const prefix = this.prefixCache?.get(layerId);
    if (prefix) {
      prefix.baseKey = '';
    }

    const cached = this.layerCache.get(layerId);

    if (!cached) {
      return;
    }

    cached.key = '';
    cached.baseKey = '';
  }

  invalidateEffectCache(nodeId: string): void {
    const cached = this.lutCache.get(nodeId);

    if (!cached) {
      return;
    }

    cached.texture.destroy();
    this.lutCache.delete(nodeId);
  }

  invalidateEffectCaches(nodeIds: Iterable<string>): void {
    for (const nodeId of nodeIds) {
      this.invalidateEffectCache(nodeId);
    }
  }

  invalidateAll(): void {
    if (this.cachedIntermediateBlur) {
      this.cachedIntermediateBlur.framebuffer.destroy();
      this.cachedIntermediateBlur = null;
    }

    if (this.prefixCache) {
      for (const prefix of this.prefixCache.values()) {
        prefix.framebuffer.destroy();
      }
      this.prefixCache.clear();
    }
    this.dragCacheIdleSinceMs = null;

    for (const cached of this.layerCache.values()) {
      cached.framebuffer.destroy();
    }

    this.layerCache.clear();
  }

  /** Frees cached layer results and curve and colour lookup textures; compiled programs stay for the next document. */
  releaseDocumentResources(): void {
    this.invalidateAll();

    for (const entry of this.lutCache.values()) {
      entry.texture.destroy();
    }

    this.lutCache.clear();

    for (const entry of this.lut3dCache.values()) {
      entry.texture.destroy();
    }
    this.lut3dCache.clear();
    this.areaTextures.dispose();
  }

  dispose(): void {
    this.releaseDocumentResources();
    this.programCache.clear();
  }

  private applyNode(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    switch (node.type) {
      case 'brightness-contrast':
        return this.applyPoint(node, source, width, height, 0);
      case 'exposure': {
        const field = readStudioLightField(node.params.studioLightField);
        return field ? this.applyStudioLightField(node, source, width, height, field) : this.applyPoint(node, source, width, height, 1);
      }
      case 'threshold':
        return this.applyPoint(node, source, width, height, 2);
      case 'invert-perceptual':
        return this.applyPoint(node, source, width, height, 3);
      case 'invert-linear':
        return this.applyPoint(node, source, width, height, 4);
      case 'desaturate':
        return this.applyPoint(node, source, width, height, 5);
      case 'posterize':
        return this.applyPoint(node, source, width, height, 6);
      case 'noise-rgb':
        return this.applyPoint(node, source, width, height, 7);
      case 'noise-hsv':
        return this.applyPoint(node, source, width, height, 8);
      case 'spread':
        return this.applySpread(node, source, width, height);
      case 'levels':
        return this.applyLevels(node, source, width, height);
      case 'curves':
        return this.applyCurves(node, source, width, height);
      case 'hue-saturation':
        return this.applyHueSaturation(node, source, width, height);
      case 'color-balance':
        return this.applyColorBalance(node, source, width, height);
      case 'selective-color':
        return this.applySelectiveColor(node, source, width, height);
      case 'gaussian-blur':
        return this.applyGaussianBlur(source, width, height, numberParam(node, 'stdDevX', 1.5), numberParam(node, 'stdDevY', 1.5));
      case 'unsharp-mask':
        return this.applyUnsharp(source, width, height, numberParam(node, 'stdDev', 3), numberParam(node, 'scale', 0.5), numberParam(node, 'threshold', 0));
      case 'sharpen':
        if (usesEdgeSafeDetail(node.type, node.params)) {
          return this.applyEdgeSafeDetail(source, width, height, numberParam(node, 'stdDev', 0.75), numberParam(node, 'scale', 0.6), numberParam(node, 'threshold', 0), false);
        }
        return this.applyUnsharp(source, width, height, numberParam(node, 'stdDev', 0.75), numberParam(node, 'scale', 0.6), numberParam(node, 'threshold', 0));
      case 'pixelize':
        return this.applyPixelize(node, source, width, height);
      case 'vibrance':
        return this.applyVibrance(node, source, width, height);
      case 'color-temperature':
        return this.applyColorTemperature(node, source, width, height);
      case 'black-white':
        return this.applyBlackWhite(node, source, width, height);
      case 'channel-mixer':
        return this.applyChannelMixer(node, source, width, height);
      case 'solarize':
        return this.applySolarize(node, source, width, height);
      case 'box-blur':
        return this.applyBoxBlur(source, width, height, numberParam(node, 'radiusX', 4), numberParam(node, 'radiusY', 4));
      case 'motion-blur':
        return this.applyMotionBlur(source, width, height, numberParam(node, 'distance', 20), numberParam(node, 'angle', 0), usesSmoothBlurTaps(node.type, node.params));
      case 'radial-blur':
        return this.applyRadialBlur(node, source, width, height);
      case 'vignette':
        return this.applyVignette(node, source, width, height);
      case 'emboss':
        return this.applyEmboss(node, source, width, height);
      case 'edge-detect':
        return this.applyEdgeDetect(node, source, width, height);
      case 'glow':
        return this.applyGlow(node, source, width, height);
      case 'halftone':
        return this.applyHalftone(node, source, width, height);
      case 'twirl':
        return this.applyDistort(node, source, width, height, 'twirl', twirlFragmentShader);
      case 'ripple':
        return this.applyDistort(node, source, width, height, 'ripple', rippleFragmentShader);
      case 'waves':
        return this.applyDistort(node, source, width, height, 'waves', wavesFragmentShader);
      case 'pinch':
        return this.applyDistort(node, source, width, height, 'pinch', pinchFragmentShader);
      case 'lens-distortion':
        return this.applyDistort(node, source, width, height, 'lens-distortion', lensDistortionFragmentShader);
      case 'lens-correction':
        return this.applyLensCorrection(node, source, width, height);
      case 'polar-coords':
        return this.applyDistort(node, source, width, height, 'polar-coords', polarFragmentShader);
      case 'gradient-map':
        return this.applyGradientMap(node, source, width, height);
      case '3d-lut':
        return this.apply3dLut(node, source, width, height);
      case 'tritone':
        return this.applyTritone(node, source, width, height);
      case 'sepia':
        return this.applySepia(node, source, width, height);
      case 'photo-filter':
        return this.applyPhotoFilter(node, source, width, height);
      case 'color-fill':
        return this.applyColorFill(node, source, width, height);
      case 'shadows-highlights':
        return this.applyShadowsHighlights(node, source, width, height);
      case 'clarity':
        if (usesEdgeSafeDetail(node.type, node.params)) {
          return this.applyEdgeSafeDetail(source, width, height, clarityGuideSigma(numberParam(node, 'radius', 40)), numberParam(node, 'amount', 0.3), 0, true);
        }
        return this.applyClarity(node, source, width, height);
      case 'smooth-skin':
        return this.applySmoothSkin(node, source, width, height);
      case 'split-toning':
        return this.applySplitToning(node, source, width, height);
      case 'chromatic-aberration':
        return this.applyChromaticAberration(node, source, width, height);
      case 'film-grain':
        return this.applyFilmGrain(node, source, width, height);
      case 'kaleidoscope':
        return this.applyKaleidoscope(node, source, width, height);
      case 'oil-paint':
        return this.applyOilPaint(node, source, width, height);
      case 'tilt-shift':
        return this.applyTiltShift(node, source, width, height);
      case 'scanlines':
        return this.applyScanlines(node, source, width, height);
      case 'high-pass':
        return this.applyHighPass(node, source, width, height);
      case 'comic':
        return this.applyComic(node, source, width, height);
      case 'sketch':
        return this.applySketch(node, source, width, height);
      case 'dither':
        return this.applyDither(node, source, width, height);
      case 'lens-flare':
        return this.applyLensFlare(node, source, width, height);
      case 'light-leak':
        return this.applyLightLeak(node, source, width, height);
      case 'clouds':
        return this.applyClouds(node, source, width, height);
      case 'glitch':
        return this.applyGlitch(node, source, width, height);
      default: {
        // Exhaustiveness guard: adding a new AdjustmentOpType without a case above makes
        // this assignment fail to compile, so a half-wired op that "applies" but renders
        // nothing is a build error rather than a silent identity no-op. The copyToTemp
        // fallback remains as a runtime safety net for forward-compat data.
        const unhandled: never = node.type;
        void unhandled;

        return this.copyToTemp(source, width, height);
      }
    }
  }

  private applyStudioLightField(node: AdjustmentNode, source: Texture, width: number, height: number, field: StudioLightField): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('studio-light-field', studioLightFieldFragmentShader);
      const frame = this.docCoordFrame;
      const black = numberParam(node, 'blackLevel', 0);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uGlOrigin', frame ? [frame.glOriginX, frame.glOriginY] : [0, 0]);
      program.setUniform('uDocSize', frame ? [frame.fullWidth, frame.fullHeight] : [width, height]);
      program.setUniform('uBounds', studioLightFieldBounds(node.params.studioLightFieldBounds));
      program.setUniform('uCentre', [field[0], field[1], field[2]]);
      program.setUniform('uHorizontal', [field[3], field[4], field[5]]);
      program.setUniform('uVertical', [field[6], field[7], field[8]]);
      program.setUniform('uBlack', black);
      program.setUniform('uExposureGain', 1 / Math.max(2 ** -numberParam(node, 'exposure', 0) - black, 1e-6));
      this.quad.drawFullscreen(program);
    });
  }

  private applyPoint(node: AdjustmentNode, source: Texture, width: number, height: number, op: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('point', pointFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uOp', { kind: 'int', value: op });
      program.setUniform('uBrightness', numberParam(node, 'brightness', 0));
      program.setUniform('uContrast', numberParam(node, 'contrast', 0));
      program.setUniform('uBlackLevel', numberParam(node, 'blackLevel', 0));
      program.setUniform('uExposure', numberParam(node, 'exposure', 0));
      program.setUniform('uLow', numberParam(node, 'low', 0.5));
      program.setUniform('uHigh', numberParam(node, 'high', 1));
      program.setUniform('uLevels', numberParam(node, 'levels', 8));
      program.setUniform('uMode', { kind: 'int', value: desaturateMode(node.params.mode) });
      program.setUniform('uSeed', numberParam(node, 'seed', 0));
      program.setUniform('uHueDistance', numberParam(node, 'hueDistance', 3));
      program.setUniform('uSaturationDistance', numberParam(node, 'saturationDistance', 0.04));
      program.setUniform('uValueDistance', numberParam(node, 'valueDistance', 0.04));
      program.setUniform('uHoldness', numberParam(node, 'holdness', 2));
      program.setUniform('uAmounts', [
        numberParam(node, 'red', 0.2),
        numberParam(node, 'green', 0.2),
        numberParam(node, 'blue', 0.2),
        numberParam(node, 'alpha', 0),
      ]);
      program.setUniform('uFlags', [
        booleanParam(node, 'gaussian', true) ? 1 : 0,
        booleanParam(node, 'independent', true) ? 1 : 0,
        booleanParam(node, 'correlated', false) ? 1 : 0,
        booleanParam(node, 'linear', true) ? 1 : 0,
      ]);
      this.quad.drawFullscreen(program);
    });
  }

  private applyLevels(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const levels = levelsParam(node.params.levels);
      const values = new Float32Array(25);
      const clampIn = new Float32Array(5);
      const clampOut = new Float32Array(5);
      const channels = ['value', 'red', 'green', 'blue', 'alpha'] as const;

      channels.forEach((channel, index) => {
        const level = levels[channel];
        const offset = index * 5;
        values[offset] = level.lowInput;
        values[offset + 1] = level.highInput;
        values[offset + 2] = 1 / Math.max(level.gamma, 1e-6);
        values[offset + 3] = level.lowOutput;
        values[offset + 4] = level.highOutput;
        clampIn[index] = level.clampInput ? 1 : 0;
        clampOut[index] = level.clampOutput ? 1 : 0;
      });

      target.bind();
      const program = this.program('levels', levelsFragmentShader);
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uPerceptual', { kind: 'int', value: stringParam(node, 'space', 'perceptual') === 'linear' ? 0 : 1 });
      program.setUniform('uLevels', { kind: 'floatArray', value: values });
      program.setUniform('uClampIn', { kind: 'floatArray', value: clampIn });
      program.setUniform('uClampOut', { kind: 'floatArray', value: clampOut });
      this.quad.drawFullscreen(program);
    });
  }

  private applyCurves(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const lut = this.curveLut(node);
      target.bind();
      const program = this.program('curves', curvesFragmentShader);
      program.use();
      source.bind(0);
      lut.bind(1);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uCurveLut', { kind: 'sampler2D', value: 1 });
      program.setUniform('uPerceptual', { kind: 'int', value: stringParam(node, 'space', 'perceptual') === 'linear' ? 0 : 1 });
      this.quad.drawFullscreen(program);
    });
  }

  private applyHueSaturation(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      target.bind();
      const program = this.program('hue-saturation', hueSaturationFragmentShader);
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uHue', { kind: 'floatArray', value: floatArrayParam(node, 'hue', 7) });
      program.setUniform('uSaturation', { kind: 'floatArray', value: floatArrayParam(node, 'saturation', 7) });
      program.setUniform('uLightness', { kind: 'floatArray', value: floatArrayParam(node, 'lightness', 7) });
      program.setUniform('uOverlap', numberParam(node, 'overlap', 0));
      this.quad.drawFullscreen(program);
    });
  }

  private applyColorBalance(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      target.bind();
      const program = this.program('color-balance', colorBalanceFragmentShader);
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uCyanRed', tuple3Param(node, 'cyanRed'));
      program.setUniform('uMagentaGreen', tuple3Param(node, 'magentaGreen'));
      program.setUniform('uYellowBlue', tuple3Param(node, 'yellowBlue'));
      program.setUniform('uPreserveLuminosity', { kind: 'int', value: booleanParam(node, 'preserveLuminosity', true) ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  private applySelectiveColor(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      target.bind();
      // Stored nodes without the hidden setting keep the older shader, byte for byte.
      const program = usesChannelBoundSelectiveColor(node.params)
        ? this.program('selective-color-channel-bound', selectiveColorChannelBoundFragmentShader)
        : this.program('selective-color', selectiveColorFragmentShader);
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uCyan', { kind: 'floatArray', value: floatArrayParam(node, 'cyan', 9) });
      program.setUniform('uMagenta', { kind: 'floatArray', value: floatArrayParam(node, 'magenta', 9) });
      program.setUniform('uYellow', { kind: 'floatArray', value: floatArrayParam(node, 'yellow', 9) });
      program.setUniform('uBlack', { kind: 'floatArray', value: floatArrayParam(node, 'black', 9) });
      program.setUniform('uRelative', { kind: 'int', value: stringParam(node, 'mode', 'relative') === 'absolute' ? 0 : 1 });
      this.quad.drawFullscreen(program);
    });
  }

  /** `within` is the picture that `source` is a part of; the export picks its blur by the size of that one. */
  blurTexture(source: Texture, width: number, height: number, sigma: number, within?: PictureSize): Framebuffer {
    return this.withBlursPlannedFor(within ?? null, () => this.applyGaussianBlur(source, width, height, sigma, sigma));
  }

  /** While `run` draws a part of a larger picture, the export picks each blur as it does for all of `picture`. */
  withBlursPlannedFor<T>(picture: PictureSize | null, run: () => T): T {
    const before = this.blurPlanSize;
    this.blurPlanSize = picture;
    try {
      return run();
    } finally {
      this.blurPlanSize = before;
    }
  }

  private applyMaskedGaussianBlur(source: Texture, mask: Texture, width: number, height: number, sigmaX: number, sigmaY: number): Framebuffer {
    let input: Framebuffer | null = null;
    let transparency: Framebuffer | null = null;
    let color: Framebuffer | null = null;
    let blurredTransparency: Framebuffer | null = null;
    let result: Framebuffer | null = null;
    try {
      input = this.pool.acquire(width, height);
      transparency = this.pool.acquire(width, height);
      const prepare = this.program('subject-safe-blur-input', maskedBlurInputFragmentShader);
      for (const [target, mode] of [[input, 0], [transparency, 2]] as const) {
        target.bind(); prepare.use(); source.bind(0); mask.bind(1);
        prepare.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        prepare.setUniform('uMask', { kind: 'sampler2D', value: 1 });
        prepare.setUniform('uWeights', { kind: 'int', value: mode });
        this.quad.drawFullscreen(prepare);
      }
      color = this.applyGaussianBlur(input.texture, width, height, sigmaX, sigmaY);
      this.pool.release(input); input = null;
      blurredTransparency = this.applyGaussianBlur(transparency.texture, width, height, sigmaX, sigmaY);
      this.pool.release(transparency); transparency = null;
      result = this.pool.acquire(width, height);
      const resolve = this.program('subject-safe-blur-resolve', maskedBlurResolveFragmentShader);
      result.bind(); resolve.use(); source.bind(0); color.texture.bind(1); blurredTransparency.texture.bind(2);
      resolve.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      resolve.setUniform('uColor', { kind: 'sampler2D', value: 1 });
      resolve.setUniform('uCoverage', { kind: 'sampler2D', value: 2 });
      this.quad.drawFullscreen(resolve);
      return result;
    } catch (error) {
      if (result) this.pool.release(result);
      throw error;
    } finally {
      if (blurredTransparency) this.pool.release(blurredTransparency);
      if (color) this.pool.release(color);
      if (transparency) this.pool.release(transparency);
      if (input) this.pool.release(input);
    }
  }

  private applyGaussianBlur(source: Texture, width: number, height: number, sigmaX: number, sigmaY: number): Framebuffer {
    const xSigma = Math.max(0, sigmaX);
    const ySigma = Math.max(0, sigmaY);

    if (xSigma <= 1e-6 && ySigma <= 1e-6) {
      return this.copyToTemp(source, width, height);
    }

    const planned = this.blurPlanSize ?? { width, height };
    if (this.exactSpatialOps && exactGaussianDirectFits(planned.width, planned.height, gaussianHalfUnbounded(xSigma), gaussianHalfUnbounded(ySigma))) {
      return this.applyGaussianBlurDirect(source, width, height, xSigma, ySigma, true, true, true);
    }

    // Sigma <= GAUSSIAN_DIRECT_SIGMA_MAX runs the direct separable FIR path; larger radii step
    // through the variance-compensated border-padded pyramid (matching exact within 1/255).
    const plan = gaussianPyramidPlan(xSigma, ySigma, width, height);

    if (plan.levels === 0) {
      return this.applyGaussianBlurDirect(source, width, height, xSigma, ySigma, true, true, false);
    }

    return this.applyGaussianBlurPyramid(source, plan);
  }

  // Separable FIR Gaussian (two 1D passes). `premultiplyInput` / `unpremultiplyOutput` bracket the
  // whole two-pass run so alpha is premultiplied once on entry and un-premultiplied once on exit;
  // the pyramid path threads them through (false/false) to stay premultiplied across levels.
  private applyGaussianBlurDirect(
    source: Texture,
    width: number,
    height: number,
    sigmaX: number,
    sigmaY: number,
    premultiplyInput: boolean,
    unpremultiplyOutput: boolean,
    unboundedKernel = false,
  ): Framebuffer {
    const xSigma = Math.max(0, sigmaX);
    const ySigma = Math.max(0, sigmaY);

    let current: Texture = source;
    let owned: Framebuffer | null = null;

    try {
      if (xSigma > 1e-6) {
        const lastPass = ySigma <= 1e-6;
        owned = this.applyGaussianPass(current, width, height, xSigma, [1, 0], premultiplyInput, lastPass && unpremultiplyOutput, unboundedKernel);
        current = owned.texture;
      }

      if (ySigma > 1e-6) {
        const firstPass = owned === null;
        const pass = this.applyGaussianPass(current, width, height, ySigma, [0, 1], firstPass && premultiplyInput, unpremultiplyOutput, unboundedKernel);

        if (owned) {
          this.pool.release(owned);
        }

        owned = pass;
      }

      return owned ?? this.copyToTemp(source, width, height);
    } catch (error) {
      if (owned) this.pool.release(owned);
      throw error;
    }
  }

  // Large-sigma path: downsample by powers of two (per axis) until the residual sigma fits the FIR
  // cap, blur there, then bilinear-upsample back. Stays in premultiplied space across every level
  // (premultiply on the first downsample, un-premultiply on the final upsample) so transparent
  // pixels never bleed dark fringes — matching the direct path's alpha handling.
  private applyGaussianBlurPyramid(source: Texture, plan: ReturnType<typeof gaussianPyramidPlan>): Framebuffer {
    const { levels, dims, residualSigmaX, residualSigmaY } = plan;

    let current: Texture = source;
    const downs: Framebuffer[] = [];

    let result: Framebuffer | null = null;
    let up: Framebuffer | null = null;
    let downsReleased = false;
    try {
      for (let level = 0; level < levels; level += 1) {
        const src = dims[level];
        const dst = dims[level + 1];
        const fb = this.applyDownsample(current, src.width, src.height, dst.width, dst.height, level === 0);
        downs.push(fb);
        current = fb.texture;
      }

      const small = dims[levels];
      up = this.applyGaussianBlurDirect(current, small.width, small.height, residualSigmaX, residualSigmaY, false, false);
      for (const fb of downs) this.pool.release(fb);
      downsReleased = true;
      for (let level = levels - 1; level >= 0; level -= 1) {
        const src = dims[level + 1];
        const dst = dims[level];
        const fb = this.applyUpsample(up.texture, src.width, src.height, dst.width, dst.height, level === 0);
        this.pool.release(up);
        up = fb;
      }
      result = up;
      return result;
    } finally {
      if (!downsReleased) for (const fb of downs) this.pool.release(fb);
      // A failure after the direct blur but before its ownership transfers to
      // the returned result must not strand it in-use.
      if (up && up !== result) this.pool.release(up);
    }
  }

  private applyDownsample(
    source: Texture,
    srcWidth: number,
    srcHeight: number,
    dstWidth: number,
    dstHeight: number,
    premultiply: boolean,
  ): Framebuffer {
    return leasePass(this.pool, dstWidth, dstHeight, (target) => {
      const program = this.program('gaussian-downsample', downsampleFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uSrcSize', [srcWidth, srcHeight]);
      program.setUniform('uReduceX', { kind: 'int', value: dstWidth < srcWidth ? 1 : 0 });
      program.setUniform('uReduceY', { kind: 'int', value: dstHeight < srcHeight ? 1 : 0 });
      program.setUniform('uPremultiply', { kind: 'int', value: premultiply ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  private applyUpsample(
    source: Texture,
    srcWidth: number,
    srcHeight: number,
    dstWidth: number,
    dstHeight: number,
    unpremultiply: boolean,
  ): Framebuffer {
    return leasePass(this.pool, dstWidth, dstHeight, (target) => {
      const program = this.program('gaussian-upsample', upsampleFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uSrcSize', [srcWidth, srcHeight]);
      program.setUniform('uExpandX', { kind: 'int', value: dstWidth > srcWidth ? 1 : 0 });
      program.setUniform('uExpandY', { kind: 'int', value: dstHeight > srcHeight ? 1 : 0 });
      program.setUniform('uUnpremultiply', { kind: 'int', value: unpremultiply ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  private applyGaussianPass(
    source: Texture,
    width: number,
    height: number,
    sigma: number,
    dir: readonly [number, number],
    premultiplyInput: boolean,
    unpremultiplyOutput: boolean,
    unboundedKernel = false,
  ): Framebuffer {
    const half = unboundedKernel ? gaussianHalfUnbounded(sigma) : gaussianHalf(sigma);
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('gaussian-pass', gaussianFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uDir', dir);
      program.setUniform('uSigma', sigma);
      program.setUniform('uHalf', { kind: 'int', value: half });
      program.setUniform('uPremultiplyInput', { kind: 'int', value: premultiplyInput ? 1 : 0 });
      program.setUniform('uUnpremultiplyOutput', { kind: 'int', value: unpremultiplyOutput ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  private withIntermediateBlur<T>(
    subKey: string,
    width: number,
    height: number,
    compute: () => Framebuffer,
    consume: (blurredTexture: Texture) => T,
  ): T {
    const ctx = this.activeEffectInputContext ?? null;
    if (!ctx) {
      const blurred = compute();
      try {
        return consume(blurred.texture);
      } finally {
        this.pool.release(blurred);
      }
    }

    const fullBlurKey = `${ctx.layerId}:${ctx.baseKey}:${ctx.upstreamHash}:${String(width)}x${String(height)}:${subKey}`;
    const existing = this.cachedIntermediateBlur;
    if (
      existing
      && existing.blurKey === fullBlurKey
      && existing.baseKey !== ''
      && existing.framebuffer.texture.width === width
      && existing.framebuffer.texture.height === height
    ) {
      this.touchDragCaches?.();
      return consume(existing.framebuffer.texture);
    }

    const blurred = compute();
    let cacheFb: Framebuffer;
    try {
      cacheFb = this.retainPassResult(blurred.texture, blurred, existing?.framebuffer, width, height);
    } catch (error) {
      // The resident framebuffer may be half written; it must miss rather than answer for its old key.
      if (existing) {
        existing.baseKey = '';
        existing.blurKey = '';
      }
      throw error;
    }
    this.cachedIntermediateBlur = {
      layerId: ctx.layerId,
      baseKey: ctx.baseKey,
      blurKey: fullBlurKey,
      framebuffer: cacheFb,
    };
    this.touchDragCaches?.();
    return consume(cacheFb.texture);
  }

  private applyUnsharp(source: Texture, width: number, height: number, stdDev: number, scale: number, threshold: number): Framebuffer {
    return this.withIntermediateBlur(
      `gauss:${String(stdDev)}`,
      width,
      height,
      () => this.applyGaussianBlur(source, width, height, stdDev, stdDev),
      (blurredTexture) => {
        return leasePass(this.pool, width, height, (target) => {
          const program = this.program('unsharp', unsharpFragmentShader);
          target.bind();
          program.use();
          source.bind(0);
          blurredTexture.bind(1);
          program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
          program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
          program.setUniform('uScale', scale);
          program.setUniform('uThreshold', threshold);
          this.quad.drawFullscreen(program);
        });
      },
    );
  }

  /**
   * Sharpen and Clarity nodes with `edgeSafe: 1`. Sharpen reads the same Gaussian blur (and blur cache key) as the
   * per-channel shader; Clarity reads the blurred coefficients of a guided filter of lightness at `sigma`.
   */
  private applyEdgeSafeDetail(source: Texture, width: number, height: number, sigma: number, amount: number, threshold: number, clarity: boolean): Framebuffer {
    return this.withIntermediateBlur(
      `${clarity ? 'guided' : 'gauss'}:${String(sigma)}`,
      width,
      height,
      () => clarity ? this.applyGuidedCoefficients(source, width, height, sigma) : this.applyGaussianBlur(source, width, height, sigma, sigma),
      (blurredTexture) => {
        return leasePass(this.pool, width, height, (target) => {
          const program = this.program('edge-safe-detail', edgeSafeDetailFragmentShader);
          target.bind();
          program.use();
          source.bind(0);
          blurredTexture.bind(1);
          program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
          program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
          program.setUniform('uAmount', amount);
          program.setUniform('uThreshold', threshold);
          program.setUniform('uClarity', clarity ? 1 : 0);
          this.quad.drawFullscreen(program);
        });
      },
    );
  }

  /** Smooth Skin: the blurred coefficients of its guided filter, and the lightly blurred source that says what is too fine to touch. */
  private applySmoothSkin(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const amount = smoothSkinAmount(node);
    if (amount <= 0) return this.copyToTemp(source, width, height);
    const spot = smoothSkinSpotSigma(node);
    const fineSigma = smoothSkinFineSigma(node);
    return this.withIntermediateBlur(`skin:${String(spot)}`, width, height,
      () => this.applyGuidedCoefficients(source, width, height, spot, SMOOTH_SKIN_GUIDE),
      (coefficients) => {
        const fine = this.applyGaussianBlur(source, width, height, fineSigma, fineSigma);
        try {
          return leasePass(this.pool, width, height, (target) => {
            const program = this.program('smooth-skin', smoothSkinFragmentShader);
            target.bind();
            program.use();
            source.bind(0);
            fine.texture.bind(1);
            coefficients.bind(2);
            program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
            program.setUniform('uFine', { kind: 'sampler2D', value: 1 });
            program.setUniform('uCoefficients', { kind: 'sampler2D', value: 2 });
            program.setUniform('uAmount', amount);
            this.quad.drawFullscreen(program);
          });
        } finally {
          this.pool.release(fine);
        }
      });
  }

  /** Guided filter of lightness (He, Sun and Tang 2010): blurred (L, L²) → per-window a, b → blurred a, b. */
  private applyGuidedCoefficients(source: Texture, width: number, height: number, sigma: number, guide: GuidePasses = CLARITY_GUIDE): Framebuffer {
    let packed: Framebuffer | null = null;
    let moments: Framebuffer | null = null;
    let coefficients: Framebuffer | null = null;
    try {
      packed = leasePass(this.pool, width, height, (target) => {
        const program = this.program(...guide.pack);
        target.bind();
        program.use();
        source.bind(0);
        program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
        this.quad.drawFullscreen(program);
      });
      moments = this.applyGaussianBlur(packed.texture, width, height, sigma, sigma);
      this.pool.release(packed); packed = null;
      const momentsTexture = moments.texture;
      coefficients = leasePass(this.pool, width, height, (target) => {
        const program = this.program(...guide.coefficients);
        target.bind();
        program.use();
        source.bind(0);
        momentsTexture.bind(1);
        program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
        program.setUniform('uMoments', { kind: 'sampler2D', value: 1 });
        this.quad.drawFullscreen(program);
      });
      this.pool.release(moments); moments = null;
      return this.applyGaussianBlur(coefficients.texture, width, height, sigma, sigma);
    } finally {
      if (coefficients) this.pool.release(coefficients);
      if (moments) this.pool.release(moments);
      if (packed) this.pool.release(packed);
    }
  }

  private applyPixelize(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const sizeX = Math.max(1, Math.min(96, Math.round(numberParam(node, 'sizeX', 16))));
    const sizeY = Math.max(1, Math.min(96, Math.round(numberParam(node, 'sizeY', 16))));
    const offsetX = numberParam(node, 'offsetX', 0);
    const offsetY = numberParam(node, 'offsetY', 0);
    const ratioX = Math.max(0.01, Math.min(1, numberParam(node, 'ratioX', 1)));
    const ratioY = Math.max(0.01, Math.min(1, numberParam(node, 'ratioY', 1)));

    const minBlockX = Math.floor((0.5 - offsetX) / sizeX);
    const maxBlockX = Math.floor((width - 0.5 - offsetX) / sizeX);
    const cols = Math.max(1, maxBlockX - minBlockX + 1);
    const minBlockY = Math.floor((0.5 - offsetY) / sizeY);
    const maxBlockY = Math.floor((height - 0.5 - offsetY) / sizeY);
    const rows = Math.max(1, maxBlockY - minBlockY + 1);

    let horiz: Framebuffer | null = null;
    let blocks: Framebuffer | null = null;
    let target: Framebuffer | null = null;
    let result: Framebuffer | null = null;
    try {
      horiz = this.pool.acquire(cols, height);
      const horizProgram = this.program('pixelize-h', pixelizeHorizFragmentShader);
      horiz.bind();
      horizProgram.use();
      source.bind(0);
      horizProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      horizProgram.setUniform('uSrcSize', [width, height]);
      horizProgram.setUniform('uSizeX', { kind: 'int', value: sizeX });
      horizProgram.setUniform('uMinBlockX', { kind: 'int', value: minBlockX });
      horizProgram.setUniform('uOffsetX', offsetX);
      this.quad.drawFullscreen(horizProgram);

      blocks = this.pool.acquire(cols, rows);
      const vertProgram = this.program('pixelize-v', pixelizeVertFragmentShader);
      blocks.bind();
      vertProgram.use();
      horiz.texture.bind(0);
      vertProgram.setUniform('uHoriz', { kind: 'sampler2D', value: 0 });
      vertProgram.setUniform('uHorizSize', [cols, height]);
      vertProgram.setUniform('uSizeY', { kind: 'int', value: sizeY });
      vertProgram.setUniform('uMinBlockY', { kind: 'int', value: minBlockY });
      vertProgram.setUniform('uOffsetY', offsetY);
      this.quad.drawFullscreen(vertProgram);
      this.pool.release(horiz);
      horiz = null;

      target = this.pool.acquire(width, height);
      const resolveProgram = this.program('pixelize-resolve', pixelizeResolveFragmentShader);
      target.bind();
      resolveProgram.use();
      source.bind(0);
      blocks.texture.bind(1);
      resolveProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      resolveProgram.setUniform('uBlocks', { kind: 'sampler2D', value: 1 });
      resolveProgram.setUniform('uResolution', [width, height]);
      resolveProgram.setUniform('uBlockGridSize', [cols, rows]);
      resolveProgram.setUniform('uSizeX', { kind: 'int', value: sizeX });
      resolveProgram.setUniform('uSizeY', { kind: 'int', value: sizeY });
      resolveProgram.setUniform('uMinBlockX', { kind: 'int', value: minBlockX });
      resolveProgram.setUniform('uMinBlockY', { kind: 'int', value: minBlockY });
      resolveProgram.setUniform('uOffset', [offsetX, offsetY]);
      resolveProgram.setUniform('uRatio', [ratioX, ratioY]);
      this.quad.drawFullscreen(resolveProgram);
      result = target;
      return result;
    } finally {
      if (horiz) this.pool.release(horiz);
      if (blocks) this.pool.release(blocks);
      if (target && target !== result) this.pool.release(target);
    }
  }

  private copyToTemp(source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      this.copyInto(source, target);
    });
  }

  private copyInto(source: Texture, target: Framebuffer): void {
    const program = this.program('copy', copyFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(program);
  }

  private applyVibrance(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('vibrance', vibranceFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uVibrance', numberParam(node, 'vibrance', 0));
      program.setUniform('uSaturation', numberParam(node, 'saturation', 0));
      this.quad.drawFullscreen(program);
    });
  }

  private applyColorTemperature(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('color-temperature', colorTemperatureFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uTemperature', numberParam(node, 'temperature', 0));
      program.setUniform('uTint', numberParam(node, 'tint', 0));
      this.quad.drawFullscreen(program);
    });
  }

  private applyBlackWhite(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('black-white', blackWhiteFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uWeights', {
        kind: 'floatArray',
        value: new Float32Array([
          numberParam(node, 'red', 0.4),
          numberParam(node, 'yellow', 0.6),
          numberParam(node, 'green', 0.4),
          numberParam(node, 'cyan', 0.6),
          numberParam(node, 'blue', 0.2),
          numberParam(node, 'magenta', 0.8),
        ]),
      });
      this.quad.drawFullscreen(program);
    });
  }

  private applyChannelMixer(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('channel-mixer', channelMixerFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uRowR', [numberParam(node, 'rr', 1), numberParam(node, 'rg', 0), numberParam(node, 'rb', 0)]);
      program.setUniform('uRowG', [numberParam(node, 'gr', 0), numberParam(node, 'gg', 1), numberParam(node, 'gb', 0)]);
      program.setUniform('uRowB', [numberParam(node, 'br', 0), numberParam(node, 'bg', 0), numberParam(node, 'bb', 1)]);
      program.setUniform('uMono', { kind: 'int', value: booleanParam(node, 'monochrome', false) ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  private applySolarize(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('solarize', solarizeFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uThreshold', numberParam(node, 'threshold', 0.5));
      this.quad.drawFullscreen(program);
    });
  }

  private applyBoxBlur(source: Texture, width: number, height: number, radiusX: number, radiusY: number): Framebuffer {
    const rx = Math.max(0, Math.min(50, Math.round(radiusX)));
    const ry = Math.max(0, Math.min(50, Math.round(radiusY)));

    if (rx <= 0 && ry <= 0) {
      return this.copyToTemp(source, width, height);
    }

    let current: Texture = source;
    let owned: Framebuffer | null = null;

    try {
      if (rx > 0) {
        owned = this.applyBoxPass(current, width, height, rx, [1, 0], true, ry <= 0);
        current = owned.texture;
      }

      if (ry > 0) {
        const pass = this.applyBoxPass(current, width, height, ry, [0, 1], owned === null, true);

        if (owned) {
          this.pool.release(owned);
        }

        owned = pass;
      }

      return owned ?? this.copyToTemp(source, width, height);
    } catch (error) {
      if (owned) this.pool.release(owned);
      throw error;
    }
  }

  private applyBoxPass(
    source: Texture,
    width: number,
    height: number,
    radius: number,
    dir: readonly [number, number],
    premultiplyInput: boolean,
    unpremultiplyOutput: boolean,
  ): Framebuffer {
    const r = Math.max(1, Math.round(radius));
    const axisExtent = dir[0] > 0.5 ? width : height;

    if (r < BOX_STRIDED_MIN_RADIUS || this.exactSpatialOps || axisExtent <= 2 * r) {
      return leasePass(this.pool, width, height, (target) => {
        const program = this.program('box-blur', boxBlurFragmentShader);
        target.bind();
        program.use();
        source.bind(0);
        program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        program.setUniform('uTexel', [1 / width, 1 / height]);
        program.setUniform('uDir', dir);
        program.setUniform('uRadius', { kind: 'int', value: r });
        program.setUniform('uPremultiplyInput', { kind: 'int', value: premultiplyInput ? 1 : 0 });
        program.setUniform('uUnpremultiplyOutput', { kind: 'int', value: unpremultiplyOutput ? 1 : 0 });
        this.quad.drawFullscreen(program);
      });
    }

    const totalLen = 2 * r + 1;
    const subRadius = Math.max(1, Math.round((Math.sqrt(totalLen) - 1) / 2));
    const blockSpan = 2 * subRadius + 1;
    const blockCount = Math.floor(totalLen / blockSpan);

    let stage1: Framebuffer | null = null;
    let target: Framebuffer | null = null;
    let result: Framebuffer | null = null;
    try {
      stage1 = this.pool.acquire(width, height);
      const fineProgram = this.program('box-blur', boxBlurFragmentShader);
      stage1.bind();
      fineProgram.use();
      source.bind(0);
      fineProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      fineProgram.setUniform('uTexel', [1 / width, 1 / height]);
      fineProgram.setUniform('uDir', dir);
      fineProgram.setUniform('uRadius', { kind: 'int', value: subRadius });
      fineProgram.setUniform('uPremultiplyInput', { kind: 'int', value: premultiplyInput ? 1 : 0 });
      fineProgram.setUniform('uUnpremultiplyOutput', { kind: 'int', value: 0 });
      this.quad.drawFullscreen(fineProgram);

      target = this.pool.acquire(width, height);
      const stridedProgram = this.program('box-blur-strided', boxBlurStridedFragmentShader);
      target.bind();
      stridedProgram.use();
      stage1.texture.bind(0);
      source.bind(1);
      stridedProgram.setUniform('uBlockAvg', { kind: 'sampler2D', value: 0 });
      stridedProgram.setUniform('uOriginal', { kind: 'sampler2D', value: 1 });
      stridedProgram.setUniform('uTexel', [1 / width, 1 / height]);
      stridedProgram.setUniform('uDir', dir);
      stridedProgram.setUniform('uAxisExtent', { kind: 'int', value: axisExtent });
      stridedProgram.setUniform('uRadius', { kind: 'int', value: r });
      stridedProgram.setUniform('uSubRadius', { kind: 'int', value: subRadius });
      stridedProgram.setUniform('uBlockCount', { kind: 'int', value: blockCount });
      stridedProgram.setUniform('uPremultiplyOriginal', { kind: 'int', value: premultiplyInput ? 1 : 0 });
      stridedProgram.setUniform('uUnpremultiplyOutput', { kind: 'int', value: unpremultiplyOutput ? 1 : 0 });
      this.quad.drawFullscreen(stridedProgram);
      result = target;
      return result;
    } finally {
      if (stage1) this.pool.release(stage1);
      if (target && target !== result) this.pool.release(target);
    }
  }

  private applyMotionBlur(source: Texture, width: number, height: number, distance: number, angle: number, smooth = false): Framebuffer {
    const dist = Math.max(0, distance);

    if (dist < 0.5) {
      return this.copyToTemp(source, width, height);
    }

    const taps = Math.max(2, Math.min(128, Math.round(dist) + 1));
    const rad = (angle * Math.PI) / 180;
    const stepPx = dist / (taps - 1);
    const delta: readonly [number, number] = [(Math.cos(rad) * stepPx) / width, (Math.sin(rad) * stepPx) / height];

    if (taps < MOTION_STRIDED_MIN_TAPS || this.exactSpatialOps || Math.min(width, height) < 8) {
      return leasePass(this.pool, width, height, (target) => {
        const program = this.program('motion-blur', motionBlurFragmentShader);
        target.bind();
        program.use();
        source.bind(0);
        program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
        program.setUniform('uDelta', delta);
        program.setUniform('uSmooth', { kind: 'int', value: smooth ? 1 : 0 });
        program.setUniform('uTexel', [1 / width, 1 / height]);
        program.setUniform('uPhase', 0);
        program.setUniform('uTaps', { kind: 'int', value: taps });
        program.setUniform('uPremultiplyInput', { kind: 'int', value: 1 });
        program.setUniform('uUnpremultiplyOutput', { kind: 'int', value: 1 });
        this.quad.drawFullscreen(program);
      });
    }

    const subHalf = Math.max(1, Math.round((Math.sqrt(taps) - 1) / 2));
    const blockTaps = 2 * subHalf + 1;
    const blockCount = Math.floor(taps / blockTaps);
    const phase = (taps - 1) * 0.5 - Math.floor((taps - 1) / 2);
    let stage1: Framebuffer | null = null;
    let target: Framebuffer | null = null;
    let result: Framebuffer | null = null;
    try {
      stage1 = this.pool.acquire(width, height);
      const fineProgram = this.program('motion-blur', motionBlurFragmentShader);
      stage1.bind();
      fineProgram.use();
      source.bind(0);
      fineProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      fineProgram.setUniform('uDelta', delta);
      fineProgram.setUniform('uSmooth', { kind: 'int', value: smooth ? 1 : 0 });
      fineProgram.setUniform('uTexel', [1 / width, 1 / height]);
      fineProgram.setUniform('uPhase', phase);
      fineProgram.setUniform('uTaps', { kind: 'int', value: blockTaps });
      fineProgram.setUniform('uPremultiplyInput', { kind: 'int', value: 1 });
      fineProgram.setUniform('uUnpremultiplyOutput', { kind: 'int', value: 0 });
      this.quad.drawFullscreen(fineProgram);

      target = this.pool.acquire(width, height);
      const stridedProgram = this.program('motion-blur-strided', motionBlurStridedFragmentShader);
      stage1.texture.setFilter(this.gl.LINEAR);
      target.bind();
      stridedProgram.use();
      stage1.texture.bind(0);
      source.bind(1);
      stridedProgram.setUniform('uBlockAvg', { kind: 'sampler2D', value: 0 });
      stridedProgram.setUniform('uOriginal', { kind: 'sampler2D', value: 1 });
      stridedProgram.setUniform('uDelta', delta);
      stridedProgram.setUniform('uSmooth', { kind: 'int', value: smooth ? 1 : 0 });
      stridedProgram.setUniform('uTexel', [1 / width, 1 / height]);
      stridedProgram.setUniform('uBorderMargin', [2 / width, 2 / height]);
      stridedProgram.setUniform('uTaps', { kind: 'int', value: taps });
      stridedProgram.setUniform('uSubHalf', { kind: 'int', value: subHalf });
      stridedProgram.setUniform('uBlockCount', { kind: 'int', value: blockCount });
      this.quad.drawFullscreen(stridedProgram);
      result = target;
      return result;
    } finally {
      if (stage1) {
        stage1.texture.setFilter(this.gl.NEAREST);
        this.pool.release(stage1);
      }
      if (target && target !== result) this.pool.release(target);
    }
  }

  private applyRadialBlur(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const amount = Math.max(0, Math.min(100, numberParam(node, 'amount', 20)));
    if (amount < 0.5) {
      return this.copyToTemp(source, width, height);
    }
    const isZoom = stringParam(node, 'mode', 'spin') === 'zoom';
    // Map the 0..100 slider to a per-tap span: spin sweeps up to ~34° total arc,
    // zoom up to ±30% scale across the tap range.
    const scaled = (amount / 100) * 0.6;
    const center = this.centerInPassUv(node, width, height);
    // `smoothTaps: 1`: P passes of RADIAL_SMOOTH_TAPS taps whose spacings multiply, so the result averages
    // RADIAL_SMOOTH_TAPS^P evenly spaced bilinear taps (about one per pixel of the corner's sweep, at most 1728).
    // Rotations add and the zoom scales by exp(), so each pass composes exactly with the last.
    // The sweep is longest at the corner farthest from the centre (up to the full diagonal off-centre).
    const reach = Math.hypot(Math.max(center[0], 1 - center[0]) * width, Math.max(center[1], 1 - center[1]) * height);
    const passes = usesSmoothBlurTaps(node.type, node.params)
      ? Math.min(3, Math.max(1, Math.ceil(Math.log(reach * scaled) / Math.log(RADIAL_SMOOTH_TAPS))))
      : 0;
    const spacing = scaled / RADIAL_SMOOTH_TAPS ** passes;
    let input = source;
    let previous: Framebuffer | null = null;
    try {
      for (let pass = 0; pass < Math.max(1, passes); pass++) {
        const output = leasePass(this.pool, width, height, (target) => {
          const program = this.program('radial-blur', radialBlurFragmentShader);
          target.bind();
          program.use();
          input.bind(0);
          program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          program.setUniform('uCenter', center);
          program.setUniform('uAmount', passes ? spacing * RADIAL_SMOOTH_TAPS ** pass * (RADIAL_SMOOTH_TAPS - 1) : scaled);
          program.setUniform('uMode', { kind: 'int', value: isZoom ? 1 : 0 });
          program.setUniform('uAspect', width / height);
          program.setUniform('uSmooth', { kind: 'int', value: passes ? (pass ? 2 : 1) : 0 });
          program.setUniform('uTaps', { kind: 'int', value: RADIAL_SMOOTH_TAPS });
          program.setUniform('uLast', { kind: 'int', value: pass === passes - 1 ? 1 : 0 });
          program.setUniform('uTexel', [1 / width, 1 / height]);
          this.quad.drawFullscreen(program);
        });
        if (previous) {
          previous.texture.setFilter(this.gl.NEAREST);
          this.pool.release(previous);
        }
        previous = output;
        if (pass + 1 < passes) output.texture.setFilter(this.gl.LINEAR);
        input = output.texture;
      }
      const result = previous!;
      previous = null;
      return result;
    } finally {
      if (previous) {
        previous.texture.setFilter(this.gl.NEAREST);
        this.pool.release(previous);
      }
    }
  }

  private applyVignette(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('vignette', vignetteFragmentShader);
      const frame = this.docCoordFrame;
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uGlOrigin', frame ? [frame.glOriginX, frame.glOriginY] : [0, 0]);
      program.setUniform('uDocSize', frame ? [frame.fullWidth, frame.fullHeight] : [width, height]);
      program.setUniform('uAmount', numberParam(node, 'amount', -0.5));
      program.setUniform('uCenter', [numberParam(node, 'centerX', 0.5), bottomUpY(numberParam(node, 'centerY', 0.5))]);
      program.setUniform('uRadius', [numberParam(node, 'radiusX', 1), numberParam(node, 'radiusY', 1)]);
      program.setUniform('uMidpoint', numberParam(node, 'midpoint', 0.5));
      program.setUniform('uRoundness', numberParam(node, 'roundness', 0.5));
      program.setUniform('uFeather', numberParam(node, 'feather', 0.4));
      this.quad.drawFullscreen(program);
    });
  }

  private applyEmboss(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('emboss', embossFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uAzimuth', numberParam(node, 'azimuth', 135));
      program.setUniform('uElevation', numberParam(node, 'elevation', 45));
      program.setUniform('uDepth', numberParam(node, 'depth', 2));
      this.quad.drawFullscreen(program);
    });
  }

  private applyEdgeDetect(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('edge-detect', edgeDetectFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uAmount', numberParam(node, 'amount', 1.5));
      this.quad.drawFullscreen(program);
    });
  }

  private applyHalftone(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('halftone', halftoneFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      program.setUniform('uDotSize', Math.max(2, numberParam(node, 'dotSize', 8)));
      program.setUniform('uAngle', numberParam(node, 'angle', 45));
      this.quad.drawFullscreen(program);
    });
  }

  private applyGlow(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const radius = numberParam(node, 'radius', 8);
    const strength = numberParam(node, 'strength', 0.7);
    const threshold = numberParam(node, 'threshold', 0.4);

    return this.withIntermediateBlur(
      `glow:${String(threshold)}:${String(radius)}`,
      width,
      height,
      () => {
        const bright = this.pool.acquire(width, height);
        try {
          const brightProgram = this.program('bright-pass', brightPassFragmentShader);
          bright.bind();
          brightProgram.use();
          source.bind(0);
          brightProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
          brightProgram.setUniform('uThreshold', threshold);
          this.quad.drawFullscreen(brightProgram);
          return this.applyGaussianBlur(bright.texture, width, height, radius, radius);
        } finally {
          this.pool.release(bright);
        }
      },
      (blurredTexture) => {
        return leasePass(this.pool, width, height, (target) => {
          const compositeProgram = this.program('glow-composite', glowCompositeFragmentShader);
          target.bind();
          compositeProgram.use();
          source.bind(0);
          blurredTexture.bind(1);
          compositeProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
          compositeProgram.setUniform('uGlow', { kind: 'sampler2D', value: 1 });
          compositeProgram.setUniform('uStrength', strength);
          this.quad.drawFullscreen(compositeProgram);
        });
      },
    );
  }

  private applyDistort(
    node: AdjustmentNode,
    source: Texture,
    width: number,
    height: number,
    key: string,
    shader: string,
  ): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program(key, shader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uAngle', numberParam(node, 'angle', 180));
      program.setUniform('uRadius', numberParam(node, 'radius', 0.6));
      program.setUniform('uAmplitude', numberParam(node, 'amplitude', 10));
      program.setUniform('uWavelength', Math.max(1, numberParam(node, 'wavelength', 40)));
      program.setUniform('uOrient', { kind: 'int', value: orientationCode(stringParam(node, 'orientation', 'horizontal')) });
      program.setUniform('uPhase', numberParam(node, 'phase', 0));
      if (node.type === 'waves') {
        program.setUniform('uCenter', this.centerInPassUv(node, width, height));
      }
      program.setUniform('uAmount', numberParam(node, 'amount', 0.5));
      program.setUniform('uMain', numberParam(node, 'main', 0));
      program.setUniform('uEdge', numberParam(node, 'edge', 0));
      program.setUniform('uZoom', numberParam(node, 'zoom', 0));
      program.setUniform('uMode', { kind: 'int', value: stringParam(node, 'mode', 'rect-to-polar') === 'polar-to-rect' ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  /**
   * Lens Correction (GIMP_ALGORITHMS.md §7) — deliberately NOT routed through
   * applyDistort. The corrective op reuses the names `main`/`edge`/`zoom` with GEGL's
   * −100..100 ranges rather than the creative op's −1..1, adds five more uniforms, and
   * needs the all-zero identity flag that keeps a freshly-added node byte-stable
   * (a same-grid resample is not bit-identical to its source).
   */
  private applyLensCorrection(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const main = numberParam(node, 'main', 0);
    const edge = numberParam(node, 'edge', 0);
    const zoom = numberParam(node, 'zoom', 0);
    const xShift = numberParam(node, 'xShift', 0);
    const yShift = numberParam(node, 'yShift', 0);
    const brighten = numberParam(node, 'brighten', 0);
    const caRed = numberParam(node, 'caRed', 0);
    const caBlue = numberParam(node, 'caBlue', 0);
    const identity = main === 0 && edge === 0 && zoom === 0 && xShift === 0
      && yShift === 0 && brighten === 0 && caRed === 0 && caBlue === 0;

    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('lens-correction', lensCorrectionFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uMain', main);
      program.setUniform('uEdge', edge);
      program.setUniform('uZoom', zoom);
      program.setUniform('uXShift', xShift);
      program.setUniform('uYShift', lensCorrectionReadsYFromTop(node.params) ? -yShift : yShift);
      program.setUniform('uBrighten', brighten);
      program.setUniform('uCaRed', caRed);
      program.setUniform('uCaBlue', caBlue);
      program.setUniform('uIdentity', { kind: 'int', value: identity ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  private applySpread(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('spread', spreadFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uAmountX', Math.max(0, numberParam(node, 'amountX', 5)));
      program.setUniform('uAmountY', Math.max(0, numberParam(node, 'amountY', 5)));
      program.setUniform('uSeed', numberParam(node, 'seed', 0));
      this.quad.drawFullscreen(program);
    });
  }

  private applyGradientMap(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    // LUT uploads bind unit zero, so finish them before assigning the photo sampler.
    const ramp = this.gradientRampLut(node);
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('gradient-map', gradientMapFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      ramp.bind(1);
      program.setUniform('uGradientRamp', { kind: 'sampler2D', value: 1 });
      this.quad.drawFullscreen(program);
    });
  }

  private applyTritone(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('tritone', tritoneFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uShadow', colorParam(node, 'shadow', '#241a33'));
      program.setUniform('uMidtone', colorParam(node, 'midtone', '#9c5f86'));
      program.setUniform('uHighlight', colorParam(node, 'highlight', '#f4dbaa'));
      program.setUniform('uAmount', numberParam(node, 'amount', 1));
      const sourceFinish = node.params.sourceFinish;
      const hasSourceFinish = typeof sourceFinish === 'string' && /^#[\da-f]{6}$/iu.test(sourceFinish) && sourceFinish !== '#000000';
      program.setUniform('uSourceFinish', hasSourceFinish ? colorParam(node, 'sourceFinish', '#808080') : [0, 0, 0]);
      program.setUniform('uFinishLayers', hasSourceFinish && node.params.finishLayers === 1 ? 1 : 0);
      this.quad.drawFullscreen(program);
    });
  }

  private applySepia(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('sepia', sepiaFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uAmount', numberParam(node, 'amount', 1));
      this.quad.drawFullscreen(program);
    });
  }

  private applyPhotoFilter(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('photo-filter', photoFilterFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uColor', colorParam(node, 'color', '#ec8a00'));
      program.setUniform('uDensity', numberParam(node, 'density', 0.25));
      program.setUniform('uPreserve', { kind: 'int', value: booleanParam(node, 'preserveLuminosity', true) ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  private applyColorFill(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('color-fill', colorFillFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uColor', colorParam(node, 'color', '#3b82f6'));
      program.setUniform('uOpacity', numberParam(node, 'opacity', 0.5));
      this.quad.drawFullscreen(program);
    });
  }

  private applyMaskedColorFill(node: AdjustmentNode, source: Texture, mask: Texture, width: number, height: number): Framebuffer {
    const floorShadow = this.floorShadowTexture(node);
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('masked-color-fill', maskedColorFillFragmentShader());
      const refMin = this.docCoordFrame
        ? Math.min(this.docCoordFrame.fullWidth, this.docCoordFrame.fullHeight)
        : Math.min(width, height);
      const searchRadius = Math.max(3.5, Math.min(28, Math.round(refMin * 0.007)));
      target.bind();
      program.use();
      source.bind(0);
      mask.bind(1);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uMask', { kind: 'sampler2D', value: 1 });
      program.setUniform('uTexelSize', [1 / Math.max(1, width), 1 / Math.max(1, height)]);
      program.setUniform('uSearchRadius', searchRadius);
      program.setUniform('uColor', colorParam(node, 'color', '#ffffff'));
      program.setUniform('uOpacity', numberParam(node, 'opacity', 1));
      program.setUniform('uTransparent', { kind: 'int', value: booleanParam(node, 'transparent', false) ? 1 : 0 });
      program.setUniform('uHasFloorShadow', { kind: 'int', value: floorShadow ? 1 : 0 });
      if (floorShadow) {
        const frame = this.docCoordFrame, [a, b, c, d, e, f] = floorShadow.place as [number, number, number, number, number, number];
        floorShadow.texture.bind(2);
        program.setUniform('uFloorShadow', { kind: 'sampler2D', value: 2 });
        program.setUniform('uFloorShadowX', [a, b, c]);
        program.setUniform('uFloorShadowY', [d, e, f]);
        program.setUniform('uGlOrigin', frame ? [frame.glOriginX, frame.glOriginY] : [0, 0]);
        program.setUniform('uDocSize', frame ? [frame.fullWidth, frame.fullHeight] : [width, height]);
      }
      this.quad.drawFullscreen(program);
    });
  }

  private applyShadowsHighlights(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const shadows = Math.max(-1, Math.min(1, numberParam(node, 'shadows', 0)));
    const highlights = Math.max(-1, Math.min(1, numberParam(node, 'highlights', 0)));
    if (shadows === 0 && highlights === 0) return this.copyToTemp(source, width, height);
    const radius = shadowsHighlightsRadius(node, width, height);
    return this.withIntermediateBlur(
      `gauss:${String(radius)}`,
      width,
      height,
      () => this.applyGaussianBlur(source, width, height, radius, radius),
      (blurredTexture) => leasePass(this.pool, width, height, (target) => {
        const program = this.program('shadows-highlights', shadowsHighlightsFragmentShader);
        target.bind();
        program.use();
        source.bind(0);
        blurredTexture.bind(1);
        program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
        program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
        program.setUniform('uShadows', shadows);
        program.setUniform('uHighlights', highlights);
        this.quad.drawFullscreen(program);
      }),
    );
  }

  private applyClarity(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const amount = numberParam(node, 'amount', 0.3);
    const radius = Math.max(1, numberParam(node, 'radius', 40));
    return this.withIntermediateBlur(
      `gauss:${String(radius)}`,
      width,
      height,
      () => this.applyGaussianBlur(source, width, height, radius, radius),
      (blurredTexture) => {
        return leasePass(this.pool, width, height, (target) => {
          const program = this.program('clarity', clarityFragmentShader);
          target.bind();
          program.use();
          source.bind(0);
          blurredTexture.bind(1);
          program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
          program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
          program.setUniform('uAmount', amount);
          this.quad.drawFullscreen(program);
        });
      },
    );
  }

  private applySplitToning(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('split-toning', splitToningFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uShadow', colorParam(node, 'shadowColor', '#1f3a5f'));
      program.setUniform('uHighlight', colorParam(node, 'highlightColor', '#f0c060'));
      program.setUniform('uBalance', numberParam(node, 'balance', 0));
      program.setUniform('uAmount', numberParam(node, 'amount', 0.4));
      this.quad.drawFullscreen(program);
    });
  }

  private applyChromaticAberration(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('chromatic-aberration', chromaticAberrationFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uAmount', numberParam(node, 'amount', 6));
      program.setUniform('uMode', { kind: 'int', value: stringParam(node, 'mode', 'radial') === 'linear' ? 1 : 0 });
      program.setUniform('uAngle', numberParam(node, 'angle', 0));
      this.quad.drawFullscreen(program);
    });
  }

  private applyFilmGrain(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('film-grain', filmGrainFragmentShader);
      const frame = this.docCoordFrame;
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uGlOrigin', frame ? [frame.glOriginX, frame.glOriginY] : [0, 0]);
      program.setUniform('uIntensity', numberParam(node, 'intensity', 0.15));
      program.setUniform('uSize', Math.max(0.001, numberParam(node, 'size', 1)));
      program.setUniform('uSeed', numberParam(node, 'seed', 0));
      program.setUniform('uMono', { kind: 'int', value: booleanParam(node, 'monochrome', true) ? 1 : 0 });
      program.setUniform('uEven', { kind: 'int', value: usesEvenGrain(node.params) ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  private applyKaleidoscope(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('kaleidoscope', kaleidoscopeFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uSegments', Math.max(3, numberParam(node, 'segments', 6)));
      program.setUniform('uAngle', numberParam(node, 'angle', 0));
      this.quad.drawFullscreen(program);
    });
  }

  private applyOilPaint(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const radius = Math.max(1, Math.min(6, Math.round(numberParam(node, 'radius', 4))));
    let horiz: Framebuffer | null = null;
    let quadStats: Framebuffer | null = null;
    let target: Framebuffer | null = null;
    let result: Framebuffer | null = null;
    try {
      horiz = this.pool.acquire(width, height);
      const horizProgram = this.program('oil-paint-h', oilPaintHorizFragmentShader);
      horiz.bind();
      horizProgram.use();
      source.bind(0);
      horizProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      horizProgram.setUniform('uTexel', [1 / width, 1 / height]);
      horizProgram.setUniform('uRadius', { kind: 'int', value: radius });
      this.quad.drawFullscreen(horizProgram);

      quadStats = this.pool.acquire(width, height);
      const vertProgram = this.program('oil-paint-v', oilPaintVertFragmentShader);
      quadStats.bind();
      vertProgram.use();
      horiz.texture.bind(0);
      vertProgram.setUniform('uHoriz', { kind: 'sampler2D', value: 0 });
      vertProgram.setUniform('uTexel', [1 / width, 1 / height]);
      vertProgram.setUniform('uRadius', { kind: 'int', value: radius });
      this.quad.drawFullscreen(vertProgram);
      this.pool.release(horiz);
      horiz = null;

      target = this.pool.acquire(width, height);
      const resolveProgram = this.program('oil-paint-resolve', oilPaintResolveFragmentShader);
      target.bind();
      resolveProgram.use();
      source.bind(0);
      quadStats.texture.bind(1);
      resolveProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      resolveProgram.setUniform('uQuadStats', { kind: 'sampler2D', value: 1 });
      resolveProgram.setUniform('uTexel', [1 / width, 1 / height]);
      resolveProgram.setUniform('uRadius', { kind: 'int', value: radius });
      this.quad.drawFullscreen(resolveProgram);
      result = target;
      return result;
    } finally {
      if (horiz) this.pool.release(horiz);
      if (quadStats) this.pool.release(quadStats);
      if (target && target !== result) this.pool.release(target);
    }
  }

  private applyTiltShift(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const blur = Math.max(0, numberParam(node, 'blur', 14));

    if (blur < 0.5) {
      return this.copyToTemp(source, width, height);
    }

    return this.withIntermediateBlur(
      `gauss:${String(blur)}`,
      width,
      height,
      () => this.applyGaussianBlur(source, width, height, blur, blur),
      (blurredTexture) => {
        return leasePass(this.pool, width, height, (target) => {
          const program = this.program('tilt-shift', tiltShiftCompositeFragmentShader);
          const frame = this.docCoordFrame;
          target.bind();
          program.use();
          source.bind(0);
          blurredTexture.bind(1);
          program.setUniform('uOriginal', { kind: 'sampler2D', value: 0 });
          program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
          program.setUniform('uGlOrigin', frame ? [frame.glOriginX, frame.glOriginY] : [0, 0]);
          program.setUniform('uDocSize', frame ? [frame.fullWidth, frame.fullHeight] : [width, height]);
          const vertical = stringParam(node, 'orientation', 'horizontal') === 'vertical';
          const center = numberParam(node, 'center', 0.5);
          program.setUniform('uCenter', vertical ? center : bottomUpY(center));
          program.setUniform('uWidth', numberParam(node, 'width', 0.22));
          program.setUniform('uOrient', { kind: 'int', value: vertical ? 1 : 0 });
          this.quad.drawFullscreen(program);
        });
      },
    );
  }

  private applyScanlines(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('scanlines', scanlinesFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uIntensity', numberParam(node, 'intensity', 0.4));
      program.setUniform('uLineSize', Math.max(1, numberParam(node, 'lineSize', 2)));
      program.setUniform('uRgbOffset', numberParam(node, 'rgbOffset', 1.5));
      program.setUniform('uSmoothShift', { kind: 'int', value: usesSmoothRgbShift('scanlines', node.params) ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  private applyHighPass(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const radius = Math.max(0.5, numberParam(node, 'radius', 10));
    // Shares the `gauss:` key with Unsharp Mask: dragging Strength (effect opacity) reuses the blur.
    return this.withIntermediateBlur(
      `gauss:${String(radius)}`,
      width,
      height,
      () => this.applyGaussianBlur(source, width, height, radius, radius),
      (blurredTexture) => leasePass(this.pool, width, height, (target) => {
        const program = this.program('high-pass', highPassFragmentShader);
        target.bind();
        program.use();
        source.bind(0);
        blurredTexture.bind(1);
        program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
        program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
        this.quad.drawFullscreen(program);
      }),
    );
  }

  private applyComic(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('comic', comicFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uLevels', Math.max(2, numberParam(node, 'levels', 4)));
      program.setUniform('uEdge', Math.max(0, numberParam(node, 'edge', 2)));
      this.quad.drawFullscreen(program);
    });
  }

  private applySketch(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('sketch', sketchFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uTexel', [1 / width, 1 / height]);
      program.setUniform('uStrength', Math.max(0.01, numberParam(node, 'strength', 2)));
      this.quad.drawFullscreen(program);
    });
  }

  private applyDither(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('dither', ditherFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      program.setUniform('uLevels', Math.max(2, numberParam(node, 'levels', 3)));
      this.quad.drawFullscreen(program);
    });
  }

  private applyGlitch(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('glitch', glitchFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      program.setUniform('uAmount', Math.min(1, Math.max(0, numberParam(node, 'amount', 0.5))));
      program.setUniform('uBlock', Math.max(2, numberParam(node, 'blockSize', 24)));
      program.setUniform('uShift', Math.max(0, numberParam(node, 'rgbShift', 8)));
      program.setUniform('uSeed', numberParam(node, 'seed', 0) % 1000);
      program.setUniform('uSmoothShift', { kind: 'int', value: usesSmoothRgbShift('glitch', node.params) ? 1 : 0 });
      this.quad.drawFullscreen(program);
    });
  }

  private applyClouds(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('clouds', cloudsFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      program.setUniform('uScale', Math.max(0.1, numberParam(node, 'scale', 8)));
      program.setUniform('uDetail', Math.max(1, numberParam(node, 'detail', 6)));
      program.setUniform('uAmount', Math.min(1, Math.max(0, numberParam(node, 'amount', 1))));
      program.setUniform('uSeed', numberParam(node, 'seed', 0) % 1000);
      program.setUniform('uColor1', colorParam(node, 'color1', '#10131c'));
      program.setUniform('uColor2', colorParam(node, 'color2', '#e8eefc'));
      this.quad.drawFullscreen(program);
    });
  }

  private mixTextures(input: Texture, adjusted: Texture, width: number, height: number, mix: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('effect-fade', effectFadeFragmentShader);
      target.bind();
      program.use();
      input.bind(0);
      adjusted.bind(1);
      program.setUniform('uInput', { kind: 'sampler2D', value: 0 });
      program.setUniform('uAdjusted', { kind: 'sampler2D', value: 1 });
      program.setUniform('uMix', mix);
      this.quad.drawFullscreen(program);
    });
  }

  private applyLensFlare(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('lens-flare', lensFlareFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uResolution', [width, height]);
      const posY = Math.min(1, Math.max(0, numberParam(node, 'posY', 0.3)));
      // Stored nodes without the hidden setting keep their older bottom-based reading, so saved flares stay put.
      program.setUniform('uPos', [
        Math.min(1, Math.max(0, numberParam(node, 'posX', 0.7))),
        lensFlareReadsYFromTop(node.params) ? bottomUpY(posY) : posY,
      ]);
      program.setUniform('uIntensity', Math.max(0, numberParam(node, 'intensity', 1)));
      program.setUniform('uSize', Math.max(0.05, numberParam(node, 'size', 1)));
      program.setUniform('uColor', colorParam(node, 'color', '#fff0cc'));
      this.quad.drawFullscreen(program);
    });
  }

  private applyLightLeak(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('light-leak', lightLeakFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uAngle', numberParam(node, 'angle', 45));
      program.setUniform('uIntensity', Math.max(0, numberParam(node, 'intensity', 1)));
      program.setUniform('uCoverage', Math.min(1, Math.max(0.05, numberParam(node, 'coverage', 0.5))));
      program.setUniform('uColor', colorParam(node, 'color', '#ff7a3c'));
      this.quad.drawFullscreen(program);
    });
  }

  private applyAreaClip(original: Texture, adjusted: Texture, width: number, height: number, area: Texture, map: Homography): Framebuffer {
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('selection-clip', selectionClipFragmentShader);
      target.bind();
      program.use();
      original.bind(0);
      adjusted.bind(1);
      area.bind(2);
      program.setUniform('uOriginal', { kind: 'sampler2D', value: 0 });
      program.setUniform('uAdjusted', { kind: 'sampler2D', value: 1 });
      program.setUniform('uArea', { kind: 'sampler2D', value: 2 });
      program.setUniform('uAreaSize', [area.width, area.height]);
      program.setUniform('uAreaMap', homographyToColumnMajor(map, this.homographyScratch));
      this.quad.drawFullscreen(program);
    });
  }

  private curveLut(node: AdjustmentNode): Texture {
    const curves = curveParam(node.params.curves);
    const key = stableParamHash(curves);
    const cachedTexture = this.cachedLut(node.id, key, 'curve');
    if (cachedTexture) return cachedTexture;
    const cached = this.lutCache.get(node.id);

    const data = buildCurveLut(curves);
    const reused = cached?.kind === 'curve' ? cached.texture : null;
    const texture = reused ?? new Texture(this.gl, {
      width: 256,
      height: 2,
      internalFormat: this.gl.RGBA32F,
      format: this.gl.RGBA,
      type: this.gl.FLOAT,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    try {
      texture.uploadPixels(data, this.gl.RGBA, this.gl.FLOAT);
    } catch (error) {
      // A reused texture may now hold a partial upload under its old key; a fresh one has no owner yet.
      if (reused) this.invalidateEffectCache(node.id);
      else texture.destroy();
      throw error;
    }
    this.rememberLut(node.id, { kind: 'curve', key, texture });

    return texture;
  }

  /**
   * Gradient Map samples an encoded perceptual ramp, then converts it to the
   * linear working space in the shader. The 256 samples exactly mirror the
   * shared gradient-stop interpolation used by the paint gradient tool. They are
   * stored as 32-bit floats and read with NEAREST: the shader interpolates them
   * itself, alpha-weighted, so no 8-bit steps and no fringe at transparent stops.
   */
  private gradientRampLut(node: AdjustmentNode): Texture {
    const ramp = gradientParam(node.params.gradient);
    const key = stableParamHash(ramp);
    const cachedTexture = this.cachedLut(node.id, key, 'gradient-ramp');
    if (cachedTexture) return cachedTexture;
    const cached = this.lutCache.get(node.id);

    const data = new Float32Array(256 * 4);
    for (let index = 0; index < 256; index += 1) {
      const sample = sampleGradientStops(ramp.stops, index / 255, 'perceptual');
      const offset = index * 4;
      // The shared gradient sampler returns linear-light values. The shader
      // mixes the ramp with perceptual source luma, so upload encoded sRGB
      // values and perform exactly one decode at its output boundary.
      data[offset] = linearToSrgbChannel(sample.r);
      data[offset + 1] = linearToSrgbChannel(sample.g);
      data[offset + 2] = linearToSrgbChannel(sample.b);
      data[offset + 3] = sample.a;
    }
    const reused = cached?.kind === 'gradient-ramp' ? cached.texture : null;
    const texture = reused ?? new Texture(this.gl, {
      width: 256, height: 1, internalFormat: this.gl.RGBA32F, format: this.gl.RGBA,
      type: this.gl.FLOAT, filter: this.gl.NEAREST, wrap: this.gl.CLAMP_TO_EDGE,
    });
    try {
      texture.uploadPixels(data, this.gl.RGBA, this.gl.FLOAT);
    } catch (error) {
      // Same ownership rule as the curve LUT above.
      if (reused) this.invalidateEffectCache(node.id);
      else texture.destroy();
      throw error;
    }
    this.rememberLut(node.id, { kind: 'gradient-ramp', key, texture });
    return texture;
  }

  /** The map of a fill's floor shadow, as its first row up. Null for a fill without one, or with one that cannot be read. */
  private floorShadowTexture(node: AdjustmentNode): { texture: Texture; place: readonly number[] } | null {
    const { floorShadow: text, floorShadowPlace: place } = node.params;
    if (typeof text !== 'string') return null;
    const key = stableParamHash([text, place ?? null]);
    const known = this.cachedLut(node.id, key, 'floor-shadow');
    if (known) return { texture: known, place: place as number[] };
    const grid = readFloorShadow(node.params);
    if (!grid) return null;
    const texture = new Texture(this.gl, {
      width: grid.width, height: grid.height, internalFormat: this.gl.R8, format: this.gl.RED,
      type: this.gl.UNSIGNED_BYTE, filter: this.gl.LINEAR, wrap: this.gl.CLAMP_TO_EDGE,
    });
    try {
      // Rows of single bytes are rarely a multiple of four long.
      this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1);
      texture.uploadPixels(grid.strength, this.gl.RED, this.gl.UNSIGNED_BYTE);
    } catch (error) {
      texture.destroy();
      throw error;
    } finally {
      this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 4);
    }
    this.rememberLut(node.id, { kind: 'floor-shadow', key, texture });
    return { texture, place: grid.place };
  }

  /** Only an identical LUT family and parameter key can reuse an allocation. */
  private cachedLut(nodeId: string, key: string, kind: LutCacheEntry['kind']): Texture | null {
    const cached = this.lutCache.get(nodeId);
    if (!cached || cached.key !== key || cached.kind !== kind) return null;
    this.touchLut(nodeId, cached);
    return cached.texture;
  }

  private touchLut(nodeId: string, entry: LutCacheEntry): void {
    this.lutCache.delete(nodeId);
    this.lutCache.set(nodeId, entry);
  }

  private rememberLut(nodeId: string, entry: LutCacheEntry): void {
    const previous = this.lutCache.get(nodeId);
    this.lutCache.delete(nodeId);
    if (previous && previous.texture !== entry.texture) previous.texture.destroy();
    this.lutCache.set(nodeId, entry);
    while (this.lutCache.size > OpExecutor.MAX_RETAINED_LUTS) {
      const oldest = this.lutCache.entries().next().value as [string, LutCacheEntry] | undefined;
      if (!oldest) return;
      this.lutCache.delete(oldest[0]);
      oldest[1].texture.destroy();
    }
  }

  private apply3dLut(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const assetId = stringParam(node, 'assetId', '');
    const digest = stringParam(node, 'digest', '');
    const asset = this.lutAssets[assetId];
    // A stale/missing/corrupt reference is deliberately an identity pass. It
    // must not guess a replacement color grade or make the document unloadable.
    if (!asset || asset.digest !== digest) return this.copyToTemp(source, width, height);
    return leasePass(this.pool, width, height, (target) => {
      const program = this.program('3d-lut', lut3dFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      this.lut3d(asset).bind(1);
      program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
      program.setUniform('uLut', { kind: 'sampler3D', value: 1 });
      program.setUniform('uDomainMin', asset.domainMin);
      program.setUniform('uDomainMax', asset.domainMax);
      program.setUniform('uLutSize', asset.size);
      this.quad.drawFullscreen(program);
    });
  }

  private lut3d(asset: LutAsset): Texture3D {
    const cached = this.lut3dCache.get(asset.digest);
    if (cached?.key === asset.digest) {
      this.lut3dCache.delete(asset.digest);
      this.lut3dCache.set(asset.digest, cached);
      return cached.texture;
    }
    cached?.texture.destroy();
    const texture = new Texture3D(this.gl, asset.size, asset.data);
    this.lut3dCache.set(asset.digest, { key: asset.digest, texture });
    while (this.lut3dCache.size > MAX_3D_LUT_TEXTURES) {
      const oldest = this.lut3dCache.entries().next().value as [string, Lut3dCacheEntry] | undefined;
      if (!oldest) break;
      this.lut3dCache.delete(oldest[0]);
      oldest[1].texture.destroy();
    }
    return texture;
  }

  private createFramebuffer(width: number, height: number): Framebuffer {
    return Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }

  private program(key: string, fragmentShader: string): Program {
    return this.programCache.get(key, fragmentShader);
  }
}
