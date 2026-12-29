import { prepareProjectMethodNativePixels, type ProjectMethodNativePixels } from './projectMethodNativePixels';
import type { Compositor } from '@/engine/Compositor';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import type { Size } from '@/lib/marketplace/types';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { estimateProjectSnapshotBytes, MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES } from '@/lib/library/projectDocuments';

/** Headroom for real photo titles, effects, and EXIF so a certified size never trips Keep's snapshot ceiling. */
const KEEP_METADATA_HEADROOM_BYTES = 64 * 1024;

export interface ProjectMethodKeepPhoto {
  readonly width: number;
  readonly height: number;
  readonly layerCount?: number;
  readonly storageBytes?: number;
}

export interface ProjectMethodKeepSizeOptions {
  readonly shadow?: 'keep' | 'none' | 'remove' | 'add';
  readonly logo?: ResultLayout['logo'];
  readonly effects?: LocalMethodCandidate['effects'];
  readonly headroomBytes?: number;
}

export interface ProjectMethodKeepSizeResult {
  /** True when `desired` exceeds what this device can keep for at least one photo in the set. */
  readonly capped: boolean;
  /** `desired` when `!capped`, else the largest same-shape size every photo can keep, or null if none fits. */
  readonly size: Size | null;
  /** Estimated editable bytes of the heaviest photo at `desired`. */
  readonly worstBytesAtDesired: number;
}

export function formatKeepableSize(size: Size): string {
  return size.width === size.height ? `${size.width} px` : `${size.width} × ${size.height} px`;
}

export function keepableSizeSuggestionNote(size: Size): string {
  return `${formatKeepableSize(size)}, the largest this device can keep`;
}

export function unkeepableSizeMessage(wanted: Size, largestFitting: Size | null): string {
  if (!largestFitting) return 'Too large to keep as an editable result on this device.';
  return `${formatKeepableSize(wanted)} is too large to keep on this device. ${formatKeepableSize(largestFitting)} is the largest this device can keep.`;
}

function scaledKeepSize(desired: Size, longEdge: number): Size {
  const currentLong = Math.max(desired.width, desired.height);
  if (desired.width >= desired.height) {
    return { width: longEdge, height: Math.max(1, Math.floor((desired.height * longEdge) / currentLong)) };
  }
  return { width: Math.max(1, Math.floor((desired.width * longEdge) / currentLong)), height: longEdge };
}

/**
 * Asks `estimateProjectSnapshotBytes` for the largest same-shape output size at which every photo in `photos`
 * can be kept as an editable snapshot on this device. Never hardcodes a pixel ceiling.
 */
