import { describe, expect, it } from 'vitest';

import {
  captureExactDataWitness,
  createExactDataWitnessBudget,
  exactDataWitnessMatches,
} from './creativeStudioCanvasExactWitness';

describe('Creative Studio exact data witness', () => {
  it('rejects collapsing two distinct flexible nodes onto one structurally equal alias', () => {
    const left: string[] = [];
    const right: string[] = [];
    const original = { left, right };
    const witness = captureExactDataWitness(original, new Set([left, right]));
    expect(witness).not.toBeNull();
    expect(exactDataWitnessMatches({ left: [], right: [] }, witness!)).toBe(true);
    const shared: string[] = [];
    expect(exactDataWitnessMatches({ left: shared, right: shared }, witness!)).toBe(false);
  });

  it('shares one node and byte ceiling across successive session captures', () => {
    const nodeBudget = createExactDataWitnessBudget(3, 8);
    expect(captureExactDataWitness({ bytes: new Uint8Array(4) }, new Set(), nodeBudget)).not.toBeNull();
    expect(captureExactDataWitness({ bytes: new Uint8Array(4) }, new Set(), nodeBudget)).toBeNull();

    const byteBudget = createExactDataWitnessBudget(8, 5);
    expect(captureExactDataWitness(new Uint8Array(4), new Set(), byteBudget)).not.toBeNull();
    expect(captureExactDataWitness(new Uint8Array(2), new Set(), byteBudget)).toBeNull();
  });
});
