import {
  clearCatalogueTonePrepassCache,
  createFallbackCataloguePorts,
  dropCatalogueTonePrepassEntry,
  summarizeRoleProgramToneSet,
  type CataloguePhotoInput,
  type SummarizeRoleProgramToneSetOptions,
} from './catalogueLayerRunner';
import type { Raster } from './layerProgramTypes';
import { releaseGeneralImagePixelStringCache } from './pixelStringCache';
import {
  holdProjectRolePhoto, MAX_ROLE_METHOD_PHOTOS, prepareProjectRoleSample, runProjectRoleMethodPhoto,
  type ProjectRoleConfidence, type ProjectRoleMethod, type ProjectRolePhoto,
} from './projectMethodSynthesis';
import type { CatalogueSetSummary, LayerProgramCataloguePorts, RoleProgram } from './roleProgramTypes';

/**
 * Byte cap for retaining read inputs across the set-median tone pre-pass and Pass 2 of one `runProjectRoleBatch`
 * run. Covers small batches (e.g. 3–4 × 4 MP photos) so each photo is read and atlased once while strictly bounding
 * memory on 300-photo batches; each entry is dropped as Pass 2 consumes it and cleared in `finally`.
 */
export const MAX_ROLE_BATCH_PREPASS_SOURCE_BYTES = 64 * 1024 * 1024;
const MAX_ROLE_BATCH_PREPASS_ATLAS_BYTES = 64 * 1024 * 1024;

export type ProjectRolePhotoReader = (photoId: string) => Promise<{
  readonly source: Raster;
  readonly peopleChecked?: 'clear' | 'detected';
}>;
type ProjectRoleReadResult = Awaited<ReturnType<ProjectRolePhotoReader>>;

interface TonePrepassBuffer {
  readonly ports: LayerProgramCataloguePorts;
  readonly inputs: Map<string, ProjectRoleReadResult>;
  readonly failedReads: Set<string>;
  readonly maxSourceBytes: number;
  usedSourceBytes: number;
}

export interface ProjectRoleBatchRow {
  readonly photoId: string;
  readonly confidence: ProjectRoleConfidence;
  readonly output: Readonly<{ sourceDigest: string; outputDigest: string }> | null;
  /** The run's set-median tone summary, shared by every row of one run; review and export render with it. */
  readonly setSummary?: CatalogueSetSummary;
}

/** `setSummary` is the row's run summary, so a row preview shows the pixels the batch produced. */
export async function previewRoleSample(program: RoleProgram, photoId: string, read: ProjectRolePhotoReader,
  setSummary?: CatalogueSetSummary) {
  const input = await read(photoId).catch(() => null);
  if (!input) return { before: null, sample: holdProjectRolePhoto(photoId, ['source-unavailable']) };
  const sample = await prepareProjectRoleSample(program, { photoId, ...input, ...(setSummary ? { setSummary } : {}) })
    .catch(() => holdProjectRolePhoto(photoId, ['render-unavailable']));
  return { before: input.source, sample };
}

function runToneSetPrepass(
  method: ProjectRoleMethod,
  photoIds: readonly string[],
  read: ProjectRolePhotoReader,
  signal?: AbortSignal,
  buffer?: TonePrepassBuffer,
): Promise<CatalogueSetSummary | undefined> {
  if (method.program.policies.toneSync !== 'set-median' || photoIds.length < 3) return Promise.resolve(undefined);
  const ports = buffer?.ports ?? createFallbackCataloguePorts('browser-only');
  async function* photos(): AsyncIterable<CataloguePhotoInput> {
    for (const photoId of photoIds) {
      signal?.throwIfAborted();
      const input = await read(photoId).catch(() => null);
      signal?.throwIfAborted();
      if (!input) {
        buffer?.failedReads.add(photoId);
        continue;
      }
      if (buffer) {
        const bytes = input.source.data.byteLength;
        if (buffer.usedSourceBytes + bytes <= buffer.maxSourceBytes) {
          buffer.inputs.set(photoId, input);
          buffer.usedSourceBytes += bytes;
        }
      }
      yield { ...input, photoId };
    }
  }
  const cacheOptions: SummarizeRoleProgramToneSetOptions | undefined = buffer
    ? {
        cacheOnPorts: true,
        strictProjectMethod: true,
        maxAtlasBytes: MAX_ROLE_BATCH_PREPASS_ATLAS_BYTES,
        shouldCacheAtlas: photoId => buffer.inputs.has(photoId),
      }
    : undefined;
  return summarizeRoleProgramToneSet(method.program, ports, photoIds.length, photos, undefined, cacheOptions);
}

/**
 * The set-median tone summary for one run's photos, as Try on builds it. Computed fresh for each run (never cached:
 * a photo unreadable in one run must not shape the next); undefined without tone sync or under 3 photos.
 */
