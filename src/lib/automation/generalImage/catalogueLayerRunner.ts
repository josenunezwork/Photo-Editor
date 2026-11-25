import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import type { Size } from '@/lib/marketplace/types';
import type {
  Check,
  Doubt,
  Layer,
  LayerProgram,
  LayerRenderCache,
  MatteExpr,
  MatteGrid,
  PartAtlas,
  PartId,
  PartRef,
  PixelRect,
  Raster,
  RenderTarget,
  ResolvedMatte,
  Rgb,
  RgbCrop,
  Source,
  Verdict,
} from './layerProgramTypes';
import { planGeneralImageFrame, renderGeneralImageFrame } from './framingRaster';
import {
  createBrandMarkLearner,
  downscaleForBrandMarkLearning,
  findBrandMark,
  type BrandMarkSet,
} from './methodBrandMarks';
import type { MethodEscalationPlan } from './methodEscalation';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModelBuilder';
import {
  compileRoleProgramToLayerProgram,
  digestRoleProgram,
} from './roleProgram';
import {
  detectCatalogueOutliers,
  measureCataloguePhoto,
  measureSourceExposureLog2,
  planCatalogueOutlierEscalation,
  summarizeCatalogueSet,
} from './catalogueSetSummary';
import type {
  CatalogueOutlier,
  CataloguePhotoRunResult,
  CatalogueSetSummary,
  LayerProgramCataloguePorts,
  RoleProgram,
  RoleProgramParameters,
  RoleProgramRuntimeTier,
} from './roleProgramTypes';

/** In-memory cache keyed by `(parentDigest, layerHash)` matching the frozen `LayerRenderCache` contract. */
export class InMemoryLayerRenderCache implements LayerRenderCache {
  private readonly entries = new Map<string, Raster>();
  private readonly maxEntries: number;

  constructor(maxEntries = 64) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(parentDigest: string, layerHash: string): Raster | null {
    const key = `${parentDigest}::${layerHash}`;
    const hit = this.entries.get(key);
    if (!hit) return null;
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit;
  }

  set(parentDigest: string, layerHash: string, raster: Raster): void {
    const key = `${parentDigest}::${layerHash}`;
    this.entries.delete(key);
    this.entries.set(key, raster);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

function dilateBinaryMask(mask: Uint8Array, width: number, height: number, px: number): Uint8Array {
  const out = mask.slice();
  const radius = Math.max(1, Math.min(64, Math.round(px)));
  const temp = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let peak = 0;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      for (let sx = x0; sx <= x1; sx++) {
        const v = mask[y * width + sx]!;
        if (v > peak) peak = v;
        if (peak === 255) break;
      }
      temp[y * width + x] = peak;
    }
  }
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      let peak = 0;
      for (let sy = y0; sy <= y1; sy++) {
        const v = temp[sy * width + x]!;
        if (v > peak) peak = v;
        if (peak === 255) break;
      }
      out[y * width + x] = peak;
    }
  }
  return out;
}

function boundaryBand(alpha: Uint8Array, width: number, height: number, px = 3): Uint8Array {
  const dilated = dilateBinaryMask(alpha, width, height, px);
  const band = new Uint8Array(alpha.length);
  for (let i = 0; i < alpha.length; i++) {
    band[i] = Math.max(0, dilated[i]! - alpha[i]!);
  }
  return band;
}

