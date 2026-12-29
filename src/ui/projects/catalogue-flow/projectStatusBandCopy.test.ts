import { expect, it } from 'vitest';
import { PROJECT_STATUS_BAND_COPY } from './projectStatusBandCopy';

it('counts the drafts of an earlier run that wait beside the last run\'s', () => {
  const own = { line: 'the last run alone', ready: 9, measured: null, needYou: 2, setAside: 0 };
  expect(PROJECT_STATUS_BAND_COPY.resultsInAll(own, 9)).toBe(own.line);
  expect(PROJECT_STATUS_BAND_COPY.resultsInAll(own, 15)).toMatch(/9 of 15 .*2 need you/);
  expect(PROJECT_STATUS_BAND_COPY.resultsInAll({ ...own, measured: 4 }, 15)).toMatch(/9 of 15 .*4 .*2 need you/);
});
