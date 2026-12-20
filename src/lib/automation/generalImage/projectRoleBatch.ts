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

export type ProjectRolePhotoReader = (photoId: string) => Promise<{
  readonly source: Raster;
  readonly peopleChecked?: 'clear' | 'detected';
}>;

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
  sharedPorts?: LayerProgramCataloguePorts,
): Promise<CatalogueSetSummary | undefined> {
  if (method.program.policies.toneSync !== 'set-median' || photoIds.length < 3) return Promise.resolve(undefined);
  const ports = sharedPorts ?? createFallbackCataloguePorts('browser-only');
  async function* photos(): AsyncIterable<CataloguePhotoInput> {
    for (const photoId of photoIds) {
      signal?.throwIfAborted();
      const input = await read(photoId).catch(() => null);
      signal?.throwIfAborted();
      if (input) yield { ...input, photoId };
    }
  }
  const cacheOptions: SummarizeRoleProgramToneSetOptions | undefined = sharedPorts
    ? { cacheOnPorts: true }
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

export interface RunProjectRoleBatchOptions {
  /** Full target photo IDs used to compute the set-median tone summary when continuing a partial batch. */
  readonly toneSetPhotoIds?: readonly string[];
}

/**
 * Delivers one row at a time with its output raster and the source it was rendered from (so a review can make its
 * thumbnails without rendering again); both are dropped after `visit`. The held disposition carries reasons but no
 * writable result.
 */
export async function runProjectRoleBatch(method: ProjectRoleMethod, photoIds: readonly string[], read: ProjectRolePhotoReader,
  visit: (row: ProjectRoleBatchRow, raster: Raster | null, source: Raster | null) => Promise<void> | void,
  signal?: AbortSignal, options?: RunProjectRoleBatchOptions): Promise<void> {
  const toneIds = options?.toneSetPhotoIds ?? photoIds;
  if (
    photoIds.length > MAX_ROLE_METHOD_PHOTOS
    || new Set(photoIds).size !== photoIds.length
    || toneIds.length > MAX_ROLE_METHOD_PHOTOS
    || new Set(toneIds).size !== toneIds.length
  ) {
    throw new Error('A method batch requires up to 300 distinct photos.');
  }
  signal?.throwIfAborted();
  const ports = createFallbackCataloguePorts('browser-only');
  try {
    // One pre-pass per run. If it fails, brightness cannot be matched: every row is held rather than passed as recorded.
    let toneSetFailed = false;
    const setSummary = await runToneSetPrepass(method, toneIds, read, signal, ports).catch(() => {
      signal?.throwIfAborted();
      toneSetFailed = true;
      return undefined;
    });
    if (toneSetFailed) clearCatalogueTonePrepassCache(ports);
    else if (options?.toneSetPhotoIds) {
      const runSet = new Set(photoIds);
      for (const id of toneIds) if (!runSet.has(id)) dropCatalogueTonePrepassEntry(ports, id);
    }
    for (const photoId of photoIds) {
      signal?.throwIfAborted();
      const { source, result } = toneSetFailed
        ? { source: null, result: holdProjectRolePhoto(photoId, ['tone-set-unavailable']) }
        : await renderApprovedWithSource(method, photoId, read, setSummary, ports);
      dropCatalogueTonePrepassEntry(ports, photoId);
      signal?.throwIfAborted();
      await visit({ photoId, confidence: result.confidence,
        output: result.raster ? { sourceDigest: result.sourceDigest, outputDigest: result.outputDigest } : null,
        ...(setSummary ? { setSummary } : {}) }, result.raster, source);
    }
  } finally {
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
