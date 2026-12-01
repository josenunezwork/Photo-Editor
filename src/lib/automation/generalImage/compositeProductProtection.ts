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
  const exterior = interior.map(value => 255 - value);
  const workingMatte = hasMatte && !cropGrid && subjectRef && atlas.getNativeSilhouette
    ? atlas.getMask(subjectRef, 'working') : null;
  const workingExterior = workingMatte && subjectMask(workingMatte, atlas.workingSize, !editsOpenings).map(value => 255 - value);
  return {
    interior: { size, alpha: interior },
    subjectRef: hasMatte ? subjectRef : null,
    writeLimit: (roi, target) => workingExterior && target.width === atlas.workingSize.width
      && target.height === atlas.workingSize.height && (size.width !== target.width || size.height !== target.height)
      ? projectWriteScope(workingExterior, atlas.workingSize, target, roi)
      : projectWriteScope(exterior, size, target, roi),
  };
}

export type CompositeProductInterior = ProductMask;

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

/** Restore exact source samples after native reconstruction, including alpha and hidden RGB. */
export function restoreCompositeProduct(source: RgbaImage, result: RgbaImage, interior: CompositeProductInterior): RgbaImage {
  if (source.width !== interior.size.width || source.height !== interior.size.height
    || result.width !== source.width || result.height !== source.height) throw new Error('Composite product grid changed.');
  let data = result.data;
  for (let i = 0; i < interior.alpha.length; i += 1) {
    const offset = i * 4;
    if (!interior.alpha[i] || pixelMatches(source.data, data, offset)) continue;
    if (data === result.data) data = data.slice();
    data[offset] = source.data[offset]!;
    data[offset + 1] = source.data[offset + 1]!;
    data[offset + 2] = source.data[offset + 2]!;
    data[offset + 3] = source.data[offset + 3]!;
  }
  assertCompositeProductBytes(source.data, data, interior.alpha);
  return data === result.data ? result : { ...result, data };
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
  return { size: roi, alpha: projectWriteScope(product.alpha, product.size, size, roi) };
}
