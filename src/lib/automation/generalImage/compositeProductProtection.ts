import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { collectMatteRefs, computeHolesOf, projectWriteScope } from './matteExpr';
import type { Layer, PartAtlas, PartRef, PixelRect } from './layerProgramTypes';
import { GENERAL_IMAGE_REMOVAL_GRID } from './operationRemoval';
import type { GeneralImagePixels } from './types';
import { resamplePermissionMaskAlpha8 } from './wholePhotoScale';

interface ProductMask {
  readonly size: Size;
  readonly alpha: Uint8Array;
  /** The matte's own soft edge, present only when the silhouette has partial coverage. */
  readonly softEdge?: CompositeSoftEdge;
}

interface CompositeSoftEdge {
  /** 8-bit matte coverage on the interior grid. */
  readonly coverage: Uint8Array;
  /** Widest writable rim in pixels, fixed when the product was resolved so crops agree with the whole. */
  readonly capPx: number;
}

interface CompositeProductProtection {
  readonly interior: ProductMask;
  readonly subjectRef: PartRef | null;
  readonly writeLimit: (roi: PixelRect, size: Size) => Uint8Array;
}

export function isGroundCompositeLayer(layer: Layer): boolean {
  return layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'ground-composite';
}

function boxedProduct(layer: Layer, size: Size): Uint8Array | null {
  if (layer.kind !== 'patch' || !('op' in layer.source) || layer.source.op !== 'ground-composite') return null;
  const params = layer.source.params;
  if (!params || typeof params !== 'object') return null;
  const { left, top, right, bottom } = params as Record<string, unknown>;
  if (typeof left !== 'number' || typeof top !== 'number' || typeof right !== 'number' || typeof bottom !== 'number') return null;
  const x0 = Math.max(0, Math.floor(left * size.width / GENERAL_IMAGE_REMOVAL_GRID));
  const x1 = Math.min(size.width, Math.ceil(right * size.width / GENERAL_IMAGE_REMOVAL_GRID));
  const y0 = Math.max(0, Math.floor(top * size.height / GENERAL_IMAGE_REMOVAL_GRID));
  const y1 = Math.min(size.height, Math.ceil(bottom * size.height / GENERAL_IMAGE_REMOVAL_GRID));
  const mask = new Uint8Array(size.width * size.height);
  for (let y = y0; y < y1; y += 1) mask.fill(255, y * size.width + x0, y * size.width + x1);
  return mask;
}

const compositeSubjectKind = /^(?:product|product-subpart|custom|person)$/u;
const compositeFloorLabel = /\b(?:floor|ground|concrete|pavement|surface)\s*$/iu;

function compositeSubjectRefs(atlas: PartAtlas, grounding: Layer, layers: readonly Layer[]): PartRef[] {
  const parts = atlas.listPartMeta?.() ?? [];
  const subjects = parts.filter(part => compositeSubjectKind.test(part.kind)
    && (part.kind !== 'custom' || !compositeFloorLabel.test(part.label)));
  const explicitSubject = (layer: Layer): { part: string }[] => {
    const { where } = layer;
    const excluded = 'minus' in where ? where.minus[1] : 'not' in where ? where.not : undefined;
    if (!excluded || !('part' in excluded || 'pick' in excluded)) return [];
    const meta = atlas.getPartMeta?.(excluded);
    return meta && subjects.some(part => part.id === meta.id) && meta.kind !== 'product-subpart'
      ? [{ part: meta.id }] : [];
  };
  const explicit = new Set(layers.filter(layer => layer !== grounding).flatMap(explicitSubject).map(ref => ref.part));
  return [
    ...explicitSubject(grounding),
    ...(explicit.size === 1 ? [...explicit].map(part => ({ part })) : []),
    ...['product', 'subject'].filter(id => atlas.listParts().includes(id)).map(part => ({ part })),
    ...subjects.filter(part => part.kind === 'product').map(part => ({ part: part.id })),
    ...subjects.map(part => ({ part: part.id })),
  ];
}

function subjectMask(alpha: Uint8Array, size: Size, includeHoles: boolean): Uint8Array {
  const solid = alpha.map(value => value ? 255 : 0);
  const bounds = includeHoles ? alphaBoundingBox(solid, size, 1) : null;
  if (!bounds || bounds.width < 3 || bounds.height < 3) return solid;
  const cropped = projectWriteScope(solid, size, size, bounds);
  const holes = computeHolesOf(cropped, bounds.width, bounds.height);
  for (let y = 0; y < bounds.height; y++) {
    const row = (bounds.y + y) * size.width + bounds.x;
    for (let x = 0; x < bounds.width; x++) {
      if (holes[y * bounds.width + x]) solid[row + x] = 255;
    }
  }
  return solid;
}

