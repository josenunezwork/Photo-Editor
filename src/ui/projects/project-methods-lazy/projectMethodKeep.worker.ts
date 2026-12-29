import { Compositor } from '@/engine/Compositor';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { materializeProjectMethodCandidate, validateMethodCandidate } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { readDrawingBeforeAveraging } from '@/lib/automation/project/jobs/projectMethodEarlierDrawing';
import { methodJobJson, projectMethodTargetHead, sameProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodPlan';
import { buildProjectMethodResources, sameVisibleProjectMethodPixels } from '@/lib/automation/project/jobs/projectMethodResultResources';
import { measureProjectMethodTiming, startProjectMethodTiming } from '@/lib/automation/project/jobs/projectMethodTiming';
import { projectMethodSource, type MaterializedProjectMethodCandidate, type ProjectMethodTarget } from '@/lib/automation/project/jobs/projectMethodTypes';
import { linkedWitnessFileSize, PROJECT_METHOD_FILE_DECODER, PROJECT_METHOD_SNAPSHOT_DECODER } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import { encodePixelsToBlob, type PixelBuffer } from '@/lib/export/exportFormats';
import { decodeImageSurface } from '@/lib/image/decodeImageSurface';
import { unpackDecodedImageSurface } from '@/lib/image/decodeWorkerClient';
import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { toBrowserDecodableImageFile } from '@/lib/image/foreignImageFormat';
import {
  estimateProjectSnapshotBytes, listProjectSnapshotCasHashes, loadProjectDocumentSnapshotHeader,
  loadProjectDocumentSnapshotResource, MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES, prepareProjectDocumentSnapshot,
  PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, type PreparedProjectDocumentSnapshot,
} from '@/lib/library/projectDocuments';
import { STORED_PICTURE_EDGE } from '@/lib/library/thumbnailBudget';
import { assertDocumentFitsTextureLimit } from '@/lib/platform/gpuTextureLimits';
import { bumpRevision, remapImportedDocumentIds, type Document } from '@/model/Document';
import { layerSourceSize } from '@/model/Layer';
import { blobToDataUrl, snapshotRgbaToMask, assertSnapshotResourcePixels } from '@/ui/canvas/snapshot/snapshotEncode';
import { ensureSnapshotMaskLayerResource } from '@/ui/canvas/snapshot/snapshotLayerHydration';

export interface ProjectMethodKeepWork {
  readonly jobId: string;
  readonly ordinal: number;
  readonly target: ProjectMethodTarget;
  readonly title: string;
  readonly workingBytes: number;
  readonly sourceHandle?: FileSystemFileHandle;
  /** A desktop folder-linked photo: the host reads its File (a worker has no platform host) just before posting. */
  readonly sourceFolder?: true;
  readonly sourceFile?: File;
  readonly reviewRaster?: { readonly draftDigest: string; readonly plan: AutomationJobPlan; readonly record: MaterializedProjectMethodCandidate };
}

export interface ProjectMethodKeepWorkResult {
  readonly jobId: string;
  readonly ordinal: number;
  readonly candidateId: string;
  readonly payloadDigest: string;
  readonly rasterPayloadDigest?: string;
  readonly snapshot: PreparedProjectDocumentSnapshot;
  readonly originalSnapshot?: PreparedProjectDocumentSnapshot;
  readonly thumbnail: string | null;
  readonly timings?: readonly { name: string; start: number; duration: number }[];
  /**
   * Set only when this worker made the full-size result itself: the facts the keep host's onFullSizeResult tap carries
   * (no pixels, paths or names). The host forwards them and removes the field before Keep sees the result.
   */
  readonly fullSize?: ProjectMethodKeepFullSize;
}

export interface ProjectMethodKeepFullSize {
  readonly receipt: MaterializedProjectMethodCandidate['receipt'];
  readonly reviewOverride?: MaterializedProjectMethodCandidate['reviewOverride'];
}

let compositor: Compositor | undefined;
/** Cached CAS key set for this keep worker's lifetime; cleared on error or context loss. */
let cachedKnownHashes: Set<string> | null = null;

async function loadSnapshotSource(renderer: Compositor, tileId: string, target: ProjectMethodTarget,
  title: string, ownedIds: string[]): Promise<{ before: Document; pixels: PixelBuffer } | null> {
  const header = await loadProjectDocumentSnapshotHeader(tileId);
  if (!header || target.revisionAtAdd !== null && header.document.revision !== target.revisionAtAdd) return null;
  // This worker stores 8 bits and no named selections; the editor keeps both.
  if (header.document.bitDepth === 16 || header.savedSelections?.length) return null;
  assertDocumentFitsTextureLimit(header.document, renderer.caps.maxTextureSize);
  const source = projectMethodSource(target);
  const pixels = await loadProjectDocumentSnapshotResource(tileId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
  if (!pixels) return null;
  const digest = await sha256Bytes(pixels.data);
  if (methodJobJson(source) !== methodJobJson({
    id: source.id, sourceIdentity: target.documentRefId, revision: `snapshot:${tileId}:${target.revisionAtAdd ?? 0}`,
    originalByteDigest: digest, pixelDigest: digest, width: pixels.width, height: pixels.height,
    decoder: PROJECT_METHOD_SNAPSHOT_DECODER, orientation: 1, profile: 'srgb', originalProfile: null,
  })) return null;

  const runtime = remapImportedDocumentIds(header.document);
  const before = { ...runtime.document, name: title.trim() || runtime.document.name };
  if (before.selection) return null;
  for (const layer of before.layers) {
    ownedIds.push(layer.id);
    const originalId = runtime.sourceLayerIdByRuntimeId.get(layer.id)!;
    const size = layerSourceSize(layer);
    if (layer.type === 'raster') {
      const id = header.layerSourceResourceIds.get(originalId);
      const sharedComposite = header.compositeResource && id
        && header.resourceRefs?.[id]?.contentHash === header.compositeResource.contentHash;
      const sourcePixels = id === PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID || sharedComposite ? pixels : id
        ? await loadProjectDocumentSnapshotResource(tileId, id) : null;
      if (!sourcePixels) return null;
      assertSnapshotResourcePixels(sourcePixels, size.w, size.h, 'source');
      renderer.uploadPixelsToLayer(layer.id, size.w, size.h, sourcePixels.data);
    } else {
      ensureSnapshotMaskLayerResource(renderer.resources, layer);
    }
    if (layer.hasMask) {
      const id = header.layerMaskResourceIds.get(originalId);
      const mask = id && await loadProjectDocumentSnapshotResource(tileId, id);
      if (!mask) return null;
      assertSnapshotResourcePixels(mask, size.w, size.h, 'mask');
      renderer.resources.uploadMaskDataTopDown(layer.id, size.w, size.h, snapshotRgbaToMask(mask.data, size.w, size.h));
    }
  }
  return { before, pixels };
}

/**
 * A folder File's lastModified is its read time, so it cannot match the witness revision. Its size (the revision's
 * last field) and the sha256 of its bytes must, which is stronger than the handle's lastModified:size check.
 */
async function folderFileMatchesWitness(file: File, expected: ReturnType<typeof projectMethodSource>): Promise<boolean> {
  return `${file.size}` === linkedWitnessFileSize(expected.revision)
    && await sha256Bytes(new Uint8Array(await file.arrayBuffer())) === expected.originalByteDigest;
}

async function loadLinkedSource(renderer: Compositor, linked: { readonly handle: FileSystemFileHandle } | { readonly folderFile: File },
  target: ProjectMethodTarget, ownedIds: string[]): Promise<Document | null> {
  const expected = projectMethodSource(target);
  const file = 'handle' in linked ? await linked.handle.getFile() : linked.folderFile;
  if (expected.decoder !== PROJECT_METHOD_FILE_DECODER || expected.sourceIdentity !== target.documentRefId
    || ('handle' in linked ? expected.revision !== `file:${file.lastModified}:${file.size}` : !await folderFileMatchesWitness(file, expected))) return null;
  // The file's own bytes: a photo stored turned reaches the decoder below as another file, and would never match there.
  if ('handle' in linked && await sha256Bytes(new Uint8Array(await file.arrayBuffer())) !== expected.originalByteDigest) return null;
  // A result made while such a file was still read as it is stored lies the other way: it must be made again.
  const upright = await toBrowserDecodableImageFile(file), size = await probeImageMetadataDimensionsFast(upright);
  // Looks still read a JPEG that is turned by its XMP alone as it is stored; the editor turns it, so the two would not fit.
  if (upright !== file && upright.type === 'image/jpeg') return null;
  if (size && (size.width !== expected.width || size.height !== expected.height)) return null;
  const { decodeToDocument } = await import('@/lib/image/open');
  const { document: before } = await decodeToDocument(file, renderer.resources,
    (id, image) => renderer.uploadImageToLayer(id, image),
    {
      maxTextureSize: renderer.caps.maxTextureSize, allowTextureLimitResize: false, preserveExistingResources: true,
      // The witness's dimensions are safe to reuse once the exact file bytes have been checked.
      probe: { file, source: expected, width: expected.width, height: expected.height },
      async decodeSurface(request, bytes) {
        return unpackDecodedImageSurface(await decodeImageSurface(request, bytes));
      },
    });
  ownedIds.push(...before.layers.map(layer => layer.id));
  if (target.revisionAtAdd !== null && before.revision !== target.revisionAtAdd) return null;
  return before;
}

async function prepare({ jobId, ordinal, target, title, sourceHandle, sourceFolder, sourceFile, reviewRaster }: ProjectMethodKeepWork): Promise<ProjectMethodKeepWorkResult | null> {
  const tileId = target.headTileDocumentId;
  const linked = sourceHandle ? { handle: sourceHandle } : sourceFolder && sourceFile ? { folderFile: sourceFile } : null;
  if (!tileId && !linked) return null;
  const candidate = await measureProjectMethodTiming('keep.worker-candidate', () => automationJobsDatabase.readMethodCandidate(jobId, ordinal));
  if (!candidate || candidate.sourceHead && !sameProjectMethodSourceHead(candidate.sourceHead, projectMethodTargetHead(target))) return null;
  let full = candidate;
  let fullSize: ProjectMethodKeepFullSize | undefined;
  if (candidate.candidate.deferredRaster) {
    const finishRaster = startProjectMethodTiming('keep.worker-raster');
    if (reviewRaster && reviewRaster.draftDigest === candidate.payloadDigest
      && reviewRaster.record.id === candidate.id && reviewRaster.record.jobId === jobId && reviewRaster.record.ordinal === ordinal
      && reviewRaster.record.receipt.planDigest === candidate.receipt.planDigest && !reviewRaster.record.candidate.deferredRaster
      && await validateMethodCandidate(reviewRaster.plan, reviewRaster.record)) {
      full = reviewRaster.record;
    } else {
      const { job, item } = await automationJobsDatabase.loadItemWithJob(jobId, ordinal);
      if (!job || item?.methodResult?.payloadDigest !== candidate.payloadDigest) return null;
      const materialized = await materializeProjectMethodCandidate(job.plan, candidate);
      if (materialized.kind !== 'full') return null;
      full = materialized.record;
      fullSize = { receipt: full.receipt, ...(full.reviewOverride !== undefined ? { reviewOverride: full.reviewOverride } : {}) };
    }
    finishRaster();
  }
  if (!full.nativePixels) return null;
  const renderer = compositor ??= new Compositor(new OffscreenCanvas(1, 1));
  const ownedIds: string[] = [];
  let documentId = '';
  try {
    const finishSource = startProjectMethodTiming('keep.worker-source');
    const snapshotSource = tileId ? await loadSnapshotSource(renderer, tileId, target, title, ownedIds) : null;
    const before = tileId ? snapshotSource?.before : await loadLinkedSource(renderer, linked!, target, ownedIds);
    if (!before) return null;
    const pixels = snapshotSource?.pixels ?? { ...projectMethodSource(target), data: candidate.candidate.source.rgba };
    documentId = before.id;
    const reopened = renderer.readCompositePixelsSrgb(before);
    const drawsAsSavedBeforeAveraging = async () => {
      const oldest = await readDrawingBeforeAveraging(renderer, before, () => automationJobsDatabase.loadItemWithJob(jobId, ordinal));
      return oldest !== null && sameVisibleProjectMethodPixels(oldest, pixels.data);
    };
    if (reopened.width !== pixels.width || reopened.height !== pixels.height
      || !sameVisibleProjectMethodPixels(reopened.data, pixels.data)
        // A photo saved before small layers were averaged still matches the way it was drawn then.
        && !sameVisibleProjectMethodPixels(renderer.readEarlierCompositePixelsSrgb(before).data, pixels.data)
        && !await drawsAsSavedBeforeAveraging()
      // readMethodCandidate already checked the source pixels against the receipt digest.
      || !tileId && candidate.receipt.pixelDigest !== projectMethodSource(target).pixelDigest) return null;
    finishSource();

    const resources = buildProjectMethodResources(full.candidate, before, full.nativePixels);
    const after = bumpRevision(resources.after);
    assertDocumentFitsTextureLimit(after, renderer.caps.maxTextureSize);
    if (estimateProjectSnapshotBytes(after, 'editable') > MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES) return null;
    const storedHashes = cachedKnownHashes ??= await measureProjectMethodTiming('keep.worker-cas-keys', listProjectSnapshotCasHashes);
    // Copy per photo so uncommitted casWrites from originalSnapshot never leak to a later photo before commit.
    const knownHashes = new Set(storedHashes);
    const linkedRasters = new Map<string, PixelBuffer | null>();
    const readOriginalRaster = (layer: Document['layers'][number]) => {
      const pixels = renderer.readLayerPixelsSrgb(layer);
      linkedRasters.set(layer.id, pixels);
      return pixels;
    };
    const finishOriginal = startProjectMethodTiming('keep.worker-original-encode');
    const originalSnapshot = tileId ? undefined : prepareProjectDocumentSnapshot({ document: before, fidelity: 'editable',
      composite: reopened, readLayerPixels: readOriginalRaster,
      readMaskPixels: layer => renderer.readMaskPixelsSrgb(layer) }, knownHashes);
    if (originalSnapshot) finishOriginal();
    for (const entry of originalSnapshot?.casWrites ?? []) knownHashes.add(entry.contentHash);
    const newRasters = new Map(resources.rasters.map(raster => [raster.id, raster]));
    ownedIds.push(...newRasters.keys());
    const finishRender = startProjectMethodTiming('keep.worker-render');
    resources.upload(renderer);
    const composite = renderer.readCompositePixelsSrgb(after);
    finishRender();
    const finishEncode = startProjectMethodTiming('keep.worker-editable-encode');
    const snapshot = prepareProjectDocumentSnapshot({
      document: after,
      fidelity: 'editable',
      composite,
      readLayerPixels: layer => newRasters.get(layer.id) ?? linkedRasters.get(layer.id) ?? renderer.readLayerPixelsSrgb(layer),
      readMaskPixels: layer => renderer.readMaskPixelsSrgb(layer),
    }, knownHashes);
    finishEncode();
    let thumbnail: string | null = null;
    try {
      const sample = Math.max(after.width, after.height) > STORED_PICTURE_EDGE ? renderer.captureCompositeSample(after, STORED_PICTURE_EDGE, true) : composite;
      thumbnail = await measureProjectMethodTiming('keep.worker-thumbnail', async () =>
        blobToDataUrl(await encodePixelsToBlob(sample, { format: 'png', resolution: after.dpi })));
    } catch { /* The existing thumbnail can remain when a new preview cannot be encoded. */ }
    if (renderer.isContextLost()) {
      cachedKnownHashes = null;
      return null;
    }
    return { jobId, ordinal, candidateId: candidate.id, payloadDigest: candidate.payloadDigest,
      ...(candidate.candidate.deferredRaster ? { rasterPayloadDigest: full.payloadDigest } : {}), snapshot, originalSnapshot, thumbnail,
      ...(fullSize ? { fullSize } : {}) };
  } finally {
    for (const id of ownedIds) renderer.disposeLayerResource(id);
    renderer.releaseDocumentPagingResources(documentId, ownedIds, true);
  }
}

globalThis.addEventListener('message', async (event: MessageEvent<ProjectMethodKeepWork>) => {
  let prepared: ProjectMethodKeepWorkResult | null = null;
  try { prepared = await prepare(event.data); }
  catch {
    cachedKnownHashes = null;
    /* The publisher can report a preparation failure before writing any intent. */
  }
  // IndexedDB accepts immutable Blobs. Build them here so posting the result and
  // serializing the storage write do not copy compressed rasters on the editor thread.
  const asBlobs = (snapshot: PreparedProjectDocumentSnapshot): PreparedProjectDocumentSnapshot => ({
    ...snapshot,
    casWrites: snapshot.casWrites.map(entry => ({
      ...entry,
      data: entry.data instanceof Uint8Array ? new Blob([entry.data.buffer instanceof ArrayBuffer
        ? new Uint8Array(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength)
        : new Uint8Array(entry.data)]) : entry.data,
    })),
  });
  if (!prepared) {
    if (import.meta.env.DEV) performance.clearMeasures();
    globalThis.postMessage(null);
    return;
  }
  const finishTransfer = startProjectMethodTiming('keep.worker-blobs');
  const snapshot = asBlobs(prepared.snapshot);
  const originalSnapshot = prepared.originalSnapshot && asBlobs(prepared.originalSnapshot);
  finishTransfer();
  const timings = import.meta.env.DEV ? performance.getEntriesByType('measure').map(({ name, startTime, duration }) =>
    ({ name, start: performance.timeOrigin + startTime, duration })) : undefined;
  if (import.meta.env.DEV) performance.clearMeasures();
  globalThis.postMessage({ ...prepared, snapshot, originalSnapshot, ...(timings ? { timings } : {}) });
});