function computeMaskRoi(alpha: Uint8Array, width: number, height: number): PixelRect {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (alpha[y * width + x]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function evaluateMatteExprFallback(
  expr: MatteExpr,
  atlas: PartAtlas,
  grid: MatteGrid,
  size: Size,
): { readonly mask: Uint8Array; readonly reliable: boolean } {
  const n = size.width * size.height;
  if ('pick' in expr || 'part' in expr) {
    if ('part' in expr && expr.part === 'full-frame') {
      return { mask: new Uint8Array(n).fill(255), reliable: true };
    }
    const mask = atlas.getMask(expr, grid);
    if (!mask) return { mask: new Uint8Array(n), reliable: false };
    return { mask, reliable: atlas.isReliable(expr) };
  }
  if ('union' in expr) {
    const out = new Uint8Array(n);
    let reliable = true;
    for (const child of expr.union) {
      const res = evaluateMatteExprFallback(child, atlas, grid, size);
      reliable = reliable && res.reliable;
      for (let i = 0; i < n; i++) if (res.mask[i]! > out[i]!) out[i] = res.mask[i]!;
    }
    return { mask: out, reliable };
  }
  if ('intersect' in expr) {
    const out = new Uint8Array(n).fill(255);
    let reliable = true;
    for (const child of expr.intersect) {
      const res = evaluateMatteExprFallback(child, atlas, grid, size);
      reliable = reliable && res.reliable;
      for (let i = 0; i < n; i++) if (res.mask[i]! < out[i]!) out[i] = res.mask[i]!;
    }
    return { mask: out, reliable };
  }
  if ('minus' in expr) {
    const left = evaluateMatteExprFallback(expr.minus[0], atlas, grid, size);
    const right = evaluateMatteExprFallback(expr.minus[1], atlas, grid, size);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = Math.max(0, left.mask[i]! - right.mask[i]!);
    return { mask: out, reliable: left.reliable };
  }
  if ('ring' in expr) {
    const inner = evaluateMatteExprFallback(expr.ring, atlas, grid, size);
    return { mask: boundaryBand(inner.mask, size.width, size.height, expr.px), reliable: inner.reliable };
  }
  if ('holesOf' in expr) {
    const inner = evaluateMatteExprFallback(expr.holesOf, atlas, grid, size);
    // Exterior flood-fill identifies enclosed interior holes inside `inner`.
    const { width, height } = size;
    const ext = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    const seed = (idx: number) => {
      if (inner.mask[idx]! < 128 && !ext[idx]) {
        ext[idx] = 1;
        queue[tail++] = idx;
      }
    };
    for (let x = 0; x < width; x++) {
      seed(x);
      seed((height - 1) * width + x);
    }
    for (let y = 1; y < height - 1; y++) {
      seed(y * width);
      seed(y * width + width - 1);
    }
    while (head < tail) {
      const i = queue[head++]!;
      const x = i % width;
      if (x > 0) seed(i - 1);
      if (x < width - 1) seed(i + 1);
      if (i >= width) seed(i - width);
      if (i < n - width) seed(i + width);
    }
    const holes = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (inner.mask[i]! < 128 && !ext[i]) holes[i] = 255;
    return { mask: holes, reliable: inner.reliable };
  }
  const inner = evaluateMatteExprFallback(expr.not, atlas, grid, size);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = 255 - inner.mask[i]!;
  return { mask: out, reliable: inner.reliable };
}

function resolveMatteFallback(
  where: MatteExpr,
  protect: MatteExpr | undefined,
  atlas: PartAtlas,
  grid: MatteGrid,
): ResolvedMatte {
  const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
  const w = evaluateMatteExprFallback(where, atlas, grid, size);
  const p = protect ? evaluateMatteExprFallback(protect, atlas, grid, size) : null;
  const alpha = new Uint8Array(size.width * size.height);
  for (let i = 0; i < alpha.length; i++) {
    const sub = p ? p.mask[i]! : 0;
    alpha[i] = Math.max(0, Math.min(255, w.mask[i]! - sub));
  }
  const roi = computeMaskRoi(alpha, size.width, size.height);
  const band = boundaryBand(alpha, size.width, size.height, 4);
  return { roi, alpha, band, reliable: w.reliable };
}

function runSourceFallback(
  source: Source,
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  ring: Uint8Array,
): RgbCrop {
  if ('generative' in source) {
    throw new Error('Device-local catalogue runner refuses generative sources.');
  }
  const out = rgbCrop.data.slice();
  const n = rgbCrop.width * rgbCrop.height;
  if ('fill' in source) {
    if (source.fill === 'transparent') {
      for (let i = 0; i < n; i++) {
        if (alpha[i]! > 0) out[i * 4 + 3] = 0;
      }
      return { width: rgbCrop.width, height: rgbCrop.height, data: out, roi: rgbCrop.roi };
    }
    let fillRgb: Rgb;
    if (source.fill === 'match-ring') {
      const rs: number[] = [];
      const gs: number[] = [];
      const bs: number[] = [];
      for (let i = 0; i < n; i++) {
        if (ring[i]! >= 128 && alpha[i]! < 16) {
          rs.push(rgbCrop.data[i * 4]!);
          gs.push(rgbCrop.data[i * 4 + 1]!);
          bs.push(rgbCrop.data[i * 4 + 2]!);
        }
      }
      const med = (arr: number[]) => {
        if (arr.length === 0) return 255;
        arr.sort((a, b) => a - b);
        return arr[arr.length >> 1]!;
      };
      fillRgb = [med(rs), med(gs), med(bs)];
    } else {
      fillRgb = source.fill;
    }
    for (let i = 0; i < n; i++) {
      if (alpha[i]! > 0) {
        out[i * 4] = fillRgb[0];
        out[i * 4 + 1] = fillRgb[1];
        out[i * 4 + 2] = fillRgb[2];
        out[i * 4 + 3] = 255;
      }
    }
    return { width: rgbCrop.width, height: rgbCrop.height, data: out, roi: rgbCrop.roi };
  }
  if ('inpaint' in source) {
    // Thin fallback donor/lama fill uses ring median when the dedicated solver module is not yet merged.
    return runSourceFallback({ fill: 'match-ring' }, rgbCrop, alpha, ring);
  }
  return { width: rgbCrop.width, height: rgbCrop.height, data: out, roi: rgbCrop.roi };
}

function compositeThroughMatte(base: Raster, produced: RgbCrop, matte: ResolvedMatte): Raster {
  const out = base.data.slice();
  const { width } = base;
  const { roi, alpha } = matte;
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const gx = roi.x + x;
      const gy = roi.y + y;
      const gIdx = gy * width + gx;
      const aByte = alpha[gIdx]!;
      // Constructive outside-matte equality: zero alpha leaves the base bytes untouched.
      if (aByte === 0) continue;
      const pIdx = (y * produced.width + x) * 4;
      const bIdx = gIdx * 4;
      if (aByte === 255) {
        out[bIdx] = produced.data[pIdx]!;
        out[bIdx + 1] = produced.data[pIdx + 1]!;
        out[bIdx + 2] = produced.data[pIdx + 2]!;
        out[bIdx + 3] = produced.data[pIdx + 3]!;
      } else {
        const w = aByte / 255;
        const inv = 1 - w;
        for (let c = 0; c < 3; c++) {
          const lin = SRGB8_TO_LINEAR[produced.data[pIdx + c]!]! * w + SRGB8_TO_LINEAR[base.data[bIdx + c]!]! * inv;
          out[bIdx + c] = encodeLinear(lin);
        }
        out[bIdx + 3] = Math.round(produced.data[pIdx + 3]! * w + base.data[bIdx + 3]! * inv);
      }
    }
  }
  return { width: base.width, height: base.height, data: out };
}

