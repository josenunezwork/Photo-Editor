import { afterEach, expect, it } from 'vitest';
import { programDiagnostics, recordFrameTiming, startProgramTiming } from './programDiagnostics';

afterEach(() => {
  programDiagnostics.enabled = false;
  programDiagnostics.frames = [];
  programDiagnostics.programs = [];
});

it('records program and frame timings only when explicitly enabled', () => {
  expect(startProgramTiming('cold')).toBeUndefined();
  recordFrameTiming(performance.now(), null);
  expect(programDiagnostics.frames).toEqual([]);
  programDiagnostics.enabled = true;
  expect(startProgramTiming('cold')?.key).toBe('cold');
  recordFrameTiming(performance.now(), -2);
  expect(programDiagnostics.frames[0]?.revision).toBe(-2);
});

it('bounds both timing histories', () => {
  programDiagnostics.enabled = true;
  for (let i = 0; i < 260; i += 1) {
    startProgramTiming(String(i));
    recordFrameTiming(performance.now(), i);
  }
  expect(programDiagnostics.programs).toHaveLength(256);
  expect(programDiagnostics.frames).toHaveLength(256);
  expect(programDiagnostics.programs[0]?.key).toBe('4');
  expect(programDiagnostics.frames[0]?.revision).toBe(4);
});
