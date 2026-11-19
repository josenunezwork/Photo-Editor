/**
 * Structural edit-scope contract for image-model requests.
 *
 * Every image-model edit requires either an effective mask/region OR a worker-held whole-photo grant
 * recorded by the dedicated authenticated `/v1/edit-scope/whole-photo` route (invoked ONLY by the
 * whole-photo click control on that exact task). Image-edit and variant requests carry NO whole-photo
 * scope claim in their body — the worker looks the task up in its own grant table.
 */
import { readExactDataRecord } from '@/lib/automation/core/exactData';

const TASK_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

/**
 * Who created an editable area:
 * - `'person'`: an area the person drew or pointed in THIS turn (brush, lasso, point, or their own
 *   active editor selection / imported mask file).
 * - `'engine'`: an area segmented, derived, registered on top of, or carried over from an engine area.
 *
 * Every default is `'engine'`; a missing origin is always treated as `'engine'`.
 */
export type GeneralImageAreaOrigin = 'person' | 'engine';

export function parseGeneralImageAreaOrigin(value: unknown): GeneralImageAreaOrigin | null {
  return value === 'person' || value === 'engine' ? value : null;
}

export function resolveGeneralImageAreaOrigin(origin: GeneralImageAreaOrigin | null | undefined): GeneralImageAreaOrigin {
  return origin === 'person' ? 'person' : 'engine';
}

/**
 * Coverage threshold above which an engine-derived effective editable region (after derive,
 * union, grow, invert, and person subtraction) is classified as whole-photo scope and requires
 * the person's explicit whole-photo click grant for that task and turn.
 * A mask explicitly drawn by the person is always allowed as their own area regardless of coverage.
 */
export const GENERAL_IMAGE_WHOLE_PHOTO_REGION_COVERAGE_THRESHOLD = 0.9;

/** Measures the editable pixel fraction (0..1) of an alpha8 or RGBA8 mask buffer. */
export function measureMaskEditableFraction(mask: Uint8Array, pixelCount: number): number {
  if (!Number.isSafeInteger(pixelCount) || pixelCount < 1) return 0;
  let editable = 0;
  if (mask.length === pixelCount) {
    for (let i = 0; i < pixelCount; i += 1) {
      if (mask[i]! > 0) editable += 1;
    }
    return editable / pixelCount;
  }
  if (mask.length === pixelCount * 4) {
    for (let i = 3; i < mask.length; i += 4) {
      if (mask[i]! > 0) editable += 1;
    }
    return editable / pixelCount;
  }
  return 0;
}

/** True when an engine-derived effective region covers at least 90% of the photo (whole-photo scope). */
export function isWholePhotoEngineRegionCoverage(editableFraction: number): boolean {
  return Number.isFinite(editableFraction) && editableFraction >= GENERAL_IMAGE_WHOLE_PHOTO_REGION_COVERAGE_THRESHOLD;
}

export interface GeneralImageWholePhotoFlag {
  readonly taskId: string;
  readonly turnId: number;
  readonly grantedBy: 'user-click';
}

export function isGeneralImageWholePhotoFlag(value: unknown): value is GeneralImageWholePhotoFlag {
  const v = readExactDataRecord(value, { required: ['taskId', 'turnId', 'grantedBy'] });
  return Boolean(
    v
    && typeof v.taskId === 'string'
    && TASK_ID_RE.test(v.taskId)
    && typeof v.turnId === 'number'
    && Number.isSafeInteger(v.turnId)
    && v.turnId >= 0
    && v.grantedBy === 'user-click',
  );
}

export interface GeneralImageWholePhotoGrantRequest {
  readonly version: 'general-image-v13';
  readonly taskId: string;
  readonly turnId: number;
}

export interface GeneralImageWholePhotoGrantResult {
  readonly version: 'general-image-v13';
  readonly taskId: string;
  readonly turnId: number;
  readonly grantedBy: 'user-click';
  readonly expiresAt: number;
}

export type GeneralImageEditScope =
  | Readonly<{ kind: 'region' }>
  | Readonly<{ kind: 'whole-photo'; taskId: string; turnId: number; grantedBy: 'user-click' }>;