/** The product matte sets the boundary. Colour similarity to the destination grants no write permission. */
export function resolveCompositeProduct(
  atlas: PartAtlas, grounding: Layer, layers: readonly Layer[],
  scope?: Readonly<{ size: Size; nativeRect?: PixelRect }> | null,
): CompositeProductProtection | null {
  const size = Object.freeze({ ...(scope?.size ?? atlas.nativeSize) });
  const { width, height } = size;
  const nativeGrid = atlas.nativeSilhouetteSize ?? atlas.nativeSize;
  const cropGrid = nativeGrid.width !== width || nativeGrid.height !== height;
  const crop = scope?.nativeRect;
  const nativeCrop = cropGrid && crop && crop.width === width && crop.height === height
    && crop.x >= 0 && crop.y >= 0 && crop.x + width <= nativeGrid.width && crop.y + height <= nativeGrid.height ? crop : undefined;
  let projectedWorking = false;
  let subjectRef: PartRef | null = null;
  let grounded: Uint8Array | null = null;
  for (const ref of compositeSubjectRefs(atlas, grounding, layers)) {
    if (!atlas.isReliable(ref)) continue;
    const native = !cropGrid || nativeCrop
      ? atlas.getNativeSilhouette?.(ref, nativeCrop) ?? atlas.getMask(ref, 'native-roi', nativeCrop)
      : null;
    if (native?.length === width * height && (native.some(Boolean) || (nativeCrop && atlas.getMask(ref, 'working')?.some(Boolean)))) {
      subjectRef = ref;
      grounded = native;
      break;
    }
    if (!cropGrid) continue;
    const working = atlas.getMask(ref, 'working');
    if (working?.length === atlas.workingSize.width * atlas.workingSize.height && working.some(Boolean)) {
      subjectRef = ref;
      grounded = working;
      projectedWorking = true;
      break;
    }
  }
  // Area captures are crop-local even when the scene atlas reports the document size.
  // Transfer coverage from the crop's working matte without making an edge pixel writable.
  const matte = grounded && projectedWorking
    ? projectWriteScope(grounded.map(value => value ? 0 : 255), atlas.workingSize, size, { x: 0, y: 0, ...size })
      .map(value => value ? 0 : 255)
    : grounded;
  const hasMatte = matte?.length === width * height;
  const product = hasMatte ? matte : boxedProduct(grounding, size);
  if (!product || (!hasMatte && !product.some(Boolean))) return null;
  // An enclosed gap can be missing subject coverage. A layer with an aperture target
  // can still edit the opening while the surrounding product stays protected.
  const subjectId = subjectRef && ('part' in subjectRef ? subjectRef.part : atlas.getPartMeta?.(subjectRef)?.id);
  const editsOpenings = layers.some(({ where }) => ('holesOf' in where
    && collectMatteRefs(where.holesOf).some(ref => ('part' in ref ? ref.part : atlas.getPartMeta?.(ref)?.id) === subjectId))
    || (('part' in where || 'pick' in where) && atlas.getPartMeta?.(where)?.kind === 'interior-hole'));
  const interior = subjectMask(product, size, !editsOpenings);
  const softEdge = hasMatte && matte && !projectedWorking ? measureSoftEdge(matte, interior, size) : undefined;
  const exterior = interior.map(value => 255 - value);
  const workingMatte = hasMatte && !cropGrid && subjectRef && atlas.getNativeSilhouette
    ? atlas.getMask(subjectRef, 'working') : null;
  const workingExterior = workingMatte && subjectMask(workingMatte, atlas.workingSize, !editsOpenings).map(value => 255 - value);
  return {
    interior: softEdge ? { size, alpha: interior, softEdge } : { size, alpha: interior },
    subjectRef: hasMatte ? subjectRef : null,
    writeLimit: (roi, target) => {
      const limit = workingExterior && target.width === atlas.workingSize.width
        && target.height === atlas.workingSize.height && (size.width !== target.width || size.height !== target.height)
        ? projectWriteScope(workingExterior, atlas.workingSize, target, roi)
        : projectWriteScope(exterior, size, target, roi);
      if (softEdge && (size.width !== target.width || size.height !== target.height)
        && roi.x === 0 && roi.y === 0 && roi.width === target.width && roi.height === target.height) {
        projectedLimits.set(target, { exterior: limit, coverage: softEdge.coverage, capPx: softEdge.capPx, from: size });
      }
      return limit;
    },
  };
}

