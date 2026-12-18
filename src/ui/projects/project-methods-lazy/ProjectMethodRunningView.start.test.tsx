import { expect, it } from 'vitest';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { runPaceLine } from './ProjectMethodRunningView';

it('says the run is starting while no photo has finished', () => {
  expect(runPaceLine(null, 0, 40, false)).toBe(COPY.starting);
});

it('says almost done only when too few photos remain for a pace to settle, and nothing before there is a number', () => {
  expect(runPaceLine(null, 1, 3, false)).toBe(COPY.almostDone);
  expect(runPaceLine(null, 38, 40, false)).toBe(COPY.almostDone);
  expect(runPaceLine(null, 2, 40, false)).toBe('');
});

it('keeps the settled pace text on a long run near its end', () => {
  const pace = { at: 0, completed: 38, settled: 5, msPerPhoto: 1000, primed: true };
  expect(runPaceLine(pace, 38, 40, false)).toBe(COPY.pace(60, 2));
});

it('adds the still-on line after a quiet spell, alone when there is no pace yet', () => {
  const pace = { at: 0, completed: 38, settled: 5, msPerPhoto: 1000, primed: true };
  expect(runPaceLine(pace, 38, 40, true)).toBe(`${COPY.pace(60, 2)} ${COPY.stillOnNext}`);
  expect(runPaceLine(null, 2, 40, true)).toBe(COPY.stillOnNext);
});
