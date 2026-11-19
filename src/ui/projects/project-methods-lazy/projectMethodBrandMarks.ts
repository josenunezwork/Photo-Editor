import {
  analyzePhotoForBrandMarks,
  BRAND_MARK_LEARN_MAX_EDGE,
  buildLocalMethodMarkEvidence,
  createBrandMarkLearner,
  type BrandMarkRaster,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { yieldPixelSlice } from '@/lib/automation/generalImage/pixels';
import { MAX_PROJECT_METHOD_TARGETS } from '@/lib/automation/project/jobs/projectMethodTypes';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { loadProjectDocumentFittedComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  projectSampleFeatures,
  type ProjectMethodSourceReader,
  type ThumbnailPixels,
} from './projectMethodFlow';

const CACHE_LIMIT = 4;
const MAX_LEARN_HANDLE_PIXELS = 64_000_000;
const learnedMarkCache = new Map<string, Promise<BrandMarkSet>>();

function projectCacheKey(project: LibraryProject): string {
  return `${project.id}:${project.updatedAt}:${project.documents.map(doc => `${doc.id}@${doc.source.kind === 'snapshot' ? doc.source.tileDocumentId : (doc.revisionAtAdd ?? 0)}`).join(',')}`;
}

async function decodeHandleBitmapToRgba(file: Blob, maxEdge: number): Promise<BrandMarkRaster | null> {
  if (typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (width < 32 || height < 32) return null;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      return { width, height, rgba: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength) };
    }
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      return { width, height, rgba: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength) };
    }
    return null;
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

/**
 * Decodes one project photo up to `BRAND_MARK_LEARN_MAX_EDGE` from its fitted snapshot composite or an
 * already-granted file handle. Never uses 256 px thumbnails or data-URL network fetches (blocked by CSP).
 */
export async function decodeProjectPhotoForBrandMarks(ref: LibraryDocumentRef): Promise<BrandMarkRaster | null> {
  if (ref.source.kind === 'snapshot') {
    const fitted = await loadProjectDocumentFittedComposite(ref.source.tileDocumentId, BRAND_MARK_LEARN_MAX_EDGE);
    if (fitted && fitted.pixels.width >= 32 && fitted.pixels.height >= 32) {
      const { width, height, data } = fitted.pixels;
      return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    }
    return null;
  }
  if (ref.source.kind === 'handle') {
    try {
      const granted = await ref.source.handle.queryPermission?.({ mode: 'read' }) === 'granted';
      if (!granted) return null;
      const file = await ref.source.handle.getFile();
      const probed = await probeImageDimensionsFast(file).catch(() => null);
      if (probed && probed.width * probed.height > MAX_LEARN_HANDLE_PIXELS) return null;
      return await decodeHandleBitmapToRgba(file, BRAND_MARK_LEARN_MAX_EDGE);
    } catch {
      return null;
    }
  }
  return null;
}

export function clearLearnedBrandMarkCache(): void {
  learnedMarkCache.clear();
}

/**
 * Learns repeating corner brand marks across the project's photos on this device without network or models.
 * Both the sample step and the batch job run call this single learner over fitted composites (<= 768 px) or originals.
 */