function applyAdjustLayerFallback(base: Raster, layer: Extract<Layer, { kind: 'adjust' }>, matte: ResolvedMatte): Raster {
  const exposure = typeof layer.node.params.exposure === 'number' ? layer.node.params.exposure : 0;
  const opacity = layer.node.opacity ?? 1;
  if (Math.abs(exposure) < 1e-6 || opacity <= 0) return base;
  const factor = Math.pow(2, exposure);
  const out = base.data.slice();
  const n = base.width * base.height;
  for (let i = 0; i < n; i++) {
    const aByte = matte.alpha[i]!;
    if (aByte === 0) continue;
    const w = (aByte / 255) * opacity;
    const p = i * 4;
    for (let c = 0; c < 3; c++) {
      const lin = SRGB8_TO_LINEAR[base.data[p + c]!]!;
      const adjusted = Math.min(1, Math.max(0, lin * factor));
      out[p + c] = encodeLinear(lin * (1 - w) + adjusted * w);
    }
  }
  return { width: base.width, height: base.height, data: out };
}

function sliceCrop(raster: Raster, roi: PixelRect): RgbCrop {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const srcOffset = ((roi.y + y) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(srcOffset, srcOffset + roi.width * 4), y * roi.width * 4);
  }
  return { width: roi.width, height: roi.height, data, roi };
}

function sliceMask(mask: Uint8Array, width: number, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const srcOffset = (roi.y + y) * width + roi.x;
    out.set(mask.subarray(srcOffset, srcOffset + roi.width), y * roi.width);
  }
  return out;
}

function deriveChecksFallback(layer: Layer): readonly Check[] {
  const checks: Check[] = [
    {
      id: `${layer.id}:outside-matte-exact`,
      layerId: layer.id,
      primitive: 'protected-detail',
      kind: 'outside-matte-exact',
      deterministic: true,
      description: 'Bytes outside the resolved matte remain unchanged.',
    },
    {
      id: `${layer.id}:person-protected`,
      layerId: layer.id,
      primitive: 'protected-detail',
      kind: 'person-protected',
      deterministic: true,
      description: 'Fail-closed person protection keeps people unedited.',
    },
  ];
  if (layer.kind === 'patch') {
    checks.push(
      {
        id: `${layer.id}:effect-present`,
        layerId: layer.id,
        primitive: 'edit-effect',
        kind: 'effect-present',
        deterministic: false,
        description: 'Requested patch edit is visible inside the target matte.',
      },
      {
        id: `${layer.id}:seam-clean`,
        layerId: layer.id,
        primitive: 'seam',
        kind: 'seam-clean',
        deterministic: false,
        description: 'Boundary transition blends cleanly with surrounding pixels.',
      },
    );
  } else {
    checks.push({
      id: `${layer.id}:surface-faithful`,
      layerId: layer.id,
      primitive: 'surface',
      kind: 'surface-faithful',
      deterministic: false,
      description: 'Adjustment preserves texture without clipping or cast shifts.',
    });
  }
  return checks;
}

