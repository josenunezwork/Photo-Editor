import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  analyzePhotoForBrandMarks,
  buildLocalMethodMarkEvidence,
  downscaleForBrandMarkLearning,
  type BrandMarkRaster,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { yieldPixelSlice } from '@/lib/automation/generalImage/pixels';
import { MAX_PROJECT_METHOD_TARGETS } from '@/lib/automation/project/jobs/projectMethodTypes';
import { decodeProjectPhotoForBrandMarks } from '@/lib/library/projectPhotoBrandRaster';
import { readValidPhotoPreps, type ProjectPhotoFileCheck } from '@/lib/library/projectPhotoPrepStore';
import { assembleBrandMarkSetFromSummaries, summarizePhotoForBrandMarks, type BrandMarkPhotoSummary } from '@/lib/marketplace/brandMarks';
import { isValidImportedSnapshotProvenance } from '@/lib/library/projectPhotoHead';
import { readLinkedFile } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  projectSampleFeatures,
  type ProjectMethodSourceReader,
  type ThumbnailPixels,
} from './projectMethodFlow';
import type { ProjectBrandMarkReply, ProjectBrandMarkTask } from './projectMethodBrandMarks.worker';

const CACHE_LIMIT = 4;
const HANDLE_READ_CONCURRENCY = 8;
const DECODE_PREFETCH = 4;
const learnedMarkCache = new Map<string, BrandMarkSet>();

export { decodeProjectPhotoForBrandMarks };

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

/** Readable photos can prove a set has no shared mark. Unreadable photos cannot. */
function isCacheableBrandMarkSet(markSet: BrandMarkSet): boolean {
  return markSet.photos > 0 && (markSet.unreadablePhotos ?? 0) === 0;
}

async function resolveCacheKeyWithHandleVersions(
  project: LibraryProject,
  docs: readonly LibraryDocumentRef[],
  photoSetDigest?: string,
  signal?: AbortSignal,
): Promise<{ cacheKey: string | null; files: ReadonlyMap<LibraryDocumentRef, ProjectPhotoFileCheck> }> {
  const parts = docs.map(documentContentVersionKey);
  // Older project rows can share an ID. The exact reference binds the file to its own fingerprint.
  const files = new Map<LibraryDocumentRef, ProjectPhotoFileCheck>();
  let allHandlesHashed = true;
  let nextIndex = 0;
  async function hashHandles(): Promise<void> {
    while (nextIndex < docs.length) {
      signal?.throwIfAborted();
      const index = nextIndex++;
      const doc = docs[index]!;
      if (doc.source.kind !== 'handle') continue;
      try {
        const read = await readLinkedFile(doc.source, {
          mustBe: 'whatever-is-there',
          prompt: false,
          // Stricter than readLinkedFile's query-only check: a handle without queryPermission is not read here.
          permission: async handle => await handle.queryPermission?.({ mode: 'read' }) === 'granted',
          stillWanted: () => !signal?.aborted,
        });
        // As on main: an abort after the check, or a failed open, stops with the abort reason.
        if (!read.ok && read.reason !== 'denied') signal?.throwIfAborted();
        if (read.ok) {
          const { file } = read;
          signal?.throwIfAborted();
          files.set(doc, { file, digest: null });
          const bytes = new Uint8Array(await file.arrayBuffer());
          signal?.throwIfAborted();
          const digest = await sha256Bytes(bytes);
          files.set(doc, { file, digest });
          parts[index] += `@fb${digest}:${bytes.byteLength}`;
          continue;
        }
      } catch {
        signal?.throwIfAborted();
      }
      allHandlesHashed = false;
    }
  }
  await Promise.all(Array.from({ length: Math.min(HANDLE_READ_CONCURRENCY, docs.length) }, hashHandles));
  signal?.throwIfAborted();

  // A fallback may supply pixels for a handle whose bytes could not be checked.
  if (!allHandlesHashed) return { cacheKey: null, files };
  parts.sort();
  const setKey = `${project.id}:${docs.length}:${parts.join('|')}`;
  const key = photoSetDigest ? `${photoSetDigest}:${setKey}` : setKey;
  return { cacheKey: `${project.createdAt}:${key}`, files };
}

export function clearLearnedBrandMarkCache(): void {
  learnedMarkCache.clear();
}

