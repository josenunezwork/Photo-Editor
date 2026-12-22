import { describe, expect, it } from 'vitest';

import { formatAutomationJobRate } from './automationJobsDialogModel';

describe('formatAutomationJobRate', () => {
  it('says how long one photo takes when the rate is well below one per minute', () => {
    const text = formatAutomationJobRate(0.04);
    expect(text).toContain('every');
    expect(text).toBe('1 photo every 25 min');
    expect(text).not.toContain('0 photos');
  });

  it('picks the noun from the displayed number', () => {
    expect(formatAutomationJobRate(0.96)).toBe('1 photo a minute');
    expect(formatAutomationJobRate(1.04)).toBe('1 photo a minute');
    expect(formatAutomationJobRate(1)).toBe('1 photo a minute');
    expect(formatAutomationJobRate(2.5)).toBe('2.5 photos a minute');
  });
});
