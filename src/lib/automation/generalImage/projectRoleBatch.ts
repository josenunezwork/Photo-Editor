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

export async function renderApprovedRolePhoto(method: ProjectRoleMethod, photoId: string,
  read: ProjectRolePhotoReader): Promise<ProjectRolePhoto> {
  const input = await read(photoId).catch(() => null);
  if (!input) return holdProjectRolePhoto(photoId, ['source-unavailable']);
  return runProjectRoleMethodPhoto(method, { photoId, ...input })
    .catch(() => holdProjectRolePhoto(photoId, ['render-unavailable']));
}

/** Delivers at most one raster at a time; the held disposition carries reasons but no writable result. */
export async function runProjectRoleBatch(method: ProjectRoleMethod, photoIds: readonly string[], read: ProjectRolePhotoReader,
  visit: (row: ProjectRoleBatchRow, raster: Raster | null) => Promise<void> | void,
  signal?: AbortSignal): Promise<void> {
  if (photoIds.length > MAX_ROLE_METHOD_PHOTOS || new Set(photoIds).size !== photoIds.length) {
    throw new Error('A method batch requires up to 300 distinct photos.');
  }
  for (const photoId of photoIds) {
    signal?.throwIfAborted();
    const result = await renderApprovedRolePhoto(method, photoId, read);
    signal?.throwIfAborted();
    await visit({ photoId, confidence: result.confidence,
      output: result.raster ? { sourceDigest: result.sourceDigest, outputDigest: result.outputDigest } : null }, result.raster);
  }
}

export async function reproduceApprovedRoleOutput(method: ProjectRoleMethod, row: ProjectRoleBatchRow,
  read: ProjectRolePhotoReader): Promise<Raster | null> {
  if (!row.output || row.confidence.tier !== 'auto-pass') return null;
  const result = await renderApprovedRolePhoto(method, row.photoId, read);
  return result.raster && result.sourceDigest === row.output.sourceDigest && result.outputDigest === row.output.outputDigest
    ? result.raster : null;
}