interface ProjectBrandMarkLearner {
  add(image: BrandMarkRaster, owned: boolean, index: number): void | Promise<void>;
  addSummary(summary: BrandMarkPhotoSummary, index: number): void | Promise<void>;
  /** Decodes and summarises one photo off the main thread; resolves `false` when it cannot be read there. */
  addRef?(ref: LibraryDocumentRef, file: File | undefined, index: number): Promise<boolean>;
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
  // The worker answers in the order it was asked.
  const pending: { resolve: (reply: ProjectBrandMarkReply) => void; reject: (error: unknown) => void }[] = [];
  let failure: Error | undefined;
  const fail = (error: Error) => {
    failure ??= error;
    for (const request of pending.splice(0)) request.reject(failure);
  };
  const abort = () => fail(new DOMException('Brand-mark learning stopped.', 'AbortError'));
  signal?.addEventListener('abort', abort, { once: true });
  worker.onerror = (event) => {
    event.preventDefault();
    fail(new Error('Brand-mark worker failed.'));
  };
  worker.onmessageerror = () => fail(new Error('Brand-mark worker returned unreadable data.'));
  worker.onmessage = (event: MessageEvent<ProjectBrandMarkReply>) => pending.shift()?.resolve(event.data);

  function request(task: ProjectBrandMarkTask, transfer: ArrayBuffer[] = []): Promise<ProjectBrandMarkReply> {
    try {
      signal?.throwIfAborted();
    } catch (error) {
      return Promise.reject(error);
    }
    if (failure) return Promise.reject(failure);
    return new Promise<ProjectBrandMarkReply>((resolve, reject) => {
      pending.push({ resolve, reject });
      worker.postMessage(task, transfer);
    });
  }
  // Decoding in the worker needs a canvas there; without one the page decodes and the worker only summarises.
  const decodesOffMain = typeof OffscreenCanvas !== 'undefined';

  return {
    async add(image, owned, index) {
      // Borrowed source pixels can still be in use elsewhere. Fit them before posting, and transfer only our copy.
      const fitted = owned ? image : downscaleForBrandMarkLearning(image);
      const buffer = fitted.rgba.buffer;
      const transfer = (owned || fitted !== image) && buffer instanceof ArrayBuffer ? [buffer] : [];
      const reply = await request(decodesOffMain ? { kind: 'add', image: fitted, index } : { kind: 'add', image: fitted }, transfer);
      if (reply.kind !== 'added') throw new Error('Brand-mark worker did not accept the photo.');
    },
    async addSummary(summary, index) {
      const reply = await request(decodesOffMain ? { kind: 'add-summary', summary, index } : { kind: 'add-summary', summary });
      if (reply.kind !== 'added') throw new Error('Brand-mark worker did not accept the prepared photo.');
    },
    ...(decodesOffMain ? {
      async addRef(ref: LibraryDocumentRef, file: File | undefined, index: number) {
        const reply = await request({ kind: 'add-ref', source: ref.source, ...(file ? { file } : {}), index });
        if (reply.kind !== 'added' && reply.kind !== 'unreadable') throw new Error('Brand-mark worker did not accept the photo.');
        return reply.kind === 'added';
      },
    } : {}),
    async finish() {
      const reply = await request({ kind: 'finish' });
      if (reply.kind !== 'finished') throw new Error('Brand-mark worker did not finish.');
      return reply.result;
    },
    close() {
      signal?.removeEventListener('abort', abort);
      worker.onerror = worker.onmessageerror = worker.onmessage = null;
      worker.terminate();
    },
  };
}

async function collectProjectBrandMarks(
  learner: ProjectBrandMarkLearner,
  docs: readonly LibraryDocumentRef[],
  project: LibraryProject,
  files: ReadonlyMap<LibraryDocumentRef, ProjectPhotoFileCheck>,
  prepared: Awaited<ReturnType<typeof readValidPhotoPreps>>,
  workerSummaries: ReadonlyMap<LibraryDocumentRef, BrandMarkPhotoSummary | null> | undefined,
  signal?: AbortSignal,
  readSource?: ProjectMethodSourceReader,
): Promise<BrandMarkSet> {
  let unreadablePhotos = 0;
  const summaries = docs.map(ref => prepared.get(ref.id)?.brandSummary ?? workerSummaries?.get(ref));
  // `true`: the learner decoded and kept the photo itself. A raster: decoded here. `null`: not decoded.
  function prefetch(index: number): Promise<BrandMarkRaster | boolean | null> | undefined {
    const ref = docs[index];
    if (!ref || summaries[index] || workerSummaries?.has(ref)) return undefined;
    const file = files.get(ref)?.file;
    if (ref.source.kind === 'handle' && !file) return undefined;
    if (learner.addRef) {
      const kept = learner.addRef(ref, file, index);
      // A stopped or failed worker rejects every queued photo; the loop reports the first one.
      kept.catch(() => undefined);
      return kept;
    }
    return decodeProjectPhotoForBrandMarks(ref, file).catch(() => null);
  }
  signal?.throwIfAborted();
  const pending = Array.from({ length: DECODE_PREFETCH }, (_, index) => prefetch(index));
  try {
    for (let i = 0; i < docs.length; i++) {
      signal?.throwIfAborted();
      const ref = docs[i]!;
      const slot = i % DECODE_PREFETCH;
      const summary = summaries[i];
      const decode = pending[slot];
      const fitted = decode ? await decode : null;
      signal?.throwIfAborted();
      // Replace the consumed slot before adding so the next decode overlaps the learner's work.
      pending[slot] = prefetch(i + DECODE_PREFETCH);
      if (summary) {
        await learner.addSummary(summary, i);
        continue;
      }
      if (fitted === true) {
        // Kept by the learner.
      } else if (fitted) {
        await learner.add(fitted, true, i);
      } else {
        const full = await readSource?.(project, ref.id).catch(() => null);
        signal?.throwIfAborted();
        if (full) await learner.add({ width: full.width, height: full.height, rgba: full.rgba }, false, i);
        else unreadablePhotos++;
      }
      if ((i + 1) % 8 === 0) await yieldPixelSlice();
    }
  } catch (error) {
    // The local retry shares the decode budget with the failed worker attempt.
    if (!signal?.aborted) await Promise.allSettled(pending);
    throw error;
  }
  signal?.throwIfAborted();
  const finished = await learner.finish();
  signal?.throwIfAborted();
  return unreadablePhotos > 0 ? { ...finished, unreadablePhotos } : finished;
}

