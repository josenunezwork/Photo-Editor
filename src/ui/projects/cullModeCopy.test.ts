import { describe, expect, it } from 'vitest';
import { cullCounterLabel } from './cullModeCopy';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';

describe('Cull scope words', () => {
  it('reads "3 of 12" for the whole project and adds the project size when a filter shrank the set', () => {
    expect(cullCounterLabel(3, 12, 12)).toBe('3 of 12');
    expect(cullCounterLabel(3, 12, 240)).toBe('3 of 12 · 240 in project');
    expect(cullCounterLabel(1, 0, 0)).toBe('');
  });
  it('names the toolbar button by the photos it will cull while a filter is on', () => {
    expect(PROJECT_DETAIL_COPY.cullShown(12)).toBe('Cull 12 Shown');
  });
});