export type CompositeProductInterior = ProductMask;

/** Pixels of the anti-aliased rim that may be unmixed; everything deeper stays byte-identical. */
const COMPOSITE_RIM_PX = 2;
/** A soft matte may widen the rim by this much per megapixel-scale step (linear size relative to 1 MP). */
const COMPOSITE_SOFT_RIM_STEP_PX = 2;

/** Interiors keyed by alpha: the runner's preview rebuilds `{ size, alpha }` around the same array. */
const softEdges = new WeakMap<Uint8Array, CompositeSoftEdge>();

interface ProjectedLimit {
  readonly exterior: Uint8Array;
  readonly coverage: Uint8Array;
  readonly capPx: number;
  readonly from: Size;
}

/**
 * Whole-grid write limits on another grid, keyed by the target raster. The runner's preview builds
 * its interior from this limit and restores against the same raster, so the soft edge follows it.
 */
const projectedLimits = new WeakMap<object, ProjectedLimit>();

/**
 * The soft edge on the projected grid: coverage projected the way the interior's limit is, and the
 * cap scaled by the grid ratio (floored, so the preview rim never reaches deeper than native Keep's).
 */
function projectedSoftEdge(target: object, interior: CompositeProductInterior): CompositeSoftEdge | undefined {
  const projected = projectedLimits.get(target);
  const { size, alpha } = interior;
  if (!projected || projected.exterior.length !== alpha.length) return undefined;
  for (let i = 0; i < alpha.length; i++) if (alpha[i] !== (projected.exterior[i] ? 0 : 255)) return undefined;
  const ratio = Math.min(size.width / projected.from.width, size.height / projected.from.height);
  const capPx = Math.floor(projected.capPx * ratio);
  if (capPx <= COMPOSITE_RIM_PX) return undefined;
  const coverage = projectWriteScope(projected.coverage, projected.from, size, { x: 0, y: 0, ...size });
  return { coverage, capPx };
}

function measureSoftEdge(matte: Uint8Array, interior: Uint8Array, size: Size): CompositeSoftEdge | undefined {
  if (!interior.some((value, i) => value && matte[i]! > 0 && matte[i]! < 255)) return undefined;
  const step = Math.max(1, Math.ceil(Math.sqrt(size.width * size.height / 1_000_000)));
  const softEdge = Object.freeze({ coverage: matte, capPx: COMPOSITE_RIM_PX + COMPOSITE_SOFT_RIM_STEP_PX * step });
  softEdges.set(interior, softEdge);
  return softEdge;
}

function erodeRows(mask: Uint8Array, width: number, height: number, radius: number, vertical: boolean): Uint8Array {
  const out = new Uint8Array(mask.length);
  const [lines, length] = vertical ? [width, height] : [height, width];
  const at = (line: number, k: number) => vertical ? k * width + line : line * width + k;
  for (let line = 0; line < lines; line++) {
    // Distance to the previous empty sample; the image border counts as product.
    let run = 0;
    const left = new Int32Array(length);
    for (let k = 0; k < length; k++) { run = mask[at(line, k)] ? run + 1 : 0; left[k] = run; }
    run = 0;
    for (let k = length - 1; k >= 0; k--) {
      run = mask[at(line, k)] ? run + 1 : 0;
      const reachLeft = left[k]! > radius || left[k] === k + 1;
      const reachRight = run > radius || run === length - k;
      if (reachLeft && reachRight) out[at(line, k)] = 255;
    }
  }
  return out;
}

/** The locked product core: the silhouette eroded by the rim width (square neighbourhood). */
export function compositeProductCore(alpha: Uint8Array, size: Size, radius = COMPOSITE_RIM_PX): Uint8Array {
  if (alpha.length !== size.width * size.height) throw new Error('Composite product grid changed.');
  return erodeRows(erodeRows(alpha, size.width, size.height, radius, false), size.width, size.height, radius, true);
}

interface CompositeRim {
  readonly core: Uint8Array;
  readonly windowPx: number;
}

