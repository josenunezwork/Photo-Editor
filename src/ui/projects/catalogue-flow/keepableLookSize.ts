import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { projectMethodResultDocument } from '@/lib/automation/project/jobs/projectMethodResultResources';
import { estimateProjectSnapshotBytes, MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES } from '@/lib/library/projectDocuments';
import type { Size } from '@/lib/marketplace/types';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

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
  readonly logo?: Parameters<typeof projectMethodResultDocument>[1]['logo'];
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