export function largestKeepableProjectMethodSize(
  desired: Size,
  photos: readonly ProjectMethodKeepPhoto[],
  options: ProjectMethodKeepSizeOptions = {},
): ProjectMethodKeepSizeResult {
  const headroomBytes = options.headroomBytes ?? KEEP_METADATA_HEADROOM_BYTES;
  const validPhotos = photos.filter(photo => Number.isSafeInteger(photo.width) && Number.isSafeInteger(photo.height)
    && photo.width > 0 && photo.height > 0);
  if (!validPhotos.length || !Number.isSafeInteger(desired.width) || !Number.isSafeInteger(desired.height)
    || desired.width < 1 || desired.height < 1) {
    return { capped: false, size: desired, worstBytesAtDesired: 0 };
  }
  // Deduplicate identical photo shapes and build each synthetic preimage once.
  const prepared: {
    readonly photo: ProjectMethodKeepPhoto;
    readonly before: Document;
    readonly originalBytes: number;
    readonly extraBeforeBytes: number;
    readonly weight: number;
  }[] = [];
  const seen = new Set<string>();
  for (const photo of validPhotos) {
    const layerCount = Math.max(1, Number.isSafeInteger(photo.layerCount) ? photo.layerCount! : 1);
    const storageKey = typeof photo.storageBytes === 'number' && Number.isFinite(photo.storageBytes) ? Math.round(photo.storageBytes) : '';
    const key = `${photo.width}:${photo.height}:${layerCount}:${storageKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const before = createDocument({
      name: 'Photo',
      width: photo.width,
      height: photo.height,
      layers: Array.from({ length: layerCount }, (_, index) =>
        createRasterLayer({ name: index === 0 ? 'Original' : `Layer ${index}`, width: photo.width, height: photo.height })),
    });
    const syntheticBeforeBytes = estimateProjectSnapshotBytes(before, 'editable');
    const extraBeforeBytes = typeof photo.storageBytes === 'number' && Number.isFinite(photo.storageBytes)
      ? Math.max(0, photo.storageBytes - syntheticBeforeBytes) : 0;
    const originalBytes = syntheticBeforeBytes + extraBeforeBytes;
    prepared.push({ photo, before, originalBytes, extraBeforeBytes, weight: originalBytes + photo.width * photo.height * 8 });
  }
  // Keep heaviest source footprints first; checking the heaviest shapes bounds every lighter shape too.
  prepared.sort((a, b) => b.weight - a.weight || (b.photo.width * b.photo.height - a.photo.width * a.photo.height));
  const shadow = options.shadow ?? 'keep';
  const hasShadow = shadow === 'keep' || shadow === 'add';
  let heaviest = prepared;

  const evaluate = (output: Size, checkSet = heaviest): { readonly fits: boolean; readonly worstBytes: number } => {
    let worstBytes = 0;
    let fits = true;
    for (const entry of checkSet) {
      const { document } = projectMethodResultDocument(entry.before, {
        width: output.width,
        height: output.height,
        source: { width: entry.photo.width, height: entry.photo.height },
        hasShadow,
        shadow,
        shadowOnOutput: true,
        ...(options.logo !== undefined ? { logo: options.logo } : {}),
      }, undefined, options.effects);
      const resultBytes = estimateProjectSnapshotBytes(document, 'editable') + entry.extraBeforeBytes;
      const neededBytes = Math.max(resultBytes, entry.originalBytes);
      if (neededBytes > worstBytes) worstBytes = neededBytes;
      if (!Number.isSafeInteger(neededBytes) || neededBytes < 0 || neededBytes + headroomBytes > MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES) {
        fits = false;
      }
    }
    return { fits, worstBytes };
  };

  // A photo that no size makes keepable is refused on its own, as before; it does not hold the others back.
  const keepable = prepared.filter(entry => evaluate(scaledKeepSize(desired, 1), [entry]).fits);
  heaviest = (keepable.length ? keepable : prepared).slice(0, 8);
  const atDesired = evaluate(desired);
  if (atDesired.fits) {
    return { capped: false, size: desired, worstBytesAtDesired: atDesired.worstBytes };
  }
  const currentLong = Math.max(desired.width, desired.height);
  if (currentLong <= 1 || !evaluate(scaledKeepSize(desired, 1)).fits) {
    return { capped: true, size: null, worstBytesAtDesired: atDesired.worstBytes };
  }
  let lo = 1;
  let hi = currentLong - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (evaluate(scaledKeepSize(desired, mid)).fits) lo = mid;
    else hi = mid - 1;
  }
  return {
    capped: true,
    size: scaledKeepSize(desired, lo),
    worstBytesAtDesired: atDesired.worstBytes,
  };
}

export type ProjectMethodResourcePort = Pick<Compositor, 'uploadAndVerifyPixelsToLayerChecked' | 'disposeLayerResource' | 'invalidate'> & {
  uploadMaskDataTopDown(layerId: string, width: number, height: number, data: Float32Array): void;
};

interface ResultLayout {
  readonly width: number;
  readonly height: number;
  readonly hasShadow: boolean;
  readonly shadow?: 'keep' | 'none' | 'remove' | 'add';
  readonly shadowOnOutput?: true;
  readonly source: { readonly width: number; readonly height: number };
  readonly logo?: {
    readonly width: number;
    readonly height: number;
    readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  } | null;
}

export function projectMethodResultDocument(before: Document, layout: ResultLayout,
  transform?: LocalMethodCandidate['transform'], effects?: LocalMethodCandidate['effects']) {
  const { width, height, source, hasShadow } = layout;
  const background = createRasterLayer({ name: COPY.background, width, height });
  const offset = transform ? { x: transform.translateX, y: transform.translateY } : { x: 0, y: 0 };
  const subject = createRasterLayer({ name: COPY.subject, width: source.width, height: source.height, offset, hasMask: true, aiMade: aiMadeIn(before) });
  if (effects) subject.effects = structuredClone([...effects]);
  if (transform) subject.size = { w: source.width * transform.scale, h: source.height * transform.scale };
  const outputShadow = layout.shadow === 'add' || hasShadow && layout.shadowOnOutput === true;
  let shadow = outputShadow ? createRasterLayer({ name: COPY.shadow, width, height, hasMask: true })
    : hasShadow ? createRasterLayer({ name: COPY.shadow, width: source.width, height: source.height, offset, hasMask: true }) : null;
  if (shadow && !outputShadow) shadow.size = { ...subject.size };
  const logo = layout.logo
    ? createRasterLayer({ name: COPY.logo, width: layout.logo.width, height: layout.logo.height, offset: { x: layout.logo.box.x, y: layout.logo.box.y } })
    : null;
  if (logo && layout.logo && (layout.logo.box.width !== layout.logo.width || layout.logo.box.height !== layout.logo.height)) {
    logo.size = { w: layout.logo.box.width, h: layout.logo.box.height };
  }
  const hidden = before.layers.map(layer => ({ ...layer, visible: false }));
  const document: Document = { ...before, width, height, activeLayerId: subject.id,
    layers: [...hidden, background, ...(shadow ? [shadow] : []), subject, ...(logo ? [logo] : [])] };
  let shadowAtOutputSize = outputShadow;
  // Two native-size planes for a black shadow can put an otherwise editable camera photo over the limit.
  // Its visible coverage can live on the output grid while the subject and original stay at native size.
  if (shadow && !outputShadow && source.width * source.height > width * height
    && estimateProjectSnapshotBytes(document, 'editable') > MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES) {
    shadowAtOutputSize = true;
    shadow = createRasterLayer({ name: COPY.shadow, width, height, hasMask: true });
    document.layers = [...hidden, background, shadow, subject, ...(logo ? [logo] : [])];
  }
  return { document, background, subject, shadow, logo, shadowAtOutputSize };
}

/** Sample the translated, linearly filtered mask at the same output pixel centers as the compositor. */
function renderShadowMask(alpha: Uint8Array, c: LocalMethodCandidate): Float32Array {
  const { width, height, source, transform: { scale, translateX, translateY } } = c;
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sy = (y + 0.5 - translateY) / scale;
    if (sy < 0 || sy >= source.height) continue;
    const v = Math.max(0, Math.min(source.height - 1, sy - 0.5));
    const y0 = Math.floor(v), y1 = Math.min(y0 + 1, source.height - 1), fy = v - y0;
    for (let x = 0; x < width; x += 1) {
      const sx = (x + 0.5 - translateX) / scale;
      if (sx < 0 || sx >= source.width) continue;
      const u = Math.max(0, Math.min(source.width - 1, sx - 0.5));
      const x0 = Math.floor(u), x1 = Math.min(x0 + 1, source.width - 1), fx = u - x0;
      const top = alpha[y0 * source.width + x0]! * (1 - fx) + alpha[y0 * source.width + x1]! * fx;
      const bottom = alpha[y1 * source.width + x0]! * (1 - fx) + alpha[y1 * source.width + x1]! * fx;
      mask[y * width + x] = (top * (1 - fy) + bottom * fy) / 255;
    }
  }
  return mask;
}

/** The staged candidate allocates the same editable resources for closed and live photos. */
export function buildProjectMethodResources(candidate: LocalMethodCandidate, before: Document, preparedPixels?: ProjectMethodNativePixels,
  retainForHistory = false) {
  if (before.selection || before.layers.some(layer => layer.visible && layer.locked)) throw new Error(COPY.unlock);
  const c = candidate, n = c.source.width * c.source.height;
  const width = c.width, height = c.height, sourceWidth = c.source.width, sourceHeight = c.source.height;
  if (c.deferredRaster || c.source.rgba.length !== n * 4 || c.mask.length !== n || c.shadowAlpha && c.shadowAlpha.length !== (c.shadow === 'add' || c.shadowOnOutput ? width * height : n)
    || !Number.isSafeInteger(c.width) || !Number.isSafeInteger(c.height) || c.width < 1 || c.height < 1
    || !Number.isFinite(c.transform.scale) || c.transform.scale <= 0 || !c.background
    || (c.logo && (!Number.isSafeInteger(c.logo.width) || !Number.isSafeInteger(c.logo.height) || c.logo.width < 1 || c.logo.height < 1
      || c.logo.rgba.length !== c.logo.width * c.logo.height * 4
      || !c.logo.box || c.logo.box.width !== c.logo.width || c.logo.box.height !== c.logo.height
      || !Number.isFinite(c.logo.box.x) || !Number.isFinite(c.logo.box.y)
      || c.logo.box.x < 0 || c.logo.box.y < 0 || c.logo.box.x + c.logo.width > c.width || c.logo.box.y + c.logo.height > c.height))) {
    throw new Error(COPY.invalidResources);
  }
  const { document: after, background, subject, shadow, logo, shadowAtOutputSize } =
    projectMethodResultDocument(before, { ...c, shadow: c.shadowAlpha ? c.shadow : 'none', hasShadow: c.shadowAlpha !== null }, c.transform, c.effects);
  const shadowWidth = shadowAtOutputSize ? width : sourceWidth;
  const shadowHeight = shadowAtOutputSize ? height : sourceHeight;
  const backgroundPixels = new Uint8Array(width * height * 4);
  const backgroundRgba = new Uint8Array([...c.background, 255]);
  for (let i = 0; i < width * height; i++) backgroundPixels.set(backgroundRgba, i * 4);
  const shadowPixels = shadow ? new Uint8Array(shadowWidth * shadowHeight * 4) : null;
  if (shadowPixels) for (let i = 3; i < shadowPixels.length; i += 4) shadowPixels[i] = 255;
  const native = preparedPixels ?? prepareProjectMethodNativePixels(c);
  const rasters = [
    { id: background.id, width, height, data: backgroundPixels, mask: null, error: COPY.pixelsUnverified },
    ...(shadow && shadowPixels && c.shadowAlpha ? [{
      id: shadow.id, width: shadowWidth, height: shadowHeight, data: shadowPixels, error: COPY.shadowUnverified,
      mask: shadowAtOutputSize && c.shadow !== 'add' && !c.shadowOnOutput ? renderShadowMask(c.shadowAlpha, c) : Float32Array.from(c.shadowAlpha, v => v / 255),
    }] : []),
    { id: subject.id, width: sourceWidth, height: sourceHeight, error: COPY.pixelsUnverified,
      data: retainForHistory ? native.foreground.slice() : native.foreground,
      mask: retainForHistory ? native.alpha.slice() : native.alpha },
    ...(logo && c.logo ? [{ id: logo.id, width: c.logo.width, height: c.logo.height, error: COPY.pixelsUnverified,
      data: retainForHistory ? c.logo.rgba.slice() : c.logo.rgba, mask: null }] : []),
  ];
  const memoryBytes = rasters.reduce((total, raster) => total + raster.data.byteLength + (raster.mask?.byteLength ?? 0), 0);
  const upload = (renderer: ProjectMethodResourcePort) => {
    // A successful checked upload certifies that the persisted RGBA bytes can bypass a second GPU readback.
    for (const { id, width, height, data, mask, error } of rasters) {
      if (!renderer.uploadAndVerifyPixelsToLayerChecked(id, width, height, data)) throw new Error(error);
      if (mask) renderer.uploadMaskDataTopDown(id, width, height, mask);
    }
    renderer.invalidate();
  };
  return { after, rasters, upload, memoryBytes };
}

/** Reopening via WebGL can normalize RGB under zero alpha without changing visible pixels. */
export function sameVisibleProjectMethodPixels(actual: Uint8Array, stored: Uint8Array): boolean {
  if (actual.length !== stored.length) return false;
  for (let i = 0; i < actual.length; i += 4) {
    const alpha = actual[i + 3];
    if (alpha !== stored[i + 3] || (alpha !== 0
      && (actual[i] !== stored[i] || actual[i + 1] !== stored[i + 1] || actual[i + 2] !== stored[i + 2]))) return false;
  }
  return true;
}