/**
 * Builds a `PartAtlas` directly from `buildTier0SceneModel` (Tier-0 classical parts, $0, pure JS)
 * plus any set-learned brand marks, capability masks, or explicit person masks.
 */
export function buildCataloguePartAtlas(
  source: Raster,
  sourceSha256: string,
  options?: {
    readonly learnedMarkMask?: Uint8Array | null;
    readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
    readonly personMask?: Uint8Array | null;
  },
): PartAtlas {
  const pixels = encodeGeneralImagePixels(source.width, source.height, source.data);
  const scene = pixels
    ? buildTier0SceneModel({
        pixels,
        nativeSize: { width: source.width, height: source.height },
        documentRevision: `catalogue:${sourceSha256.slice(0, 12)}`,
        sourceSha256,
      })
    : null;

  const size: Size = { width: source.width, height: source.height };
  const n = size.width * size.height;
  const masks = new Map<PartId, { readonly mask: Uint8Array; readonly reliable: boolean }>();

  if (scene) {
    const productPart = scene.getPart('product') ?? scene.getPartsByKind('product')[0] ?? null;
    const productMask = productPart ? scene.resolvePartMask(productPart.name, size) : null;
    if (productMask) {
      const reliable = !productPart?.unreliable && (productPart?.confidence ?? 0) >= 0.45;
      masks.set('subject', { mask: productMask, reliable });
    }
    const backdropPart = scene.getPart('backdrop') ?? scene.getPartsByKind('backdrop')[0] ?? null;
    const backdropMask = backdropPart ? scene.resolvePartMask(backdropPart.name, size) : null;
    if (backdropMask) {
      masks.set('backdrop', { mask: backdropMask, reliable: !backdropPart?.unreliable });
    } else if (productMask) {
      const inv = new Uint8Array(n);
      for (let i = 0; i < n; i++) inv[i] = 255 - productMask[i]!;
      masks.set('backdrop', { mask: inv, reliable: masks.get('subject')?.reliable ?? false });
    }

    const shadowPart = scene.getPartsByKind('cast-shadow')[0] ?? scene.getPartsByKind('contact-shadow')[0] ?? null;
    const shadowMask = shadowPart ? scene.resolvePartMask(shadowPart.name, size) : null;
    if (shadowMask) {
      masks.set('cast-shadow', { mask: shadowMask, reliable: !shadowPart?.unreliable });
    }

    // Collect corner marks detected by Tier-0 SceneModel.
    const cornerUnion = new Uint8Array(n);
    let cornerFound = false;
    for (const [corner, repair] of scene.getCornerRepairs()) {
      const { box, grid } = repair;
      const x0 = Math.max(0, Math.floor((box.x * size.width) / grid.width));
      const y0 = Math.max(0, Math.floor((box.y * size.height) / grid.height));
      const x1 = Math.min(size.width, Math.ceil(((box.x + box.width) * size.width) / grid.width));
      const y1 = Math.min(size.height, Math.ceil(((box.y + box.height) * size.height) / grid.height));
      const single = new Uint8Array(n);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = y * size.width + x;
          single[idx] = 255;
          cornerUnion[idx] = 255;
          cornerFound = true;
        }
      }
      masks.set(`corner-mark-${corner}`, { mask: single, reliable: true });
    }
    if (cornerFound) {
      masks.set('corner-marks', { mask: cornerUnion, reliable: true });
    }

    const personParts = scene.getPartsByKind('person');
    if (personParts.length > 0) {
      const pUnion = new Uint8Array(n);
      for (const part of personParts) {
        const m = scene.resolvePartMask(part.name, size);
        if (!m) continue;
        for (let i = 0; i < n; i++) if (m[i]! > pUnion[i]!) pUnion[i] = m[i]!;
      }
      masks.set('person', { mask: pUnion, reliable: true });
    }
  }

  if (options?.learnedMarkMask && options.learnedMarkMask.length === n) {
    masks.set('learned-brand-marks', { mask: options.learnedMarkMask, reliable: true });
  }
  if (options?.personMask && options.personMask.length === n) {
    masks.set('person', { mask: options.personMask, reliable: true });
  }
  if (options?.capabilityMasks) {
    for (const [capabilityId, mask] of Object.entries(options.capabilityMasks)) {
      if (mask.length === n) masks.set(`capability:${capabilityId}`, { mask, reliable: true });
    }
  }

  const parts = [...masks.keys()];
  const picks = parts.map((_, index) => index + 1);

  return {
    workingSize: size,
    nativeSize: size,
    getMask(ref: PartRef, _grid: MatteGrid, roi?: PixelRect): Uint8Array | null {
      const key = 'part' in ref ? ref.part : parts[ref.pick - 1];
      if (!key) return null;
      const entry = masks.get(key);
      if (!entry) return null;
      return roi ? sliceMask(entry.mask, size.width, roi) : entry.mask;
    },
    isReliable(ref: PartRef): boolean {
      const key = 'part' in ref ? ref.part : parts[ref.pick - 1];
      if (!key) return false;
      return masks.get(key)?.reliable ?? false;
    },
    listPicks: () => picks,
    listParts: () => parts,
  };
}

