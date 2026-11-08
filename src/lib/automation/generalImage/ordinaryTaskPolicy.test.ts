import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LIMITS, type GeneralImageTaskView } from './types';
import { GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT, generalImageTaskInspectionLimit } from './ordinaryTaskPolicy';

describe('captured ordinary task inspection policy', () => {
  it('keeps new host admission independent from the legacy wire and finite-review limit', () => {
    expect(GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT).toBe(16);
    expect(GENERAL_IMAGE_LIMITS.maxInspections).toBe(4);
  });
  it('uses captured allowances without resetting counters or reinterpreting older active tasks', () => {
    for (const inspectionLimit of [4, 8, 16] as const) {
      const snapshot: Pick<GeneralImageTaskView, 'inspectionLimit' | 'inspections'> = Object.freeze({ inspections: 5, inspectionLimit });
      expect(generalImageTaskInspectionLimit(snapshot)).toBe(inspectionLimit);
      expect(snapshot.inspections).toBe(5);
    }
    const legacy: Pick<GeneralImageTaskView, 'inspectionLimit' | 'inspections'> = Object.freeze({ inspections: 5 });
    expect(generalImageTaskInspectionLimit(legacy)).toBe(4);
    expect(generalImageTaskInspectionLimit({ inspectionLimit: undefined })).toBe(4);
    expect(legacy.inspections).toBe(5);
    expect(legacy).not.toHaveProperty('inspectionLimit');
  });
});