/**
 * The rim follows the matte's measured transition: pixels with partial coverage within the cap
 * join the fixed 2 px rim. Full-coverage pixels beyond 2 px stay core. Without a soft edge this
 * is the fixed rim exactly.
 */
function compositeRim(interior: CompositeProductInterior, source: object): CompositeRim {
  const { size, alpha } = interior;
  const core = compositeProductCore(alpha, size);
  const softEdge = interior.softEdge ?? softEdges.get(alpha) ?? projectedSoftEdge(source, interior);
  if (!softEdge || softEdge.coverage.length !== alpha.length || softEdge.capPx <= COMPOSITE_RIM_PX) return { core, windowPx: RIM_WINDOW_PX };
  const { coverage, capPx } = softEdge;
  const reach = compositeProductCore(alpha, size, capPx);
  const widened: number[] = [];
  for (let i = 0; i < core.length; i++) {
    if (core[i] && !reach[i] && coverage[i]! > 0 && coverage[i]! < 255) { core[i] = 0; widened.push(i); }
  }
  if (!widened.length) return { core, windowPx: RIM_WINDOW_PX };
  // The window must reach both the old ground and the remaining core from the deepest rim pixel.
  let depth = COMPOSITE_RIM_PX + 1;
  for (let radius = depth; radius < capPx; radius++) {
    const deeper = compositeProductCore(alpha, size, radius);
    if (!widened.some(i => deeper[i])) break;
    depth = radius + 1;
  }
  return { core, windowPx: Math.max(RIM_WINDOW_PX, depth + 1) };
}

function pixelMatches(a: Uint8Array, b: Uint8Array, offset: number): boolean {
  return a[offset] === b[offset] && a[offset + 1] === b[offset + 1]
    && a[offset + 2] === b[offset + 2] && a[offset + 3] === b[offset + 3];
}

export function assertCompositeProductBytes(source: Uint8Array, result: Uint8Array, interior: Uint8Array): void {
  if (source.length !== result.length || result.length !== interior.length * 4) throw new Error('Composite product grid changed.');
  for (let i = 0; i < interior.length; i += 1) {
    if (interior[i] && !pixelMatches(source, result, i * 4)) throw new Error('Composite changed protected product pixels.');
  }
}

const RIM_WINDOW_PX = 3;
const RIM_MIN_SEPARATION = 0.015;
const RIM_MAX_BACKGROUND_SHARE = 0.97;
const RIM_MIN_BACKGROUND_SHARE = 0.02;
/** The old background must be flat across the window: a mixed backdrop makes product of one of its colours look like a mix. */
const RIM_MAX_BACKDROP_SPREAD = 0.02;
/** A rim pixel must read as more background than any nearby core texel, or it is product texture. */
const RIM_CORE_TEXTURE_MARGIN = 0.05;

/**
 * Re-composites one anti-aliased rim pixel over the new ground. The source pixel is
 * read as a mix of the nearby product core and the nearby old background; only the
 * background share moves to the new background. Ambiguous pixels keep their source bytes.
 */
