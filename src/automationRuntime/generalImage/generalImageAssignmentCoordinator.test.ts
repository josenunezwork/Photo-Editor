import { describe, expect, it } from 'vitest';
import { computeEngineBatchConcurrency } from './generalImageAssignmentCoordinator';

describe('engine batch allowance', () => {
  it('bounds concurrent photos by model, image, and total holds', () => {
    const hold = { modelMicros: 100, imageMicros: 50, totalMicros: 150 };
    expect(computeEngineBatchConcurrency({ modelMicros: 400, imageMicros: 200, totalMicros: 600 }, hold)).toBe(4);
    expect(computeEngineBatchConcurrency({ modelMicros: 400, imageMicros: 100, totalMicros: 600 }, hold)).toBe(2);
    expect(computeEngineBatchConcurrency({ modelMicros: 400, imageMicros: 200, totalMicros: 149 }, hold)).toBe(0);
    expect(computeEngineBatchConcurrency({ modelMicros: 100, imageMicros: 0, totalMicros: 100 }, { modelMicros: 100, imageMicros: 0, totalMicros: 100 })).toBe(1);
  });
});