const FAST_PASS_PHOTOS = 32;

export interface LearnProjectBrandMarksOptions {
  readonly useWorkers?: boolean;
  /** Called once with marks learned from a small spread of photos, before the full pass finishes. */
  readonly onPreliminary?: (markSet: BrandMarkSet) => void;
  readonly fastPassCount?: number;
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
  options?: LearnProjectBrandMarksOptions,
): Promise<BrandMarkSet> {
  signal?.throwIfAborted();
  const docs = project.documents.slice(0, MAX_PROJECT_METHOD_TARGETS);
  if (docs.length === 0) {
    return { templates: [], photos: 0, distinctPhotos: 0 };
  }
  const fastPassCount = options?.fastPassCount ?? FAST_PASS_PHOTOS;
  if (options?.onPreliminary && docs.length > fastPassCount * 2) {
    // A small, evenly spread first pass lets the screen act on recurring logos while the full pass keeps reading.
    const spread = Array.from({ length: fastPassCount }, (_, i) => docs[Math.floor(i * docs.length / fastPassCount)]!);
    const preliminary = await learnProjectBrandMarks({ ...project, documents: spread }, readSource, signal, undefined, { useWorkers: options.useWorkers });
    signal?.throwIfAborted();
    options.onPreliminary(preliminary);
  }
  const { cacheKey, files } = await resolveCacheKeyWithHandleVersions(project, docs, photoSetDigest, signal);
  signal?.throwIfAborted();
  const existing = cacheKey === null ? undefined : learnedMarkCache.get(cacheKey);
  if (existing) {
    return existing;
  }

  const prepared = await readValidPhotoPreps(project, docs.map(ref => ref.id), { brandSummary: true, signal, checkedFiles: files });
  let workerSummaries: ReadonlyMap<LibraryDocumentRef, BrandMarkPhotoSummary | null> | undefined;
  if (options?.useWorkers && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    const missing = docs.filter(ref => ref.source.kind === 'snapshot' && !prepared.get(ref.id)?.brandSummary);
    if (missing.length) {
      const { computeSnapshotBrandSummaries } = await import('@/lib/automation/project/jobs/projectMethodBatchPool');
      workerSummaries = await computeSnapshotBrandSummaries(project.id, missing, signal).catch(() => undefined);
      signal?.throwIfAborted();
    }
  }
  // Clustering compares photos pairwise and can hold the main thread even though each input is fitted.
  const worker = browserBrandMarkLearner(signal);
  let result: BrandMarkSet | undefined;
  if (worker) {
    try {
      result = await collectProjectBrandMarks(worker, docs, project, files, prepared, workerSummaries, signal, readSource);
    } catch {
      signal?.throwIfAborted();
    } finally {
      worker.close();
    }
  }
  if (!result) {
    const summaries: BrandMarkPhotoSummary[] = [];
    result = await collectProjectBrandMarks({
      add: image => { summaries.push(summarizePhotoForBrandMarks(image)); },
      addSummary: summary => { summaries.push(summary); },
      finish: () => assembleBrandMarkSetFromSummaries(summaries),
    }, docs, project, files, prepared, workerSummaries, signal, readSource);
  }

  if (cacheKey !== null && isCacheableBrandMarkSet(result)) {
    if (learnedMarkCache.size >= CACHE_LIMIT) {
      const oldest = learnedMarkCache.keys().next().value;
      if (oldest !== undefined) learnedMarkCache.delete(oldest);
    }
    learnedMarkCache.set(cacheKey, result);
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
