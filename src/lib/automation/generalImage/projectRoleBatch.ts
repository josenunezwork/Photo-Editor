import { createFallbackCataloguePorts, summarizeRoleProgramToneSet, type CataloguePhotoInput } from './catalogueLayerRunner';
import type { Raster } from './layerProgramTypes';
import {
  holdProjectRolePhoto, MAX_ROLE_METHOD_PHOTOS, prepareProjectRoleSample, runProjectRoleMethodPhoto,
  type ProjectRoleConfidence, type ProjectRoleMethod, type ProjectRolePhoto,
} from './projectMethodSynthesis';
import type { CatalogueSetSummary, RoleProgram } from './roleProgramTypes';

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

/**
 * The set-median tone summary for one run's photos, as Try on builds it. Computed fresh for each run (never cached:
 * a photo unreadable in one run must not shape the next); undefined without tone sync or under 3 photos.
 */
export function projectRoleToneSet(method: ProjectRoleMethod, photoIds: readonly string[],
  read: ProjectRolePhotoReader, signal?: AbortSignal): Promise<CatalogueSetSummary | undefined> {
  if (method.program.policies.toneSync !== 'set-median' || photoIds.length < 3) return Promise.resolve(undefined);
  async function* photos(): AsyncIterable<CataloguePhotoInput> {
    for (const photoId of photoIds) {
      signal?.throwIfAborted();
      const input = await read(photoId).catch(() => null);
      signal?.throwIfAborted();
      if (input) yield { ...input, photoId };
    }
  }
  return summarizeRoleProgramToneSet(method.program, createFallbackCataloguePorts('browser-only'), photoIds.length, photos);
}

async function renderApprovedWithSource(method: ProjectRoleMethod, photoId: string,
  read: ProjectRolePhotoReader, setSummary?: CatalogueSetSummary): Promise<{ source: Raster | null; result: ProjectRolePhoto }> {
  const input = await read(photoId).catch(() => null);
  if (!input) return { source: null, result: holdProjectRolePhoto(photoId, ['source-unavailable']) };
  const result = await runProjectRoleMethodPhoto(method, { photoId, ...input, ...(setSummary ? { setSummary } : {}) })
    .catch(() => holdProjectRolePhoto(photoId, ['render-unavailable']));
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
  // One pre-pass per run. If it fails, brightness cannot be matched: every row is held rather than passed as recorded.
  let toneSetFailed = false;
  const setSummary = await projectRoleToneSet(method, photoIds, read, signal).catch(() => {
    signal?.throwIfAborted();
    toneSetFailed = true;
    return undefined;
  });
  for (const photoId of photoIds) {
    signal?.throwIfAborted();
    const { source, result } = toneSetFailed
      ? { source: null, result: holdProjectRolePhoto(photoId, ['tone-set-unavailable']) }
      : await renderApprovedWithSource(method, photoId, read, setSummary);
    signal?.throwIfAborted();
    await visit({ photoId, confidence: result.confidence,
      output: result.raster ? { sourceDigest: result.sourceDigest, outputDigest: result.outputDigest } : null,
      ...(setSummary ? { setSummary } : {}) }, result.raster, source);
  }
}

export async function reproduceApprovedRoleOutput(method: ProjectRoleMethod, row: ProjectRoleBatchRow,
  read: ProjectRolePhotoReader): Promise<Raster | null> {
  if (!row.output || row.confidence.tier !== 'auto-pass') return null;
  const result = await renderApprovedRolePhoto(method, row.photoId, read, row.setSummary);
  return result.raster && result.sourceDigest === row.output.sourceDigest && result.outputDigest === row.output.outputDigest
    ? result.raster : null;
}
