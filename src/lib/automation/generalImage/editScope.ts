/**
 * Structural edit-scope contract for image-model requests.
 *
 * Every image-model edit carries an explicit scope: either `region` (with an effective mask or region)
 * or `whole-photo` (authorized ONLY by the person clicking the whole-photo control on that exact task,
 * recorded with the click's taskId and turnId). No text from the person, the planner, or the model can
 * ever set `whole-photo`.
 */
import { readExactDataRecord } from '@/lib/automation/core/exactData';

const TASK_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

export interface GeneralImageWholePhotoFlag {
  readonly taskId: string;
  readonly turnId: number;
  readonly grantedBy: 'user-click';
}

export type GeneralImageEditScope =
  | Readonly<{ kind: 'region' }>
  | Readonly<{ kind: 'whole-photo'; taskId: string; turnId: number; grantedBy: 'user-click' }>;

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
  readonly editScope: GeneralImageEditScope | undefined;
}

/**
 * Last-door scope check for every image-model dispatch:
 * - With a region/mask: `region` scope (or omitted legacy region scope) is admitted; `whole-photo` is rejected as contradictory.
 * - Without a region/mask: ONLY a valid `whole-photo` user-click flag bound to THIS exact `taskId` and `turnId <= intentEpoch` is admitted.
 */
export function isAdmittedImageEditScope(input: AdmittedImageEditScopeInput): boolean {
  if (input.hasEffectiveMask) {
    return input.editScope === undefined || input.editScope.kind === 'region';
  }
  return (
    input.editScope?.kind === 'whole-photo'
    && input.editScope.taskId === input.taskId
    && input.editScope.grantedBy === 'user-click'
    && Number.isSafeInteger(input.editScope.turnId)
    && input.editScope.turnId >= 0
    && input.editScope.turnId <= input.intentEpoch
  );
}