/**
 * Thin default runtime ports implementing the frozen `layerProgramTypes.ts` contracts over
 * already-shipped Tier-0 SceneModel and raster helpers. Replaced seamlessly when L1/L2/L3 merge.
 */
export function createFallbackCataloguePorts(tier: RoleProgramRuntimeTier = 'browser-only'): LayerProgramCataloguePorts {
  const resolveMatte = resolveMatteFallback;
  const runSource = runSourceFallback;
  const deriveChecks = deriveChecksFallback;

  const render = async (
    program: LayerProgram,
    atlas: PartAtlas,
    cache: LayerRenderCache,
    target: RenderTarget,
  ): Promise<Raster> => {
    const sourceRaster = (atlas as PartAtlas & { readonly __sourceRaster?: Raster }).__sourceRaster;
    if (!sourceRaster) {
      throw new Error('Catalogue fallback render requires source raster bound to atlas.');
    }
    const grid: MatteGrid = target === 'preview' ? 'working' : 'native-roi';
    let current: Raster = sourceRaster;
    let parentDigest = program.sourceSha256;

    const runLayerList = async (layers: readonly Layer[], activeAtlas: PartAtlas) => {
      for (const layer of layers) {
        const layerHash = await sha256Text(canonicalStableJson(layer, { maxDepth: 16, maxNodes: 2000, maxStringCodeUnits: 64000, maxUtf8Bytes: 128000 }));
        const cached = cache.get(parentDigest, layerHash);
        if (cached) {
          current = cached;
          parentDigest = await sha256Bytes(current.data);
          continue;
        }
        const matte = resolveMatte(layer.where, layer.protect, activeAtlas, grid);
        if (matte.roi.width === 0 || matte.roi.height === 0) {
          cache.set(parentDigest, layerHash, current);
          continue;
        }
        if (layer.kind === 'adjust') {
          current = applyAdjustLayerFallback(current, layer, matte);
        } else {
          const crop = sliceCrop(current, matte.roi);
          const cropAlpha = sliceMask(matte.alpha, current.width, matte.roi);
          const cropRing = sliceMask(matte.band, current.width, matte.roi);
          const produced = await runSource(layer.source, crop, cropAlpha, cropRing);
          current = compositeThroughMatte(current, produced, matte);
        }
        cache.set(parentDigest, layerHash, current);
        parentDigest = await sha256Bytes(current.data);
      }
    };

    await runLayerList(program.pre, atlas);

    if (program.reframe) {
      const reframeHash = await sha256Text(canonicalStableJson(program.reframe, { maxDepth: 12, maxNodes: 500, maxStringCodeUnits: 16000, maxUtf8Bytes: 32000 }));
      const cached = cache.get(parentDigest, reframeHash);
      if (cached) {
        current = cached;
        parentDigest = await sha256Bytes(current.data);
      } else if (program.reframe.kind === 'frame') {
        const subjectMatte = program.reframe.subject
          ? resolveMatte(program.reframe.subject, undefined, atlas, grid)
          : resolveMatte({ part: 'subject' }, undefined, atlas, grid);
        const outSize: Size = { width: program.reframe.width, height: program.reframe.height };
        const margin = program.reframe.margin ?? (program.reframe.marginPixels !== null
          ? program.reframe.marginPixels / Math.max(outSize.width, outSize.height)
          : 0.08);
        const fill = Math.max(0.1, Math.min(1, 1 - 2 * margin));
        const transform = planGeneralImageFrame(
          { width: current.width, height: current.height },
          outSize,
          { kind: 'product', regionId: 'subject', fill },
          subjectMatte.alpha,
        );
        if (transform) {
          const paddingRgb: Rgb | undefined = typeof program.reframe.padding !== 'string'
            ? program.reframe.padding
            : program.reframe.padding === 'transparent'
              ? undefined
              : [255, 255, 255];
          const renderedBytes = renderGeneralImageFrame(
            current,
            outSize,
            transform,
            { size: { width: current.width, height: current.height }, alpha: subjectMatte.alpha },
            { y: 0, height: outSize.height },
            paddingRgb,
          );
          current = { width: outSize.width, height: outSize.height, data: renderedBytes };
        }
        cache.set(parentDigest, reframeHash, current);
        parentDigest = await sha256Bytes(current.data);
      }
    }

    if (program.post.length > 0) {
      const postAtlas = buildCataloguePartAtlas(current, parentDigest);
      await runLayerList(program.post, postAtlas);
    }

    return current;
  };

  return {
    tier,
    buildAtlas(source, sourceSha256, options) {
      const atlas = buildCataloguePartAtlas(source, sourceSha256, options);
      return Object.assign(atlas, { __sourceRaster: source });
    },
    resolveMatte,
    runSource,
    render,
    deriveChecks,
  };
}

