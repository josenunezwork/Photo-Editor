import { deflateSync } from 'fflate';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { deriveClassicalSubject, localObjectModelMayAnswer } from '@/lib/automation/generalImage/methodLocalSubject';
import { readProjectMethodPixels, readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import {
  BRAND_MARK_LEARN_MAX_EDGE,
  downscaleForBrandMarkLearning,
  summarizePhotoForBrandMarks,
  type BrandMarkRaster,
} from '@/lib/marketplace/brandMarks';
import { plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { photoMeasurementFileKey, photoMeasurementSourceKey, reusablePhotoMeasurements } from './photoMeasurementCache';
import { measurePhoto, type PhotoMeasurements } from './photoMeasurements';
import { brandMarkRasterFromRgba } from './projectPhotoBrandRaster';
import { assessProjectSampleSubject } from './projectPhotoPrepSubject';
import type { ProjectPhotoPreparation } from './projectPhotoPrepStore';
import { isLocalLibraryImageDataUrl } from './thumbnailSizing';
import type { LibraryDocumentRef } from './types';

/** Bounds optional background work without imposing a decode cap on the editor. */
const MAX_IDLE_PHOTO_PIXELS = 64_000_000;
const MEASUREMENT_MAX_EDGE = 768;
const THUMBNAIL_EDGE = 320;
const THUMBNAIL_WEBP_QUALITY = 0.9;

export interface ProjectPhotoPrepRequest {
  readonly ref: LibraryDocumentRef;
  readonly thumbnail: boolean;
  /** A desktop folder photo's File, read query-only by the scheduler on the host (a worker has no platform host). */
  readonly folderFile?: File;
}

export type ProjectPhotoPrepSkipReason = 'no-access' | 'unreadable' | 'too-large' | 'changed';

/** `skipped` is a normal answer ("this photo cannot be prepared now"); the scheduler keeps its worker for it. */
export type ProjectPhotoPrepResponse =
  | {
    readonly kind: 'ok';
    readonly preparation: ProjectPhotoPreparation;
    readonly thumbnail?: { readonly displayUrl: string; readonly renderedEdge: number } | null;
  }
  | { readonly kind: 'skipped'; readonly reason: ProjectPhotoPrepSkipReason };

const skipped = (reason: ProjectPhotoPrepSkipReason): ProjectPhotoPrepResponse => ({ kind: 'skipped', reason });

/** Box-averages straight-alpha RGBA pixels to exact target dimensions; returns `source` unchanged when sizes match. */
export function resampleBoxRgba(
  source: BrandMarkRaster,
  targetWidth: number,
  targetHeight: number,
): BrandMarkRaster {
  const sw = source.width, sh = source.height, dw = Math.max(1, targetWidth), dh = Math.max(1, targetHeight);
  if (sw === dw && sh === dh) return source;
  const src = source.rgba;
  const rgba = new Uint8Array(dw * dh * 4);
  const xs0 = new Int32Array(dw), xs1 = new Int32Array(dw);
  for (let x = 0; x < dw; x++) {
    const x0 = Math.min(sw - 1, Math.floor(x * sw / dw));
    const x1 = Math.min(sw, Math.max(x0 + 1, Math.ceil((x + 1) * sw / dw)));
    xs0[x] = x0;
    xs1[x] = x1;
  }
  for (let y = 0; y < dh; y++) {
    const y0 = Math.min(sh - 1, Math.floor(y * sh / dh));
    const y1 = Math.min(sh, Math.max(y0 + 1, Math.ceil((y + 1) * sh / dh)));
    const rows = y1 - y0;
    for (let x = 0; x < dw; x++) {
      const x0 = xs0[x]!, x1 = xs1[x]!;
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = y0; sy < y1; sy++) {
        const row = sy * sw * 4;
        for (let p = row + x0 * 4, end = row + x1 * 4; p < end; p += 4) {
          r += src[p]!;
          g += src[p + 1]!;
          b += src[p + 2]!;
          a += src[p + 3]!;
        }
      }
      const count = (x1 - x0) * rows;
      const o = (y * dw + x) * 4;
      rgba[o] = Math.round(r / count);
      rgba[o + 1] = Math.round(g / count);
      rgba[o + 2] = Math.round(b / count);
      rgba[o + 3] = Math.round(a / count);
    }
  }
  return { width: dw, height: dh, rgba };
}

/**
 * Computes plain-background photo measurements directly from an already-decoded (or <=768 px) RGBA raster,
 * matching `measurePhotoMessage` (`subject: false`) without re-decoding the file or re-encoding snapshots.
 */
export function measurePhotoFromRgba(source: BrandMarkRaster): PhotoMeasurements | null {
  if (source.width < 1 || source.height < 1 || source.rgba.length !== source.width * source.height * 4) return null;
  try {
    const fitted = downscaleForBrandMarkLearning(source, MEASUREMENT_MAX_EDGE);
    const frame = fitted.width < 3 || fitted.height < 3
      ? resampleBoxRgba(fitted, Math.max(3, fitted.width), Math.max(3, fitted.height))
      : fitted;
    const subjectWidth = Math.max(3, Math.round(frame.width / 3));
    const subjectHeight = Math.max(3, Math.round(frame.height / 3));
    const small = resampleBoxRgba(frame, subjectWidth, subjectHeight);
    const working = plainBackgroundCutout({ width: small.width, height: small.height, data: small.rgba });
    let matte: Uint8Array | undefined;
    if (working) {
      matte = new Uint8Array(frame.width * frame.height);
      for (let y = 0; y < frame.height; y++) {
        const sy = Math.min(small.height - 1, Math.floor(y * small.height / frame.height)) * small.width;
        const row = y * frame.width;
        for (let x = 0; x < frame.width; x++) {
          matte[row + x] = working[sy + Math.min(small.width - 1, Math.floor(x * small.width / frame.width))]!;
        }
      }
    }
    return measurePhoto({ width: frame.width, height: frame.height, data: frame.rgba }, matte, 'plain-background');
  } catch {
    return null;
  }
}

/**
 * Renders a WebP grid thumbnail directly from the <=768 px working raster without re-decoding the source file.
 * Dimensions use `Math.ceil` like `renderProjectThumbnail` so `renderedEdge` satisfies `achievableGridThumbnailEdge`.
 */
export async function renderThumbnailFromRgba(
  working: BrandMarkRaster,
  sourceWidth: number,
  sourceHeight: number,
  edge = THUMBNAIL_EDGE,
): Promise<{ readonly displayUrl: string; readonly renderedEdge: number } | null> {
  if (typeof OffscreenCanvas === 'undefined' || typeof ImageData === 'undefined') return null;
  if (working.width < 1 || working.height < 1 || working.rgba.length !== working.width * working.height * 4) return null;
  const scale = Math.min(1, edge / Math.max(1, sourceWidth, sourceHeight));
  const width = Math.max(1, Math.ceil(sourceWidth * scale));
  const height = Math.max(1, Math.ceil(sourceHeight * scale));
  const thumb = resampleBoxRgba(working, width, height);
  const canvas = new OffscreenCanvas(width, height);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.convertToBlob !== 'function') return null;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(thumb.rgba), width, height), 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: THUMBNAIL_WEBP_QUALITY });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    const displayUrl = `data:${blob.type};base64,${btoa(binary)}`;
    if (!isLocalLibraryImageDataUrl(displayUrl)) return null;
    return { displayUrl, renderedEdge: Math.max(width, height) };
  } catch {
    return null;
  } finally {
    canvas.width = 0;
  }
}

