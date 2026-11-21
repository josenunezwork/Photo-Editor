import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  analyzePhotoForBrandMarks,
  BRAND_MARK_LEARN_MAX_EDGE,
  buildLocalMethodMarkEvidence,
  createBrandMarkLearner,
  downscaleForBrandMarkLearning,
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
import { isValidImportedSnapshotProvenance } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  projectSampleFeatures,
  type ProjectMethodSourceReader,
  type ThumbnailPixels,
} from './projectMethodFlow';
import type { ProjectBrandMarkReply, ProjectBrandMarkTask } from './projectMethodBrandMarks.worker';

const CACHE_LIMIT = 4;
const MAX_LEARN_HANDLE_PIXELS = 64_000_000;
const learnedMarkCache = new Map<string, BrandMarkSet>();

/** Stable stored-content identity key for one project photo reference (head, revisions, versions, replacement, provenance, and size — never filename or thumbnail). */
export function documentContentVersionKey(doc: LibraryDocumentRef): string {
  const sourcePart = doc.source.kind === 'snapshot'
    ? `s:${doc.source.tileDocumentId}`
    : doc.source.kind === 'handle'
      ? 'h'
      : 'p';
  const provenance = isValidImportedSnapshotProvenance(doc.importedSnapshot)
    ? `${doc.importedSnapshot.tileDocumentId}:${doc.importedSnapshot.revision}:${doc.importedSnapshot.sourceByteHash}:${doc.importedSnapshot.byteLength}:${doc.importedSnapshot.compositeHash}`
    : '';
  return `${doc.id}@${sourcePart}@r${doc.revisionAtAdd ?? ''}@v${doc.versions?.length ?? 0}@rep${doc.replacedSource?.tileDocumentId ?? ''}@bh${doc.sourceByteHash ?? ''}@ip${provenance}@${doc.width}:${doc.height}`;
}

export function photoSetCacheKey(projectId: string, docs: readonly LibraryDocumentRef[]): string {
  const keys = docs.map(documentContentVersionKey).sort();
  return `${projectId}:${docs.length}:${keys.join('|')}`;
}

/** Never cache an empty or partly unreadable mark set so newly readable sources can be learned cleanly on the next call. */
function isCacheableBrandMarkSet(markSet: BrandMarkSet): boolean {
  return markSet.photos > 0
    && (markSet.unreadablePhotos ?? 0) === 0
    && markSet.templates.length > 0;
}