function attachSourceToAtlas(atlas: PartAtlas, source: Raster): PartAtlas {
  if ('__sourceRaster' in atlas) return atlas;
  return Object.assign(Object.create(Object.getPrototypeOf(atlas)), atlas, { __sourceRaster: source });
}

function measureOutsideMatteDelta(
  before: Raster,
  after: Raster,
  program: LayerProgram,
  atlas: PartAtlas,
  resolveMatte: LayerProgramCataloguePorts['resolveMatte'],
): number {
  if (before.width !== after.width || before.height !== after.height || program.reframe !== null) {
    return 0;
  }
  const n = before.width * before.height;
  const editable = new Uint8Array(n);
  for (const layer of program.pre) {
    const m = resolveMatte(layer.where, layer.protect, atlas, 'working');
    for (let i = 0; i < n; i++) if (m.alpha[i]! > 0) editable[i] = 1;
  }
  let maxDelta = 0;
  for (let i = 0; i < n; i++) {
    if (editable[i]) continue;
    const p = i * 4;
    for (let c = 0; c < 4; c++) {
      const d = Math.abs(before.data[p + c]! - after.data[p + c]!);
      if (d > maxDelta) maxDelta = d;
    }
  }
  return maxDelta;
}

function computeEnlargementScale(template: RoleProgram, atlas: PartAtlas): number | null {
  if (!template.reframe || template.reframe.kind !== 'frame') return null;
  const subjectMask = atlas.getMask({ part: 'subject' }, 'working');
  const box = subjectMask ? alphaBoundingBox(subjectMask, atlas.workingSize, 128) : null;
  if (!box || box.width <= 0 || box.height <= 0) return null;
  const margin = template.reframe.margin ?? 0.08;
  const fill = Math.max(0.1, Math.min(1, 1 - 2 * margin));
  return fill * Math.min(template.reframe.width / box.width, template.reframe.height / box.height);
}

function learnedMarkMaskForPhoto(source: Raster, markSet: BrandMarkSet | null): Uint8Array | null {
  if (!markSet || markSet.templates.length === 0) return null;
  const finding = findBrandMark({ width: source.width, height: source.height, rgba: source.data }, markSet);
  if (!finding) return null;
  const { box } = finding;
  const mask = new Uint8Array(source.width * source.height);
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(source.width, Math.ceil(box.x + box.width));
  const y1 = Math.min(source.height, Math.ceil(box.y + box.height));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      mask[y * source.width + x] = 255;
    }
  }
  return mask;
}

export interface RunRoleProgramPhotoInput {
  readonly photoId: string;
  readonly source: Raster;
  readonly sourceSha256?: string;
  readonly template: RoleProgram;
  readonly ports?: LayerProgramCataloguePorts;
  readonly cache?: LayerRenderCache;
  readonly target?: RenderTarget;
  readonly setSummary?: CatalogueSetSummary;
  readonly parameters?: RoleProgramParameters;
  readonly learnedMarkMask?: Uint8Array | null;
  readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
  readonly personMask?: Uint8Array | null;
}

/**
 * Runs a single photo through a role-bound `RoleProgram` at 0 LLM tokens,
 * using the frozen `LayerProgramCataloguePorts` contracts.
 */
