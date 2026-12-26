/**
 * Runs a recipe-batch recorded automation on a whole project, client-side (plan rec-automate, rec-batchrun2).
 * No new job kind and no change to `project-batch-v1`: shaped like `runProjectRoleBatch`, one photo at a time, so at
 * most one source and one output raster are live. Per photo the facts are built exactly as Try on builds them and
 * the output is drawn by Try on's own renderer (`recordedTryOnRenderV1`: role tier, then text steps on a detached
 * per-photo copy, never the open document), so a photo's output equals its Try on after picture. A photo is all or nothing: any hold (a failed precondition, or a step with no headless runner) gives
 * reasons and no raster.
 */

import { saveSizeLineStyle } from '@/model/sizeLineIdentity';
import { recordedPixelDigestV1 } from './recordedAnnotatedImage';
import type { RecordedAutomationV1 } from './recordedAutomationTypes';
import { recordedProjectRunHoldsV1 } from './recordedBatch';
import type { RecordedEffectPainterV1, RecordedTextPainterV1 } from './recordedDocumentRender';
import type { RecordedCompiledPlanV1 } from './recordedCompile';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import type { RecordedReplayHoldV1 } from './recordedReplay';
import type { RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { recordedJudgeFrameV1, recordedPeopleCheckNeededV1, recordedTryOnRenderV1, type RecordedPeopleCheckV1, type RecordedTryOnRenderV1 } from './useRecordedReplayDraft';

/** Same cap as `MAX_ROLE_METHOD_PHOTOS`. */
export const RECORDED_PROJECT_RUN_MAX_PHOTOS = 300;

/** One photo as read for the run: its pixels and, when asked for, the people check (absent: it could not run). */
export type RecordedProjectPhotoV1 = RecordedRoleSampleV1 & Readonly<{ peopleChecked?: RecordedPeopleCheckV1 }>;
/**
 * Reads one photo. `need.people` is true only when the automation has "Skip photos with a person"; the reader then
 * runs the people check, and every other run pays nothing for it.
 */
export type RecordedProjectPhotoReaderV1 = (photoId: string, need: Readonly<{ people: boolean }>) => Promise<RecordedProjectPhotoV1>;
export type RecordedProjectRasterV1 = Readonly<{ width: number; height: number; data: Uint8Array }>;

export interface RecordedProjectRunRowV1 {
  readonly photoId: string;
  /** Empty when the photo ran; otherwise why it is held. */
  readonly holds: readonly RecordedReplayHoldV1[];
  readonly output: Readonly<{ sourceDigest: string; outputDigest: string }> | null;
  readonly keptAt?: RecordedTryOnRenderV1['keptAt'];
}

export interface RecordedProjectRunOptionsV1 {
  /** Draws text steps; omitted: the page painter (text.ts). Tests pass a synthetic one. */
  readonly textPainter?: RecordedTextPainterV1 | null;
  /** Draws Looks and filters the CPU cannot; omitted: the editor's renderer. Tests pass a synthetic one. */
  readonly effectPainter?: RecordedEffectPainterV1;
  /** This run places text recorded on a part (the product) on the whole photo instead (`recordedOnWholePhotoV1`). */
  readonly wholePhoto?: boolean;
}

interface PhotoResult { readonly row: RecordedProjectRunRowV1; readonly raster: RecordedProjectRasterV1 | null }

async function runPhoto(compiled: RecordedCompiledPlanV1, automation: RecordedAutomationV1, photoId: string, pixels: RecordedProjectPhotoV1, signal?: AbortSignal,
  options: RecordedProjectRunOptionsV1 = {}): Promise<PhotoResult> {
  // Try on's own render (facts, role tier, document steps on a detached copy), so the output equals its after picture.
  const sourceDigest = await recordedPixelDigestV1(pixels.width, pixels.height, pixels.data);
  signal?.throwIfAborted();
  // One judge frame (rec-onejudge): above the pixel limit the product is found, counted and bound on the same 1024 px
  // frame Try on judges on; the output is still drawn on the full photo. Smaller photos are their own judge frame.
  const judgeOn = recordedJudgeFrameV1(pixels);
  const { replay, after, roleTier, documentHolds, keptAt } = await recordedTryOnRenderV1(automation, pixels,
    { compiled, sourceSha256: sourceDigest, ...(options.textPainter !== undefined ? { textPainter: options.textPainter } : {}), ...(signal ? { signal } : {}),
      ...(options.effectPainter ? { effectPainter: options.effectPainter } : {}), ...(options.wholePhoto ? { wholePhoto: true } : {}),
      ...(judgeOn !== pixels ? { judgeOn } : {}),
      ...(pixels.peopleChecked !== undefined ? { peopleChecked: pixels.peopleChecked } : {}) });
  signal?.throwIfAborted();
  const holds = replay.status === 'nothing'
    ? [{ stepId: '*', reason: 'nothing-to-do' as const }]
    : recordedProjectRunHoldsV1(compiled, replay, roleTier, documentHolds);
  const raster = after;
  if (holds.length > 0 || !raster) return { row: { photoId, holds, output: null }, raster: null };
  const outputDigest = await recordedPixelDigestV1(raster.width, raster.height, raster.data);
  return { row: { photoId, holds, output: { sourceDigest, outputDigest }, ...(keptAt !== undefined ? { keptAt } : {}) }, raster };
}

/** A photo that could not be read or drawn: held, not fatal to the run (unless the run was aborted). */
function unreadableRow(photoId: string, error: unknown, signal?: AbortSignal): PhotoResult {
  signal?.throwIfAborted();
  return { row: { photoId, holds: [{ stepId: '*', reason: 'unreadable' }], output: null }, raster: null };
}

/** Delivers at most one raster at a time; a held photo carries reasons and no raster. An aborted run throws and delivers nothing further. */
export async function runRecordedProjectBatchV1(automation: RecordedAutomationV1, photoIds: readonly string[],
  read: RecordedProjectPhotoReaderV1,
  visit: (row: RecordedProjectRunRowV1, raster: RecordedProjectRasterV1 | null) => Promise<void> | void,
  signal?: AbortSignal, options: RecordedProjectRunOptionsV1 = {}): Promise<void> {
  if (photoIds.length > RECORDED_PROJECT_RUN_MAX_PHOTOS || new Set(photoIds).size !== photoIds.length) {
    throw new Error('A recorded automation batch requires up to 300 distinct photos.');
  }
  // Compiled once for the whole run: the automation does not change between photos.
  const compiled = compileRecordedForReplayV1(automation);
  if (compiled.sizeLineStyle) saveSizeLineStyle(compiled.sizeLineStyle.style);
  const need = Object.freeze({ people: recordedPeopleCheckNeededV1(compiled) });
  for (const photoId of photoIds) {
    signal?.throwIfAborted();
    let result: PhotoResult;
    try {
      const pixels = await read(photoId, need);
      signal?.throwIfAborted();
      result = await runPhoto(compiled, automation, photoId, pixels, signal, options);
    } catch (error) {
      result = unreadableRow(photoId, error, signal);
    }
    signal?.throwIfAborted();
    await visit(result.row, result.raster);
  }
}

/** Re-renders an approved row for review; null unless source and output digests still match. */
export async function reproduceRecordedProjectOutputV1(automation: RecordedAutomationV1, row: RecordedProjectRunRowV1,
  read: RecordedProjectPhotoReaderV1, options: RecordedProjectRunOptionsV1 = {}): Promise<RecordedProjectRasterV1 | null> {
  if (!row.output) return null;
  let result: PhotoResult;
  try {
    const compiled = compileRecordedForReplayV1(automation);
    const need = { people: recordedPeopleCheckNeededV1(compiled) };
    result = await runPhoto(compiled, automation, row.photoId, await read(row.photoId, need), undefined, options);
  } catch {
    return null;
  }
  return result.raster && result.row.output?.sourceDigest === row.output.sourceDigest
    && result.row.output.outputDigest === row.output.outputDigest ? result.raster : null;
}
