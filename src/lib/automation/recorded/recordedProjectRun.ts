/**
 * Runs a recipe-batch recorded automation on a whole project, client-side (plan rec-automate, rec-batchrun2).
 * No new job kind and no change to `project-batch-v1`: shaped like `runProjectRoleBatch`, one photo at a time, so at
 * most one source and one output raster are live. Per photo the facts are built exactly as Try on builds them and
 * the output is drawn by Try on's own renderer (`recordedReplayDraftPhotoV1`), so a photo's output equals its Try on
 * after picture. A photo is all or nothing: any hold (a failed precondition, or a step with no headless runner) gives
 * reasons and no raster.
 */

import { recordedPixelDigestV1 } from './recordedAnnotatedImage';
import type { RecordedAutomationV1 } from './recordedAutomationTypes';
import { recordedProjectRunHoldsV1 } from './recordedBatch';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { planRecordedReplayV1, type RecordedReplayHoldV1 } from './recordedReplay';
import { recordedRoleAtlasFromPixelsV1, type RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { buildRecordedStepContextV1 } from './recordedStepContext';
import { recordedReplayDraftPhotoV1 } from './useRecordedReplayDraft';

/** Same cap as `MAX_ROLE_METHOD_PHOTOS`. */
export const RECORDED_PROJECT_RUN_MAX_PHOTOS = 300;

export type RecordedProjectPhotoReaderV1 = (photoId: string) => Promise<RecordedRoleSampleV1>;
export type RecordedProjectRasterV1 = Readonly<{ width: number; height: number; data: Uint8Array }>;

export interface RecordedProjectRunRowV1 {
  readonly photoId: string;
  /** Empty when the photo ran; otherwise why it is held. */
  readonly holds: readonly RecordedReplayHoldV1[];
  readonly output: Readonly<{ sourceDigest: string; outputDigest: string }> | null;
}

interface PhotoResult { readonly row: RecordedProjectRunRowV1; readonly raster: RecordedProjectRasterV1 | null }

async function runPhoto(automation: RecordedAutomationV1, photoId: string, pixels: RecordedRoleSampleV1, signal?: AbortSignal): Promise<PhotoResult> {
  const compiled = compileRecordedForReplayV1(automation);
  // Facts exactly as Try on builds them (useRecordedReplayDraft).
  const atlas = recordedRoleAtlasFromPixelsV1(pixels);
  const document = {
    width: pixels.width, height: pixels.height,
    layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: pixels.width, height: pixels.height } }],
  };
  const sourceDigest = await recordedPixelDigestV1(pixels.width, pixels.height, Uint8Array.from(pixels.data));
  signal?.throwIfAborted();
  const replay = planRecordedReplayV1(compiled, { sourceSha256: sourceDigest, atlas, context: buildRecordedStepContextV1(document, null, atlas) });
  let raster = null as RecordedProjectRasterV1 | null;
  let roleTier: 'rendered' | 'unrendered' | 'not-tried' = 'not-tried';
  if (replay.status === 'ready' && replay.keep === 'layer-program') {
    raster = (await recordedReplayDraftPhotoV1(automation, { photoId, name: photoId, pixels })).after;
    signal?.throwIfAborted();
    roleTier = raster ? 'rendered' : 'unrendered';
  }
  const holds = replay.status === 'nothing' ? [{ stepId: '', reason: 'nothing-to-do' as const }] : recordedProjectRunHoldsV1(compiled, replay, roleTier);
  if (holds.length > 0 || !raster) return { row: { photoId, holds, output: null }, raster: null };
  const outputDigest = await recordedPixelDigestV1(raster.width, raster.height, raster.data);
  return { row: { photoId, holds, output: { sourceDigest, outputDigest } }, raster };
}

/** A photo that could not be read or drawn: held, not fatal to the run (unless the run was aborted). */
function unreadableRow(photoId: string, error: unknown, signal?: AbortSignal): PhotoResult {
  signal?.throwIfAborted();
  if (error instanceof DOMException && error.name === 'AbortError') throw error;
  return { row: { photoId, holds: [{ stepId: '', reason: 'unreadable' }], output: null }, raster: null };
}

/** Delivers at most one raster at a time; a held photo carries reasons and no raster. An aborted run throws and delivers nothing further. */
export async function runRecordedProjectBatchV1(automation: RecordedAutomationV1, photoIds: readonly string[],
  read: RecordedProjectPhotoReaderV1,
  visit: (row: RecordedProjectRunRowV1, raster: RecordedProjectRasterV1 | null) => Promise<void> | void,
  signal?: AbortSignal): Promise<void> {
  if (photoIds.length > RECORDED_PROJECT_RUN_MAX_PHOTOS || new Set(photoIds).size !== photoIds.length) {
    throw new Error('A recorded automation batch requires up to 300 distinct photos.');
  }
  for (const photoId of photoIds) {
    signal?.throwIfAborted();
    let result: PhotoResult;
    try {
      const pixels = await read(photoId);
      signal?.throwIfAborted();
      result = await runPhoto(automation, photoId, pixels, signal);
    } catch (error) {
      result = unreadableRow(photoId, error, signal);
    }
    signal?.throwIfAborted();
    await visit(result.row, result.raster);
  }
}

/** Re-renders an approved row for review; null unless source and output digests still match. */
export async function reproduceRecordedProjectOutputV1(automation: RecordedAutomationV1, row: RecordedProjectRunRowV1,
  read: RecordedProjectPhotoReaderV1): Promise<RecordedProjectRasterV1 | null> {
  if (!row.output) return null;
  let result: PhotoResult;
  try {
    result = await runPhoto(automation, row.photoId, await read(row.photoId));
  } catch {
    return null;
  }
  return result.raster && result.row.output?.sourceDigest === row.output.sourceDigest
    && result.row.output.outputDigest === row.output.outputDigest ? result.raster : null;
}
