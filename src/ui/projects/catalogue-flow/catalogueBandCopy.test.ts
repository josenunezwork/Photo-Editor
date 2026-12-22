import { describe, expect, it } from 'vitest';
import { CATALOGUE_BAND_COPY as COPY, RESULT_GRID_COPY } from './catalogueBandCopy';

describe('catalogue band copy: one photo needs you, several need you', () => {
  it('says "needs" for one in the results line, the live split and the grid heading', () => {
    expect(COPY.results(5, 1)).toBe('5 drafts ready · 1 needs you');
    expect(COPY.results(5, 2)).toBe('5 drafts ready · 2 need you');
    expect(COPY.results(5, 0)).toBe('5 drafts ready');
    expect(COPY.runSplit(5, 1)).toBe('5 ready · 1 needs you');
    expect(COPY.runSplit(5, 2)).toBe('5 ready · 2 need you');
    expect(COPY.runSplit(0, 1)).toBe('1 needs you');
    expect(RESULT_GRID_COPY.needYou(1)).toBe('1 needs you');
    expect(RESULT_GRID_COPY.needYou(2)).toBe('2 need you');
  });
});

describe('catalogue band copy: drafts still being measured', () => {
  it('counts the drafts and the ones measured, and adds who needs you only when someone does', () => {
    expect(COPY.measuring(156, 91, 0)).toBe('156 drafts · 91 measured at full size');
    expect(COPY.measuring(156, 91, 8)).toBe('156 drafts · 91 measured at full size · 8 need you');
    expect(COPY.measuring(1, 0, 1)).toBe('1 draft · 0 measured at full size · 1 needs you');
  });
});

describe('catalogue band copy: results the person set aside', () => {
  it('names them before who needs you, and reads as before with none', () => {
    expect(COPY.results(155, 8, 1)).toBe('155 drafts ready · 1 set aside · 8 need you');
    expect(COPY.results(155, 0, 2)).toBe('155 drafts ready · 2 set aside');
    expect(COPY.results(155, 8, 0)).toBe('155 drafts ready · 8 need you');
    expect(COPY.measuring(156, 91, 8, 1)).toBe('156 drafts · 91 measured at full size · 1 set aside · 8 need you');
    expect(COPY.measuring(156, 91, 8, 0)).toBe('156 drafts · 91 measured at full size · 8 need you');
  });

  it('has the words for a look first and for the two new Details sections', () => {
    expect(COPY.lookThroughRest).toBe('Look Through the Rest');
    expect(COPY.spotChecksSection).toBe('Your spot checks');
    expect(COPY.awaySection).toBe('While you were away');
  });

  it('no longer has the small-changes divider nothing draws', () => {
    expect(Object.keys(RESULT_GRID_COPY)).not.toContain('smallChanges');
  });
});

describe('catalogue band copy: a Keep that left drafts made before the look changed', () => {
  it('says what was kept, how many were left and the way back', () => {
    expect(COPY.keptWithEarlierLook(6, 4)).toBe('Kept 6. 4 were made with an earlier version of the look. Use the look on them again.');
    expect(COPY.keptWithEarlierLook(9, 1)).toBe('Kept 9. 1 was made with an earlier version of the look. Use the look on it again.');
    expect(COPY.keptWithEarlierLook(0, 4)).toBe('Nothing was kept. 4 were made with an earlier version of the look. Use the look on them again.');
  });
});

describe('catalogue band copy: photos with no look', () => {
  it('has a form for one photo and for several', () => {
    expect(COPY.leftAlone(36)).toBe('36 left as they were');
    expect(COPY.leftAlone(1)).toBe('1 left as they were');
  });
});

describe('catalogue band copy: the need-you strip is named in the page’s own words', () => {
  it('names the strip and its opener without the word the app keeps for a spot check', () => {
    expect(COPY.checksSurface).toBe('Photos that need you');
    expect(COPY.openChecks('3 need you')).toBe('3 need you: see them here');
  });

  it('names the two Details sections about a run', () => {
    expect(COPY.runSection).toBe('This run');
    expect(COPY.notLookedAfterSection).toBe('Not looked after by the app');
  });
});

describe('catalogue band copy: kept so far and all settled', () => {
  it('formats kept so far and drops any zero clause from the all-settled breakdown', () => {
    expect(COPY.keptSoFar(3)).toBe('3 kept so far');
    expect(COPY.allSettled(9)).toBe('All 9 settled');
    expect(COPY.allSettledBreakdown(6, 3)).toBe('6 kept, 3 left as they were');
    expect(COPY.allSettledBreakdown(9, 0)).toBe('9 kept');
    expect(COPY.allSettledBreakdown(0, 9)).toBe('9 left as they were');
  });
});

it('names the bulk Keep "Keep N", the same label Ask uses', () => {
  expect(COPY.keepAllReady(12)).toBe('Keep 12');
  expect(COPY.keepReady(12)).toBe('Keep 12');
});
