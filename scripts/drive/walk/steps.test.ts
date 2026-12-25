import { expect, it } from 'vitest';

import { walkSteps, type WalkStep } from './steps';

function first(seed: number, count: number): WalkStep[] {
  const steps: WalkStep[] = [];
  for (const step of walkSteps(seed)) {
    steps.push(step);
    if (steps.length === count) break;
  }
  return steps;
}

it('gives the same steps for the same seed and others for another, so that a walk can be repeated', () => {
  const once = first(7, 300);
  expect(first(7, 300)).toEqual(once);
  expect(first(8, 300)).not.toEqual(once);
  expect(once.filter((step) => step.do === 'checkSaved').length).toBeGreaterThan(2);
});