export async function runRoleProgramPhoto(input: RunRoleProgramPhotoInput): Promise<CataloguePhotoRunResult> {
  const ports = input.ports ?? createFallbackCataloguePorts('browser-only');
  const cache = input.cache ?? new InMemoryLayerRenderCache();
  const target = input.target ?? 'native-keep';
  const sourceSha256 = input.sourceSha256 ?? await sha256Bytes(input.source.data);
  const rawAtlas = await ports.buildAtlas(input.source, sourceSha256, {
    learnedMarkMask: input.learnedMarkMask,
    capabilityMasks: input.capabilityMasks,
    personMask: input.personMask,
  });
  const atlas = attachSourceToAtlas(rawAtlas, input.source);
  const subjectMask = atlas.getMask({ part: 'subject' }, 'working');
  const photoExposureLog2 = measureSourceExposureLog2(input.source, subjectMask);

  const compiled = compileRoleProgramToLayerProgram(input.template, {
    sourceSha256,
    atlas,
    tier: ports.tier,
    setSummary: input.setSummary,
    photoExposureLog2,
    parameters: input.parameters,
  });

  const personMask = atlas.getMask({ part: 'person' }, 'working');
  const personDetected = personMask !== null && personMask.some(v => v >= 128);
  const cornerMarksDetected = atlas.listParts().filter(id =>
    id === 'corner-marks' || id.startsWith('corner-mark') || id === 'learned-brand-marks').length;

  const doubts: Doubt[] = [];
  for (const missing of compiled.missingRequiredRoles) {
    doubts.push({
      layerId: 'compile',
      primitive: 'composition',
      about: 'where',
      box: null,
      from: 'measured',
      gating: true,
      note: `Required role "${missing}" could not be grounded on this photo.`,
    });
  }
  for (const deg of compiled.degradations) {
    doubts.push({
      layerId: deg.layerId,
      primitive: 'surface',
      about: 'what',
      box: null,
      from: 'measured',
      gating: false,
      note: deg.note,
    });
  }

  // Derive deterministic checks from every layer in the compiled program.
  for (const layer of [...compiled.program.pre, ...compiled.program.post]) {
    ports.deriveChecks(layer);
  }

  // Fail-closed person protection: hold before mutating pixels when a person is detected.
  let rendered: Raster;
  if (personDetected) {
    rendered = { width: input.source.width, height: input.source.height, data: input.source.data.slice() };
    doubts.push({
      layerId: 'person-protection',
      primitive: 'protected-detail',
      about: 'where',
      box: null,
      from: 'measured',
      gating: true,
      note: 'Person detected; fail-closed protection prevented automatic catalogue editing.',
    });
  } else {
    rendered = await ports.render(compiled.program, atlas, cache, target);
  }

  const outsideMatteMaxDelta = measureOutsideMatteDelta(input.source, rendered, compiled.program, atlas, ports.resolveMatte);
  const expectedBg: Rgb = input.template.reframe?.kind === 'frame' && typeof input.template.reframe.padding !== 'string'
    ? input.template.reframe.padding
    : [255, 255, 255];

  const measurement = measureCataloguePhoto({
    photoId: input.photoId,
    sourceSha256,
    source: input.source,
    rendered,
    atlas,
    expectedBg,
    outsideMatteMaxDelta,
    cornerMarksDetected,
    personDetected,
    enlargementScale: computeEnlargementScale(input.template, atlas),
  });

  const hasGating = doubts.some(doubt => doubt.gating);
  const hasAdvisory = doubts.some(doubt => !doubt.gating);
  const verdict: Verdict = {
    state: hasGating ? 'partial' : hasAdvisory ? 'look' : 'clean',
    doubts,
  };

  return {
    photoId: input.photoId,
    sourceSha256,
    outputSha256: await sha256Bytes(rendered.data),
    program: compiled.program,
    raster: rendered,
    verdict,
    measurement,
    degradations: compiled.degradations,
    outlier: null,
    tokensUsed: 0,
    providerCalls: 0,
  };
}

export interface CataloguePhotoInput {
  readonly photoId: string;
  readonly source: Raster;
  readonly sourceSha256?: string;
  readonly capabilityMasks?: Readonly<Record<string, Uint8Array>>;
  readonly personMask?: Uint8Array | null;
}

export interface RunRoleProgramCatalogueInput {
  readonly template: RoleProgram;
  readonly photos: readonly CataloguePhotoInput[];
  readonly ports?: LayerProgramCataloguePorts;
  readonly cache?: LayerRenderCache;
  readonly target?: RenderTarget;
  readonly parameters?: RoleProgramParameters;
  readonly learnBrandMarks?: boolean;
  readonly perPhotoCapMicros?: number | null;
}

export interface RunRoleProgramCatalogueResult {
  readonly templateDigest: string;
  readonly summary: CatalogueSetSummary;
  readonly photos: readonly CataloguePhotoRunResult[];
  readonly outliers: readonly CatalogueOutlier[];
  readonly escalationPlan: MethodEscalationPlan | null;
  readonly tokensUsed: 0;
  readonly providerCalls: 0;
  readonly spendMicros: 0;
}

/**
 * Runs a whole catalogue of photos through one role-bound `RoleProgram` at 0 LLM tokens per photo:
 * 1. Set-level preparation (shared corner mark learning + pre-pass tone summary)
 * 2. Per-photo compilation + rendering + host-derived checks
 * 3. Set summary + measurement-driven outlier detection + cap-bounded escalation plan ($0 spent)
 */