async function resolveCacheKeyWithHandleVersions(
  projectId: string,
  docs: readonly LibraryDocumentRef[],
  photoSetDigest?: string,
): Promise<string> {
  const parts: string[] = [];
  for (const doc of docs) {
    let entry = documentContentVersionKey(doc);
    if (doc.source.kind === 'handle' && typeof doc.source.handle?.getFile === 'function') {
      try {
        const permission = typeof doc.source.handle.queryPermission === 'function'
          ? await doc.source.handle.queryPermission({ mode: 'read' })
          : 'granted';
        if (permission === 'granted') {
          const file = await doc.source.handle.getFile();
          const bytes = new Uint8Array(await file.arrayBuffer());
          entry += `@fb${await sha256Bytes(bytes)}:${bytes.byteLength}`;
        }
      } catch {
        // Unreadable handles will be counted as unreadable and never cached.
      }
    }
    parts.push(entry);
  }
  parts.sort();
  const setKey = `${projectId}:${docs.length}:${parts.join('|')}`;
  return photoSetDigest ? `${photoSetDigest}:${setKey}` : setKey;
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

interface ProjectBrandMarkLearner {
  add(image: BrandMarkRaster, owned: boolean): void | Promise<void>;
  finish(): BrandMarkSet | Promise<BrandMarkSet>;
}

function browserBrandMarkLearner(signal?: AbortSignal): (ProjectBrandMarkLearner & { close(): void }) | null {
  if (typeof window === 'undefined' || typeof Worker !== 'function') return null;
  let worker: Worker;
  try {
    worker = new Worker(new URL('./projectMethodBrandMarks.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
  let rejectPending: ((error: unknown) => void) | undefined;
  let failure: Error | undefined;
  const fail = (error: Error) => {
    failure = error;
    rejectPending?.(error);
  };
  const abort = () => fail(new DOMException('Brand-mark learning stopped.', 'AbortError'));
  signal?.addEventListener('abort', abort, { once: true });
  worker.onerror = (event) => {
    event.preventDefault();
    fail(new Error('Brand-mark worker failed.'));
  };
  worker.onmessageerror = () => fail(new Error('Brand-mark worker returned unreadable data.'));

  async function request(task: ProjectBrandMarkTask, transfer: ArrayBuffer[] = []): Promise<ProjectBrandMarkReply> {
    signal?.throwIfAborted();
    if (failure) throw failure;
    try {
      return await new Promise<ProjectBrandMarkReply>((resolve, reject) => {
        worker.onmessage = (event: MessageEvent<ProjectBrandMarkReply>) => resolve(event.data);
        rejectPending = reject;
        worker.postMessage(task, transfer);
      });
    } finally {
      rejectPending = undefined;
      worker.onmessage = null;
    }
  }

  return {
    async add(image, owned) {
      // Borrowed source pixels can still be in use elsewhere. Fit them before posting, and transfer only our copy.
      const fitted = owned ? image : downscaleForBrandMarkLearning(image);
      const buffer = fitted.rgba.buffer;
      const transfer = (owned || fitted !== image) && buffer instanceof ArrayBuffer ? [buffer] : [];
      const reply = await request({ kind: 'add', image: fitted }, transfer);
      if (reply.kind !== 'added') throw new Error('Brand-mark worker did not accept the photo.');
    },
    async finish() {
      const reply = await request({ kind: 'finish' });
      if (reply.kind !== 'finished') throw new Error('Brand-mark worker did not finish.');
      return reply.result;
    },
    close() {
      signal?.removeEventListener('abort', abort);
      worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    },
  };
}

async function collectProjectBrandMarks(
  learner: ProjectBrandMarkLearner,
  docs: readonly LibraryDocumentRef[],
  project: LibraryProject,
  signal?: AbortSignal,
  readSource?: ProjectMethodSourceReader,
): Promise<BrandMarkSet> {
  let unreadablePhotos = 0;
  for (let i = 0; i < docs.length; i++) {
    signal?.throwIfAborted();
    const ref = docs[i]!;
    const fitted = await decodeProjectPhotoForBrandMarks(ref);
    signal?.throwIfAborted();
    if (fitted) {
      await learner.add(fitted, true);
    } else {
      const full = await readSource?.(project, ref.id).catch(() => null);
      signal?.throwIfAborted();
      if (full) await learner.add({ width: full.width, height: full.height, rgba: full.rgba }, false);
      else unreadablePhotos++;
    }
    if ((i + 1) % 8 === 0) await yieldPixelSlice();
  }
  signal?.throwIfAborted();
  const finished = await learner.finish();
  signal?.throwIfAborted();
  return unreadablePhotos > 0 ? { ...finished, unreadablePhotos } : finished;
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
  const key = await resolveCacheKeyWithHandleVersions(project.id, docs, photoSetDigest);
  signal?.throwIfAborted();
  const existing = learnedMarkCache.get(key);
  if (existing) {
    return existing;
  }

  // Clustering compares photos pairwise and can hold the main thread even though each input is fitted.
  const worker = browserBrandMarkLearner(signal);
  let result: BrandMarkSet | undefined;
  if (worker) {
    try {
      result = await collectProjectBrandMarks(worker, docs, project, signal, readSource);
    } catch {
      signal?.throwIfAborted();
    } finally {
      worker.close();
    }
  }
  result ??= await collectProjectBrandMarks(createBrandMarkLearner(), docs, project, signal, readSource);

  if (isCacheableBrandMarkSet(result)) {
    if (learnedMarkCache.size >= CACHE_LIMIT) {
      const oldest = learnedMarkCache.keys().next().value;
      if (oldest !== undefined) learnedMarkCache.delete(oldest);
    }
    learnedMarkCache.set(key, result);
  }
  return result;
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
        reason: analysis.overlayText.confidence === 'high'
          ? (analysis.overlayText.kinds.length > 0 && analysis.overlayText.kinds.every(k => k === 'margin-text') ? 'margin-text' : 'overlay-text')
          : 'possible-overlay-text',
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