export function parseGeneralImageWholePhotoGrantRequest(value: unknown): GeneralImageWholePhotoGrantRequest | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'turnId'] });
  if (
    v?.version === 'general-image-v13'
    && typeof v.taskId === 'string'
    && TASK_ID_RE.test(v.taskId)
    && typeof v.turnId === 'number'
    && Number.isSafeInteger(v.turnId)
    && v.turnId >= 0
  ) {
    return Object.freeze({
      version: 'general-image-v13' as const,
      taskId: v.taskId,
      turnId: v.turnId,
    });
  }
  return null;
}

export function parseGeneralImageWholePhotoGrantResult(value: unknown): GeneralImageWholePhotoGrantResult | null {
  const v = readExactDataRecord(value, { required: ['version', 'taskId', 'turnId', 'grantedBy', 'expiresAt'] });
  if (
    v?.version === 'general-image-v13'
    && typeof v.taskId === 'string'
    && TASK_ID_RE.test(v.taskId)
    && typeof v.turnId === 'number'
    && Number.isSafeInteger(v.turnId)
    && v.turnId >= 0
    && v.grantedBy === 'user-click'
    && typeof v.expiresAt === 'number'
    && Number.isSafeInteger(v.expiresAt)
    && v.expiresAt > 0
  ) {
    return Object.freeze({
      version: 'general-image-v13' as const,
      taskId: v.taskId,
      turnId: v.turnId,
      grantedBy: 'user-click' as const,
      expiresAt: v.expiresAt,
    });
  }
  return null;
}

export function parseGeneralImageEditScope(value: unknown): GeneralImageEditScope | null {
  const region = readExactDataRecord(value, { required: ['kind'] });
  if (region?.kind === 'region') {
    return Object.freeze({ kind: 'region' as const });
  }
  const whole = readExactDataRecord(value, { required: ['kind', 'taskId', 'turnId', 'grantedBy'] });
  if (
    whole?.kind === 'whole-photo'
    && typeof whole.taskId === 'string'
    && TASK_ID_RE.test(whole.taskId)
    && typeof whole.turnId === 'number'
    && Number.isSafeInteger(whole.turnId)
    && whole.turnId >= 0
    && whole.grantedBy === 'user-click'
  ) {
    return Object.freeze({
      kind: 'whole-photo' as const,
      taskId: whole.taskId,
      turnId: whole.turnId,
      grantedBy: 'user-click' as const,
    });
  }
  return null;
}

export interface AdmittedImageEditScopeInput {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly hasEffectiveMask: boolean;
  /**
   * True when the final effective mask is an engine-derived region (not drawn by the person)
   * covering at least `GENERAL_IMAGE_WHOLE_PHOTO_REGION_COVERAGE_THRESHOLD` (90%) of the photo.
   * Treated identically to whole-photo scope: requires a worker-held whole-photo grant.
   */
  readonly effectiveMaskIsWholePhotoEngineRegion?: boolean;
  /** True ONLY when the worker's own grant table holds a live, non-expired grant for this taskId and turnId === intentEpoch. */
  readonly hasWorkerWholePhotoGrant: boolean;
  readonly editScope?: GeneralImageEditScope | undefined;
}

/**
 * Last-door scope check for every image-model dispatch:
 * - Any `whole-photo` claim inside the request body is ALWAYS refused (a request cannot self-authorize).
 * - With a bounded area (or user-drawn mask): admitted when no contradictory `whole-photo` claim was sent.
 * - Without a mask, OR with an engine-derived effective region covering >= 90% of the photo:
 *   admitted ONLY when the worker's own grant table holds a valid grant for THIS exact task and turn.
 */
export function isAdmittedImageEditScope(input: AdmittedImageEditScopeInput): boolean {
  if (input.editScope?.kind === 'whole-photo') {
    return false;
  }
  const actsAsWholePhoto = !input.hasEffectiveMask || input.effectiveMaskIsWholePhotoEngineRegion === true;
  if (!actsAsWholePhoto) {
    return input.editScope === undefined || input.editScope.kind === 'region';
  }
  return (
    input.hasWorkerWholePhotoGrant === true
    && TASK_ID_RE.test(input.taskId)
    && Number.isSafeInteger(input.intentEpoch)
    && input.intentEpoch >= 0
    && (input.editScope === undefined || (input.hasEffectiveMask && input.editScope.kind === 'region'))
  );
}
