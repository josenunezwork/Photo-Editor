import { alphaBoundingBox } from '@/lib/marketplace/layout';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { collectMatteRefs, projectWriteScope } from './matteExpr';
import type { Layer, PartAtlas, PartRef, PixelRect } from './layerProgramTypes';
import { GENERAL_IMAGE_REMOVAL_GRID } from './operationRemoval';
import type { GeneralImagePixels } from './types';

interface ProductMask {
  readonly size: Size;
  readonly alpha: Uint8Array;
}

interface CompositeProductProtection {
  readonly interior: ProductMask;
  readonly subjectRef: PartRef | null;
  readonly writeLimit: (roi: PixelRect, size: Size, edgePass: boolean) => Uint8Array;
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

function compositeSubjectRefs(atlas: PartAtlas, layer: Layer): PartRef[] {
  const parts = atlas.listPartMeta?.() ?? [];
  const subjects = parts.filter(part => compositeSubjectKind.test(part.kind)
    && (part.kind !== 'custom' || !compositeFloorLabel.test(part.label)));
  const explicitlyExcluded = 'minus' in layer.where ? collectMatteRefs(layer.where.minus[1]) : [];
  const excludedSubjects = explicitlyExcluded.filter(ref => {
    const meta = atlas.getPartMeta?.(ref);
    return meta && subjects.some(part => part.id === meta.id);
  });
  return [
    ...['product', 'subject'].filter(id => atlas.listParts().includes(id)).map(part => ({ part })),
    ...subjects.filter(part => part.kind === 'product').map(part => ({ part: part.id })),
    ...excludedSubjects,
    ...subjects.map(part => ({ part: part.id })),
  ];
}

/** The product matte sets the boundary. Colour similarity to the destination grants no write permission. */
export function resolveCompositeProduct(atlas: PartAtlas, grounding: Layer, nativeSize = atlas.nativeSize): CompositeProductProtection | null {
  const size = Object.freeze({ ...nativeSize });
  const { width, height } = size;
  const cropGrid = atlas.nativeSize.width !== width || atlas.nativeSize.height !== height;
  const grid = cropGrid ? 'working' : 'native-roi';
  let subjectRef: PartRef | null = null;
  let grounded: Uint8Array | null = null;
  for (const ref of compositeSubjectRefs(atlas, grounding)) {
    if (!atlas.isReliable(ref)) continue;
    const mask = atlas.getMask(ref, grid);
    if (mask?.some(Boolean)) {
      subjectRef = ref;
      grounded = mask;
      break;
    }
  }
  // Area captures are crop-local even when the scene atlas reports the document size.
  // Transfer coverage from the crop's working matte without making an edge pixel writable.
  const matte = grounded && cropGrid
    ? projectWriteScope(grounded.map(value => value ? 0 : 255), atlas.workingSize, size, { x: 0, y: 0, ...size })
      .map(value => value ? 0 : 255)
    : grounded;
  const hasMatte = matte?.length === width * height && matte.some(Boolean);
  const product = hasMatte ? matte : boxedProduct(grounding, size);
  if (!product) return null;
  const bounds = alphaBoundingBox(product, size, 1);
  if (!bounds) return null;

  // Edge cleanup can reach at most 1% of the product's shorter side, capped at two native
  // pixels. A rectangle gives no edge evidence, so its whole extent stays protected.
  const radius = hasMatte && !cropGrid ? Math.min(2, Math.floor(Math.min(bounds.width, bounds.height) / 100)) : 0;
  const exterior = product.map(value => value ? 0 : 255);
  const interior = new Uint8Array(product.length);
  for (let y = bounds.y; y < bounds.y + bounds.height; y += 1) {
    for (let x = bounds.x; x < bounds.x + bounds.width; x += 1) {
      const i = y * width + x;
      if (!product[i]) continue;
      let covered = true;
      for (let dy = Math.max(-radius, -y); dy <= Math.min(radius, height - 1 - y) && covered; dy += 1) {
        for (let dx = Math.max(-radius, -x); dx <= Math.min(radius, width - 1 - x); dx += 1) {
          if (!product[i + dy * width + dx]) { covered = false; break; }
        }
      }
      if (covered) interior[i] = 255;
    }
  }
  const outsideInterior = radius ? interior.map(value => 255 - value) : exterior;
  return {
    interior: { size, alpha: interior },
    subjectRef: hasMatte ? subjectRef : null,
    writeLimit: (roi, target, edgePass) => projectWriteScope(edgePass ? outsideInterior : exterior, size, target, roi),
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

export function hasCompositeProductPreview(pixels: GeneralImagePixels | undefined): boolean {
  return pixels !== undefined && previewInteriors.has(pixels);
}

export function compositeProductPreviewCrop(pixels: GeneralImagePixels, size: Size, roi: PixelRect): CompositeProductInterior | undefined {
  const product = previewInteriors.get(pixels);
  if (!product || size.width !== product.size.width || size.height !== product.size.height) return undefined;
  return { size: roi, alpha: projectWriteScope(product.alpha, product.size, size, roi) };
}
