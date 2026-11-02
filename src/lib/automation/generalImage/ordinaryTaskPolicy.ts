export type GeneralImageOrdinaryInspectionLimit = 4 | 8;
export const GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT = 8 as const;

/** New admission captures its allowance; missing legacy snapshots retain their original four. */
export function generalImageTaskInspectionLimit(snapshot: Readonly<{ inspectionLimit?: GeneralImageOrdinaryInspectionLimit }>): GeneralImageOrdinaryInspectionLimit {
  return snapshot.inspectionLimit === GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT ? GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT : 4;
}