export function projectRoleToneSet(method: ProjectRoleMethod, photoIds: readonly string[],
  read: ProjectRolePhotoReader, signal?: AbortSignal): Promise<CatalogueSetSummary | undefined> {
  return runToneSetPrepass(method, photoIds, read, signal);
}

async function renderApprovedWithSource(method: ProjectRoleMethod, photoId: string,
  read: ProjectRolePhotoReader, setSummary?: CatalogueSetSummary,
  ports?: LayerProgramCataloguePorts): Promise<{ source: Raster | null; result: ProjectRolePhoto }> {
  const input = await read(photoId).catch(() => null);
  if (!input) return { source: null, result: holdProjectRolePhoto(photoId, ['source-unavailable']) };
  const result = await runProjectRoleMethodPhoto(method, {
    photoId, ...input, ...(setSummary ? { setSummary } : {}), ...(ports ? { ports } : {}),
  }).catch(() => holdProjectRolePhoto(photoId, ['render-unavailable']));
  return { source: input.source, result };
}

/** `setSummary` is the run's summary (the row's), so a review matches the batch that produced the row. */
export async function renderApprovedRolePhoto(method: ProjectRoleMethod, photoId: string,
  read: ProjectRolePhotoReader, setSummary?: CatalogueSetSummary): Promise<ProjectRolePhoto> {
  return (await renderApprovedWithSource(method, photoId, read, setSummary)).result;
}

/**
 * Delivers one row at a time with its output raster and the source it was rendered from (so a review can make its
 * thumbnails without rendering again); both are dropped after `visit`. The held disposition carries reasons but no
 * writable result.
 */
export async function runProjectRoleBatch(method: ProjectRoleMethod, photoIds: readonly string[], read: ProjectRolePhotoReader,
  visit: (row: ProjectRoleBatchRow, raster: Raster | null, source: Raster | null) => Promise<void> | void,
  signal?: AbortSignal): Promise<void> {
  if (photoIds.length > MAX_ROLE_METHOD_PHOTOS || new Set(photoIds).size !== photoIds.length) {
    throw new Error('A method batch requires up to 300 distinct photos.');
  }
  signal?.throwIfAborted();
  const ports = createFallbackCataloguePorts('browser-only');
  const prepass: TonePrepassBuffer = {
    ports,
    inputs: new Map(),
    failedReads: new Set(),
    maxSourceBytes: MAX_ROLE_BATCH_PREPASS_SOURCE_BYTES,
    usedSourceBytes: 0,
  };
  try {
    // One pre-pass per run. If it fails, brightness cannot be matched: every row is held rather than passed as recorded.
    let toneSetFailed = false;
    const setSummary = await runToneSetPrepass(method, photoIds, read, signal, prepass).catch(() => {
      signal?.throwIfAborted();
      toneSetFailed = true;
      return undefined;
    });
    if (toneSetFailed) {
      prepass.inputs.clear();
      prepass.usedSourceBytes = 0;
      clearCatalogueTonePrepassCache(ports);
    }
    for (const photoId of photoIds) {
      signal?.throwIfAborted();
      let source: Raster | null;
      let result: ProjectRolePhoto;
      if (toneSetFailed) {
        source = null;
        result = holdProjectRolePhoto(photoId, ['tone-set-unavailable']);
      } else {
        const cachedInput = prepass.inputs.get(photoId);
        if (cachedInput !== undefined) {
          prepass.inputs.delete(photoId);
          prepass.usedSourceBytes = Math.max(0, prepass.usedSourceBytes - cachedInput.source.data.byteLength);
        }
        const readForPhoto = cachedInput !== undefined
          ? () => Promise.resolve(cachedInput)
          : prepass.failedReads.has(photoId)
            ? () => Promise.reject(new Error('source-unavailable'))
            : read;
        ({ source, result } = await renderApprovedWithSource(method, photoId, readForPhoto, setSummary, ports));
        dropCatalogueTonePrepassEntry(ports, photoId);
      }
      signal?.throwIfAborted();
      await visit({ photoId, confidence: result.confidence,
        output: result.raster ? { sourceDigest: result.sourceDigest, outputDigest: result.outputDigest } : null,
        ...(setSummary ? { setSummary } : {}) }, result.raster, source);
    }
  } finally {
    prepass.inputs.clear();
    prepass.failedReads.clear();
    prepass.usedSourceBytes = 0;
    clearCatalogueTonePrepassCache(ports);
    releaseGeneralImagePixelStringCache();
  }
}

export async function reproduceApprovedRoleOutput(method: ProjectRoleMethod, row: ProjectRoleBatchRow,
  read: ProjectRolePhotoReader): Promise<Raster | null> {
  if (!row.output || row.confidence.tier !== 'auto-pass') return null;
  const result = await renderApprovedRolePhoto(method, row.photoId, read, row.setSummary);
  return result.raster && result.sourceDigest === row.output.sourceDigest && result.outputDigest === row.output.outputDigest
    ? result.raster : null;
}