export async function learnProjectBrandMarks(
  project: LibraryProject,
  readSource?: ProjectMethodSourceReader,
  signal?: AbortSignal,
  photoSetDigest?: string,
): Promise<BrandMarkSet> {
  signal?.throwIfAborted();
  const docs = project.documents.slice(0, MAX_PROJECT_METHOD_TARGETS);
  if (docs.length === 0) {
    return { templates: [], photos: 0, distinctPhotos: 0 };
  }
  const key = photoSetDigest ?? projectCacheKey(project);
  const existing = learnedMarkCache.get(key);
  if (existing) {
    const resolved = await existing;
    signal?.throwIfAborted();
    return resolved;
  }

  const compute = async (): Promise<BrandMarkSet> => {
    const learner = createBrandMarkLearner();
    let unreadablePhotos = 0;
    for (let i = 0; i < docs.length; i++) {
      signal?.throwIfAborted();
      const ref = docs[i]!;
      const fitted = await decodeProjectPhotoForBrandMarks(ref);
      signal?.throwIfAborted();
      if (fitted) {
        learner.add(fitted);
      } else if (readSource) {
        const full = await readSource(project, ref.id).catch(() => null);
        signal?.throwIfAborted();
        if (full) learner.add({ width: full.width, height: full.height, rgba: full.rgba });
        else unreadablePhotos++;
      } else {
        unreadablePhotos++;
      }
      if ((i + 1) % 8 === 0) await yieldPixelSlice();
    }
    signal?.throwIfAborted();
    const finished = learner.finish();
    return unreadablePhotos > 0 ? { ...finished, unreadablePhotos } : finished;
  };

  const remember = (promise: Promise<BrandMarkSet>) => {
    if (learnedMarkCache.size >= CACHE_LIMIT) {
      const oldest = learnedMarkCache.keys().next().value;
      if (oldest !== undefined) learnedMarkCache.delete(oldest);
    }
    learnedMarkCache.set(key, promise);
  };

  if (signal) {
    // Only cache completed non-aborted runs so a cancelled signal never poisons later runs for the same photo set.
    const result = await compute();
    signal.throwIfAborted();
    remember(Promise.resolve(result));
    return result;
  }
  const promise = compute().catch(error => {
    learnedMarkCache.delete(key);
    throw error;
  });
  remember(promise);
  return promise;
}

/** Produces per-photo mark and overlay-text evidence for every on-device v6 look unless explicitly disabled (`null`). */
export async function projectMethodMarkEvidence(
  project: LibraryProject,
  definition: GeneralImageMethodDefinition,
  source: LocalMethodSource,
  readSource: ProjectMethodSourceReader,
  signal?: AbortSignal,
  prelearnedMarkSet?: BrandMarkSet | null,
): Promise<LocalMethodSource['markEvidence']> {
  if (prelearnedMarkSet === null || definition.schema !== 'general-image-method-v6') return undefined;
  const markSet = prelearnedMarkSet ?? await learnProjectBrandMarks(project, readSource, signal);
  return buildLocalMethodMarkEvidence(source, markSet);
}

/** Sample-picker helper that excludes verified plain-background marks and surfaces high- and low-confidence overlay text. */
export function assessProjectSampleWithBrandMarks(
  pixels: ThumbnailPixels | null,
  markSet: BrandMarkSet | null | undefined,
  anchorClipped = false,
) {
  if (!pixels || pixels.width < 32 || pixels.height < 32 || pixels.data.length !== pixels.width * pixels.height * 4) {
    return projectSampleFeatures(pixels, anchorClipped);
  }
  const effectiveSet: BrandMarkSet = markSet ?? { templates: [], photos: 0 };
  const rgba = new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
  const analysis = analyzePhotoForBrandMarks({ width: pixels.width, height: pixels.height, rgba }, effectiveSet);
  if (analysis.overlayText) {
    const base = projectSampleFeatures(pixels, anchorClipped);
    return {
      ...base,
      subjectConfidence: 0,
      subjectCoverage: null,
      subjectAspectRatio: null,
      subjectCenterOffset: null,
      subjectRefusal: {
        reason: analysis.overlayText.confidence === 'high' ? 'overlay-text' : 'possible-overlay-text',
        route: 'mark-evidence',
      },
    };
  }
  if (!analysis.mark?.onPlainBackground) return projectSampleFeatures(pixels, anchorClipped);
  const validated = validateLocalMethodMarkEvidence(
    { width: pixels.width, height: pixels.height, rgba },
    'thumbnail',
    {
      width: pixels.width,
      height: pixels.height,
      pixelDigest: 'thumbnail',
      mark: {
        template: analysis.mark.template,
        corner: analysis.mark.corner,
        templateBox: analysis.mark.templateBox,
        templatePatchRgba: analysis.mark.templatePatchRgba,
        templatePatchInk: analysis.mark.templatePatchInk,
        box: analysis.mark.box,
        ink: analysis.mark.ink,
        onPlainBackground: analysis.mark.onPlainBackground,
        touchesProduct: analysis.mark.touchesProduct,
        hasUnexplainedInk: analysis.mark.hasUnexplainedInk,
        confidence: analysis.mark.confidence,
      },
    },
  );
  const cleaned = validated.ok && validated.mark?.cleanedRgba
    ? { width: pixels.width, height: pixels.height, data: validated.mark.cleanedRgba }
    : pixels;
  return projectSampleFeatures(cleaned, anchorClipped);
}