function defringeRimPixel(
  source: Uint8Array, result: Uint8Array, solid: Uint8Array, core: Uint8Array, size: Size,
  x: number, y: number, out: Uint8Array, offset: number, windowPx: number,
): void {
  const { width, height } = size;
  const f = [0, 0, 0], old = [0, 0, 0], next = [0, 0, 0];
  let coreCount = 0, groundCount = 0;
  for (let yy = Math.max(0, y - windowPx); yy <= Math.min(height - 1, y + windowPx); yy++) {
    for (let xx = Math.max(0, x - windowPx); xx <= Math.min(width - 1, x + windowPx); xx++) {
      const i = yy * width + xx, o = i * 4;
      if (core[i]) {
        if (source[o + 3] !== 255) return;
        for (let c = 0; c < 3; c++) f[c] += SRGB8_TO_LINEAR[source[o + c]!]!;
        coreCount++;
      } else if (!solid[i]) {
        if (source[o + 3] !== 255 || result[o + 3] !== 255) return;
        for (let c = 0; c < 3; c++) {
          old[c] += SRGB8_TO_LINEAR[source[o + c]!]!;
          next[c] += SRGB8_TO_LINEAR[result[o + c]!]!;
        }
        groundCount++;
      }
    }
  }
  if (!coreCount || !groundCount || old.every((value, c) => value === next[c])) return;
  let separation = 0, along = 0, residual = 0;
  const pixel = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    f[c] /= coreCount; old[c] /= groundCount; next[c] /= groundCount;
    pixel[c] = SRGB8_TO_LINEAR[source[offset + c]!]!;
    const d = old[c]! - f[c]!;
    separation += d * d;
    along += (pixel[c]! - f[c]!) * d;
  }
  if (separation < RIM_MIN_SEPARATION) return;
  const share = along / separation;
  // A pixel matching the old background may be product of the same colour, so it stays.
  if (share <= RIM_MIN_BACKGROUND_SHARE || share >= RIM_MAX_BACKGROUND_SHARE) return;
  for (let yy = Math.max(0, y - windowPx); yy <= Math.min(height - 1, y + windowPx); yy++) {
    for (let xx = Math.max(0, x - windowPx); xx <= Math.min(width - 1, x + windowPx); xx++) {
      const i = yy * width + xx;
      if (!core[i] && solid[i]) continue;
      let spread = 0, coreShare = 0;
      for (let c = 0; c < 3; c++) {
        const value = SRGB8_TO_LINEAR[source[i * 4 + c]!]!;
        spread += (value - old[c]!) ** 2;
        coreShare += (value - f[c]!) * (old[c]! - f[c]!);
      }
      if (core[i] ? coreShare / separation > share - RIM_CORE_TEXTURE_MARGIN : spread > RIM_MAX_BACKDROP_SPREAD * separation) return;
    }
  }
  for (let c = 0; c < 3; c++) {
    const e = pixel[c]! - f[c]! - share * (old[c]! - f[c]!);
    residual += e * e;
  }
  if (residual > Math.max(0.004, 0.14 * separation)) return;
  for (let c = 0; c < 3; c++) out[offset + c] = encodeLinear(pixel[c]! + share * (next[c]! - old[c]!));
}

/**
 * Restore exact source samples on the eroded product core, including alpha and hidden RGB.
 * The rim (2 px, or the matte's soft edge up to its cap) keeps its source bytes unless it
 * unmixes cleanly against the new ground.
 * The output depends only on the source and the result outside the silhouette, so a
 * preview and its native Keep agree and repeated restores are stable.
 */
export function restoreCompositeProduct(source: RgbaImage, result: RgbaImage, interior: CompositeProductInterior): RgbaImage {
  if (source.width !== interior.size.width || source.height !== interior.size.height
    || result.width !== source.width || result.height !== source.height) throw new Error('Composite product grid changed.');
  const { size, alpha } = interior;
  const { core, windowPx } = compositeRim(interior, source);
  const data = result.data.slice();
  for (let i = 0; i < alpha.length; i += 1) {
    if (!alpha[i]) continue;
    const offset = i * 4;
    data.set(source.data.subarray(offset, offset + 4), offset);
    if (!core[i]) defringeRimPixel(source.data, result.data, alpha, core, size, i % size.width, Math.floor(i / size.width), data, offset, windowPx);
  }
  assertCompositeProductBytes(source.data, data, core);
  return data.every((value, i) => value === result.data[i]) ? result : { ...result, data };
}

const previewInteriors = new WeakMap<GeneralImagePixels, CompositeProductInterior>();

export function bindCompositeProductPreview(pixels: GeneralImagePixels, interior: CompositeProductInterior): void {
  previewInteriors.set(pixels, interior);
}

export function getCompositeProductPreview(pixels: GeneralImagePixels): CompositeProductInterior | undefined {
  return previewInteriors.get(pixels);
}

export function projectCompositePreviewMask(product: CompositeProductInterior, size: Size): Uint8Array {
  return resamplePermissionMaskAlpha8(product.alpha, product.size.width, product.size.height, size.width, size.height);
}

export function hasCompositeProductPreview(pixels: GeneralImagePixels | undefined): boolean {
  return pixels !== undefined && previewInteriors.has(pixels);
}

export function compositeProductPreviewCrop(pixels: GeneralImagePixels, size: Size, roi: PixelRect): CompositeProductInterior | undefined {
  const product = previewInteriors.get(pixels);
  if (!product || size.width !== product.size.width || size.height !== product.size.height) return undefined;
  const alpha = projectWriteScope(product.alpha, product.size, size, roi);
  const softEdge = product.softEdge ?? softEdges.get(product.alpha);
  return softEdge
    ? { size: roi, alpha, softEdge: { coverage: projectWriteScope(softEdge.coverage, product.size, size, roi), capPx: softEdge.capPx } }
    : { size: roi, alpha };
}
