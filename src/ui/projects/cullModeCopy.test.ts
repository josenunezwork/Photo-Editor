import { describe, expect, it } from 'vitest';
import { cullCounterLabel } from './cullModeCopy';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';

describe('Cull scope words', () => {
  it('reads "3 of 12" for the whole project and adds the project size when a filter shrank the set', () => {
    expect(cullCounterLabel(3, 12, 12)).toBe('3 of 12');
    expect(cullCounterLabel(3, 12, 240)).toBe('3 of 12 · 240 in project');
    expect(cullCounterLabel(1, 0, 0)).toBe('');
  });
  it('counts the marks made so far, leaving out zero parts and the unflagged photos', () => {
    expect(cullCounterLabel(3, 200, 200, { picks: 12, rejects: 4, unflagged: 184 })).toBe('3 of 200 · 12 picks · 4 rejects');
    expect(cullCounterLabel(3, 37, 200, { picks: 12, rejects: 4, unflagged: 21 })).toBe('3 of 37 · 200 in project · 12 picks · 4 rejects');
    expect(cullCounterLabel(3, 200, 200, { picks: 0, rejects: 1, unflagged: 199 })).toBe('3 of 200 · 1 reject');
    expect(cullCounterLabel(1, 200, 200, { picks: 0, rejects: 0, unflagged: 200 })).toBe('1 of 200');
  });
  it('names the toolbar button by the photos it will cull while a filter is on', () => {
    expect(PROJECT_DETAIL_COPY.cullShown(12)).toBe('Cull 12 Shown');
  });
});
