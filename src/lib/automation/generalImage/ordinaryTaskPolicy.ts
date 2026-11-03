export type GeneralImageOrdinaryInspectionLimit = 4 | 8 | 16;
export const GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT = 16 as const;

/** New admission captures its allowance; missing legacy snapshots retain their original four. */
export function generalImageTaskInspectionLimit(snapshot: Readonly<{ inspectionLimit?: GeneralImageOrdinaryInspectionLimit }>): GeneralImageOrdinaryInspectionLimit {
  return snapshot.inspectionLimit === 16 ? 16 : snapshot.inspectionLimit === 8 ? 8 : 4;
}