export async function prepareProjectPhoto({ ref, thumbnail, folderFile }: ProjectPhotoPrepRequest): Promise<ProjectPhotoPrepResponse> {
  if (ref.width * ref.height > MAX_IDLE_PHOTO_PIXELS) return skipped('too-large');
  // A handle may be replaced without a Library write. Work from one File snapshot and verify its hash before returning.
  let file: File | undefined;
  if (ref.source.kind === 'handle') {
    const handle = ref.source.handle;
    if (await handle.queryPermission?.({ mode: 'read' }) !== 'granted') return skipped('no-access');
    file = await handle.getFile();
  } else if (ref.source.kind === 'folder') {
    if (!folderFile) return skipped('no-access');
    file = folderFile;
  }
  // The folder File is already read: decode it directly (projectMethodSourceInput would ask the absent host again).
  const source = ref.source.kind === 'folder' && file
    ? await readProjectMethodPixels({ kind: 'handle', id: ref.id, file }, { maxPixels: MAX_IDLE_PHOTO_PIXELS })
    : await readProjectMethodSource({ documents: [ref] }, ref.id, { maxPixels: MAX_IDLE_PHOTO_PIXELS, file });
  const witness = await methodSampleWitness(ref.id, source);
  if (!witness) return skipped('unreadable');
  if (file && witness.originalByteDigest !== ref.sourceByteHash) return skipped('changed');

  // Derive one 768 px working raster in memory (byte-identical to localMethodWorkingSource) and reuse it across
  // measurements, thumbnail encoding, brand-mark summary and classical subject separation instead of re-decoding.
  const working768 = downscaleForBrandMarkLearning(
    { width: source.width, height: source.height, rgba: source.rgba },
    BRAND_MARK_LEARN_MAX_EDGE,
  );
  const sourceKey = photoMeasurementSourceKey(ref);
  const directFile = file && /^image\/(jpeg|png|webp)$/u.test(file.type) ? file : null;
  const shouldMeasure = directFile !== null
    || (ref.source.kind === 'snapshot' && !reusablePhotoMeasurements(ref.photoMeasurements, sourceKey, sourceKey));
  const measurements = shouldMeasure ? measurePhotoFromRgba(working768) : null;
  const rendered = thumbnail && directFile && ref.source.kind === 'handle'
    ? await renderThumbnailFromRgba(working768, source.width, source.height, THUMBNAIL_EDGE)
    : null;
  const raster = brandMarkRasterFromRgba(working768);
  const brandSummary = raster ? summarizePhotoForBrandMarks(raster) : undefined;
  const classical = deriveClassicalSubject(
    source,
    false,
    undefined,
    { width: working768.width, height: working768.height, data: working768.rgba },
  );
  // Anchor-flush only changes classical admission for the source's own clipped alpha.
  const anchored = classical.hasAlpha && classical.evidence.reason === 'cropped-at-source-frame' ? undefined : classical;
  const sampleSubjects = [
    assessProjectSampleSubject(source, true, false, null, classical),
    assessProjectSampleSubject(source, true, true, null, anchored),
  ] as const;
  const { alpha, ...evidence } = classical.evidence;
  const pack = (mask: Uint8Array | null) => mask && { bytes: deflateSync(mask, { level: 1 }), length: mask.length };
  const preparation: ProjectPhotoPreparation = {
    witness,
    ...(measurements ? {
      measurements,
      // A folder File's lastModified is its read time, so its file key could never match again.
      ...(directFile && ref.source.kind !== 'folder' ? { measurementFileKey: photoMeasurementFileKey(directFile) } : {}),
    } : {}),
    ...(brandSummary ? { brandSummary } : {}),
    sampleSubjects,
    ...(localObjectModelMayAnswer(classical) ? { objectModelEligible: true } : {}),
    mattes: {
      pixelDigest: witness.pixelDigest,
      classical: { evidence, alpha: pack(alpha), workingAlpha: pack(classical.workingAlpha), hasAlpha: classical.hasAlpha, busy: classical.busy,
        ...(classical.quietBusy ? { quietBusy: true as const } : {}) },
    },
  };
  return { kind: 'ok', preparation, thumbnail: rendered };
}

const worker = globalThis as unknown as {
  onmessage: (event: MessageEvent<ProjectPhotoPrepRequest>) => void;
  postMessage: (result: ProjectPhotoPrepResponse) => void;
};

worker.onmessage = ({ data }) => {
  void prepareProjectPhoto(data).then(result => worker.postMessage(result), () => worker.postMessage(skipped('unreadable')));
};
