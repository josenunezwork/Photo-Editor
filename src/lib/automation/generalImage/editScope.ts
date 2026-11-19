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
  /** True ONLY when the worker's own grant table holds a live, non-expired grant for this taskId and turnId <= intentEpoch. */
  readonly hasWorkerWholePhotoGrant: boolean;
  readonly editScope?: GeneralImageEditScope | undefined;
}

/**
 * Last-door scope check for every image-model dispatch:
 * - Any `whole-photo` claim inside the request body is ALWAYS refused (a request cannot self-authorize).
 * - With a region/mask: admitted when no contradictory `whole-photo` claim was sent.
 * - Without a region/mask: admitted ONLY when the worker's own grant table holds a valid grant for THIS exact task.
 */
export function isAdmittedImageEditScope(input: AdmittedImageEditScopeInput): boolean {
  if (input.editScope?.kind === 'whole-photo') {
    return false;
  }
  if (input.hasEffectiveMask) {
    return input.editScope === undefined || input.editScope.kind === 'region';
  }
  return (
    input.hasWorkerWholePhotoGrant === true
    && TASK_ID_RE.test(input.taskId)
    && Number.isSafeInteger(input.intentEpoch)
    && input.intentEpoch >= 0
    && input.editScope === undefined
  );
}
