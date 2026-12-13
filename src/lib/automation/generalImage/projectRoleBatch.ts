import { createFallbackCataloguePorts, summarizeRoleProgramToneSet, type CataloguePhotoInput } from './catalogueLayerRunner';
import type { CatalogueSetSummary } from './catalogueSetSummary';
import type { Raster } from './layerProgramTypes';
import {
  holdProjectRolePhoto, MAX_ROLE_METHOD_PHOTOS, prepareProjectRoleSample, runProjectRoleMethodPhoto,
  type ProjectRoleConfidence, type ProjectRoleMethod, type ProjectRolePhoto,
} from './projectMethodSynthesis';
import type { RoleProgram } from './roleProgramTypes';

export type ProjectRolePhotoReader = (photoId: string) => Promise<{
  readonly source: Raster;
  readonly peopleChecked?: 'clear' | 'detected';
}>;
export interface ProjectRoleBatchRow {
  readonly photoId: string;
  readonly confidence: ProjectRoleConfidence;
  readonly output: Readonly<{ sourceDigest: string; outputDigest: string }> | null;
}

export async function previewRoleSample(program: RoleProgram, photoId: string, read: ProjectRolePhotoReader) {
  const input = await read(photoId).catch(() => null);
  if (!input) return { before: null, sample: holdProjectRolePhoto(photoId, ['source-unavailable']) };
  const sample = await prepareProjectRoleSample(program, { photoId, ...input })
    .catch(() => holdProjectRolePhoto(photoId, ['render-unavailable']));
  return { before: input.source, sample };
}

const toneSets = new WeakMap<ProjectRoleMethod, Map<string, Promise<CatalogueSetSummary | undefined>>>();

/**
 * The set-median tone summary for one run's photos, as Try on builds it: computed once per method and photo set, then
 * shared by the batch, review and reproduce. Undefined (the program runs as recorded) without tone sync or under 3 photos.
 */
export function projectRoleToneSet(method: ProjectRoleMethod, photoIds: readonly string[] | undefined,
  read: ProjectRolePhotoReader): Promise<CatalogueSetSummary | undefined> {
  if (!photoIds || method.program.policies.toneSync !== 'set-median' || photoIds.length < 3) return Promise.resolve(undefined);
  const key = JSON.stringify([...photoIds].sort());
  let byMethod = toneSets.get(method);
  if (!byMethod) toneSets.set(method, byMethod = new Map());
  const cached = byMethod.get(key);
  if (cached) return cached;
  async function* photos(): AsyncIterable<CataloguePhotoInput> {
    for (const photoId of photoIds!) {
      const input = await read(photoId).catch(() => null);
      if (input) yield { ...input, photoId };
    }
  }
  const pending = summarizeRoleProgramToneSet(method.program, createFallbackCataloguePorts('browser-only'), photoIds.length, photos);
  byMethod.set(key, pending);
  pending.catch(() => byMethod.delete(key));
  return pending;
}

/** `setPhotoIds` names the run's photo set, so a review matches the batch that produced the row. */
export async function renderApprovedRolePhoto(method: ProjectRoleMethod, photoId: string,
  read: ProjectRolePhotoReader, setPhotoIds?: readonly string[]): Promise<ProjectRolePhoto> {
  const setSummary = await projectRoleToneSet(method, setPhotoIds, read).catch(() => undefined);
  const input = await read(photoId).catch(() => null);
  if (!input) return holdProjectRolePhoto(photoId, ['source-unavailable']);
  return runProjectRoleMethodPhoto(method, { photoId, ...input, ...(setSummary ? { setSummary } : {}) })
    .catch(() => holdProjectRolePhoto(photoId, ['render-unavailable']));
}

/** Delivers at most one raster at a time; the held disposition carries reasons but no writable result. */
export async function runProjectRoleBatch(method: ProjectRoleMethod, photoIds: readonly string[], read: ProjectRolePhotoReader,
  visit: (row: ProjectRoleBatchRow, raster: Raster | null) => Promise<void> | void,
  signal?: AbortSignal): Promise<void> {
  if (photoIds.length > MAX_ROLE_METHOD_PHOTOS || new Set(photoIds).size !== photoIds.length) {
    throw new Error('A method batch requires up to 300 distinct photos.');
  }
  await projectRoleToneSet(method, photoIds, read).catch(() => undefined);
  for (const photoId of photoIds) {
    signal?.throwIfAborted();
    const result = await renderApprovedRolePhoto(method, photoId, read, photoIds);
    signal?.throwIfAborted();
    await visit({ photoId, confidence: result.confidence,
      output: result.raster ? { sourceDigest: result.sourceDigest, outputDigest: result.outputDigest } : null }, result.raster);
  }
}

export async function reproduceApprovedRoleOutput(method: ProjectRoleMethod, row: ProjectRoleBatchRow,
  read: ProjectRolePhotoReader, setPhotoIds?: readonly string[]): Promise<Raster | null> {
  if (!row.output || row.confidence.tier !== 'auto-pass') return null;
  const result = await renderApprovedRolePhoto(method, row.photoId, read, setPhotoIds);
  return result.raster && result.sourceDigest === row.output.sourceDigest && result.outputDigest === row.output.outputDigest
    ? result.raster : null;
}
