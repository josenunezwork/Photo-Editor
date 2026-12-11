import { deflateSync } from 'fflate';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { deriveClassicalSubject, localObjectModelMayAnswer } from '@/lib/automation/generalImage/methodLocalSubject';
import { readProjectMethodPixels, readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { summarizePhotoForBrandMarks } from '@/lib/marketplace/brandMarks';
import { photoMeasurementFileKey, photoMeasurementSourceKey, reusablePhotoMeasurements } from './photoMeasurementCache';
import { measurePhotoMessage } from './photoMeasurementWorker';
import { decodeProjectPhotoForBrandMarks } from './projectPhotoBrandRaster';
import { projectDocumentToFile } from './projectDocuments';
import { assessProjectSampleSubject } from './projectPhotoPrepSubject';
import type { ProjectPhotoPreparation } from './projectPhotoPrepStore';
import { renderProjectThumbnail } from './projectThumbnailRender';
import type { LibraryDocumentRef } from './types';

/** Bounds optional background work without imposing a decode cap on the editor. */
const MAX_IDLE_PHOTO_PIXELS = 64_000_000;
const THUMBNAIL_EDGE = 320;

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

  const sourceKey = photoMeasurementSourceKey(ref);
  const previewFile = file && /^image\/(jpeg|png|webp)$/u.test(file.type) ? file
    : ref.source.kind === 'snapshot' && !reusablePhotoMeasurements(ref.photoMeasurements, sourceKey, sourceKey)
      ? await projectDocumentToFile(ref).catch(() => null) : null;
  const measurement = previewFile
    ? await measurePhotoMessage({ kind: 'photo-measurement', file: previewFile, width: ref.width, height: ref.height, subject: false })
    : null;
  const rendered = thumbnail && previewFile && ref.source.kind === 'handle'
    ? await renderProjectThumbnail({ edge: THUMBNAIL_EDGE, source: { kind: 'file', file: previewFile, width: ref.width, height: ref.height } }).catch(() => null)
    : null;
  const raster = await decodeProjectPhotoForBrandMarks(ref, file);
  const brandSummary = raster ? summarizePhotoForBrandMarks(raster) : undefined;
  const classical = deriveClassicalSubject(source);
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
    ...(measurement && 'evidence' in measurement ? {
      measurements: measurement.evidence,
      // A folder File's lastModified is its read time, so its file key could never match again.
      ...(file && previewFile === file && ref.source.kind !== 'folder' ? { measurementFileKey: photoMeasurementFileKey(file) } : {}),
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
