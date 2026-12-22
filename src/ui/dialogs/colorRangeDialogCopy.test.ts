import { describe, expect, it } from 'vitest';

import { COLOR_RANGE_COMPUTE_ERROR, COLOR_RANGE_COPY, COLOR_RANGE_DOCUMENT_CHANGED_ERROR, COLOR_RANGE_NO_MATCH_ERROR } from './colorRangeDialogCopy';

describe('Color Range error copy', () => {
  it('names the slider by the label the dialog shows when nothing matches', () => {
    expect(COLOR_RANGE_NO_MATCH_ERROR).toBe('No pixels match. Raise Threshold or pick another color.');
    expect(COLOR_RANGE_NO_MATCH_ERROR).toContain(COLOR_RANGE_COPY.threshold);
  });

  it('points at the button the dialog really has, never at an OK it lacks', () => {
    expect(COLOR_RANGE_COPY.action).toBe('Select Colors');
    expect(COLOR_RANGE_COMPUTE_ERROR).toBe('Color Range could not finish. Choose Select Colors to try again.');
    expect(COLOR_RANGE_DOCUMENT_CHANGED_ERROR).toBe('The photo changed. Choose Select Colors again.');
    expect(`${COLOR_RANGE_COMPUTE_ERROR} ${COLOR_RANGE_DOCUMENT_CHANGED_ERROR}`).not.toMatch(/\bOK\b/u);
  });
});