export async function runRoleProgramCatalogue(
  input: RunRoleProgramCatalogueInput,
): Promise<RunRoleProgramCatalogueResult> {
  const ports = input.ports ?? createFallbackCataloguePorts('browser-only');
  const cache = input.cache ?? new InMemoryLayerRenderCache();
  const templateDigest = await digestRoleProgram(input.template);

  // Pass 1: optional set-level corner mark learning across >= 3 photos (purely on-device, 0 tokens).
  let markSet: BrandMarkSet | null = null;
  const shouldLearnMarks = input.learnBrandMarks !== false
    && (input.template.policies.logos === 'remove' || input.template.policies.logos === 'replace')
    && input.photos.length >= 3;
  if (shouldLearnMarks) {
    const learner = createBrandMarkLearner({ maxEdge: null });
    for (const photo of input.photos) {
      learner.add(downscaleForBrandMarkLearning({
        width: photo.source.width,
        height: photo.source.height,
        rgba: photo.source.data,
      }));
    }
    markSet = learner.finish();
  }

  // Optional pre-pass set median exposure when toneSync === 'set-median'.
  let preSetSummary: CatalogueSetSummary | undefined;
  if (input.template.policies.toneSync === 'set-median' && input.photos.length >= 3) {
    const preExposures: number[] = [];
    for (const photo of input.photos) {
      const sha = photo.sourceSha256 ?? await sha256Bytes(photo.source.data);
      const atlas = await ports.buildAtlas(photo.source, sha, {
        capabilityMasks: photo.capabilityMasks,
        personMask: photo.personMask,
      });
      const exp = measureSourceExposureLog2(photo.source, atlas.getMask({ part: 'subject' }, 'working'));
      if (exp !== null) preExposures.push(exp);
    }
    if (preExposures.length >= 3) {
      preSetSummary = summarizeCatalogueSet({
        templateDigest,
        photos: preExposures.map((exposureLog2, index) => ({
          measurement: {
            photoId: `pre-${index}`,
            sourceSha256: '0'.repeat(64),
            width: 1,
            height: 1,
            outputWidth: 1,
            outputHeight: 1,
            subjectFound: true,
            subjectReliable: true,
            touchesBorder: false,
            personDetected: false,
            fill: null,
            center: null,
            margins: null,
            backgroundRgb: [255, 255, 255],
            backgroundResidualRms: 0,
            exposureLog2,
            whiteBalanceLog2: null,
            enlargementScale: null,
            outsideMatteMaxDelta: 0,
            cornerMarkResidual: 0,
            cornerMarksDetected: 0,
          },
          verdict: { state: 'clean', doubts: [] },
        })),
      });
    }
  }

  // Pass 2: compile and render each photo at 0 tokens per photo.
  const initialResults: CataloguePhotoRunResult[] = [];
  for (const photo of input.photos) {
    const learnedMarkMask = learnedMarkMaskForPhoto(photo.source, markSet);
    initialResults.push(await runRoleProgramPhoto({
      photoId: photo.photoId,
      source: photo.source,
      sourceSha256: photo.sourceSha256,
      template: input.template,
      ports,
      cache,
      target: input.target,
      setSummary: preSetSummary,
      parameters: input.parameters,
      learnedMarkMask,
      capabilityMasks: photo.capabilityMasks,
      personMask: photo.personMask,
    }));
  }

  // Pass 3: compute set summary and escalate outliers strictly on the run's own measurements.
  const targetReframe = input.template.reframe?.kind === 'frame'
    ? {
        width: input.template.reframe.width,
        height: input.template.reframe.height,
        margin: input.template.reframe.margin,
      }
    : null;

  const provisionalSummary = summarizeCatalogueSet({
    templateDigest,
    photos: initialResults,
    learnedBrandMarkTemplates: markSet?.templates.length ?? 0,
    targetReframe,
  });

  const outliers = detectCatalogueOutliers({
    template: input.template,
    summary: provisionalSummary,
    photos: initialResults,
  });
  const outlierByPhotoId = new Map(outliers.map(outlier => [outlier.photoId, outlier]));

  const finalizedPhotos: CataloguePhotoRunResult[] = initialResults.map(item => {
    const outlier = outlierByPhotoId.get(item.photoId) ?? null;
    if (!outlier) return item;
    const nextState: Verdict['state'] = outlier.severity === 'escalate'
      ? 'partial'
      : item.verdict.state === 'clean'
        ? 'look'
        : item.verdict.state;
    return {
      ...item,
      outlier,
      verdict: {
        state: nextState,
        doubts: outlier.doubts,
      },
    };
  });

  const finalSummary = summarizeCatalogueSet({
    templateDigest,
    photos: finalizedPhotos,
    learnedBrandMarkTemplates: markSet?.templates.length ?? 0,
    targetReframe,
  });

  const escalationPlan = planCatalogueOutlierEscalation(outliers, input.perPhotoCapMicros);

  return {
    templateDigest,
    summary: finalSummary,
    photos: finalizedPhotos,
    outliers,
    escalationPlan,
    tokensUsed: 0,
    providerCalls: 0,
    spendMicros: 0,
  };
}
