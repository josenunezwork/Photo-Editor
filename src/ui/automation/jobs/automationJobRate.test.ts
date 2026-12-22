import { describe, expect, it } from 'vitest';

import { formatAutomationJobRate } from './automationJobsViewModel';

describe('formatAutomationJobRate', () => {

  it('picks the noun from the displayed number', () => {
    expect(formatAutomationJobRate(0.96)).toBe('1 photo a minute');
    expect(formatAutomationJobRate(1.04)).toBe('1 photo a minute');
    expect(formatAutomationJobRate(1)).toBe('1 photo a minute');
    expect(formatAutomationJobRate(2.5)).toBe('2.5 photos a minute');
  });
});
