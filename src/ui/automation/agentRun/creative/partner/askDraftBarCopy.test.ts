import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { signedPercentText } from '@/lib/shell/copyFormat';
import { askDraftBarTightPercents, askDraftState } from './askDraftBarCopy';

const whole = { kind: 'whole-photo' } as const;
function graph(operations: readonly Record<string, unknown>[], regions: readonly unknown[] = []): CreativeAssignmentGraphV1 {
  return { operations, regions } as unknown as CreativeAssignmentGraphV1;
}
// "Make it warmer" on the device: the warmth, with a smaller darkening of its own for highlight headroom.
const warmer = (temperaturePermille: number) => graph([
  { kind: 'brightness-contrast', instanceId: 'a', scope: whole, brightnessPermille: -129, contrastPermille: -12 },
  { kind: 'temperature', instanceId: 'b', scope: whole, temperaturePermille, tintPermille: 0 },
]);

describe('the draft bar names the draft by what is on the photo', () => {
  it('names one slider with its value, past the light helper Ask adds to a colour change', () => {
    expect(askDraftState(warmer(260), 'Warmer, +26 %')).toEqual({ label: 'Warmer', percent: 26 });
    // "A bit more": the reply says it as a correction; the bar says the state.
    expect(askDraftState(warmer(330), 'A little warmer')).toEqual({ label: 'Warmer', percent: 33 });
    expect(askDraftState(warmer(-180), '')).toEqual({ label: 'Cooler', percent: -18 });
  });

  it('keeps the reply’s name for anything that is not one named slider', () => {
    expect(askDraftState(warmer(260), 'Warmer and darker')).toBeNull();
    expect(askDraftState(graph([{ kind: 'temperature', instanceId: 'b', scope: { kind: 'region', regionId: 'r' }, temperaturePermille: 200, tintPermille: 0 }]))).toBeNull();
    expect(askDraftState(graph([{ kind: 'gaussian-blur', instanceId: 'c', scope: whole, stdDevMilliPixels: 4000 }]))).toBeNull();
    expect(askDraftState(graph([{ kind: 'brightness-contrast', instanceId: 'a', scope: whole, brightnessPermille: 200, contrastPermille: 150 }]))).toBeNull();
    expect(askDraftState(graph([{ kind: 'brightness-contrast', instanceId: 'a', scope: whole, brightnessPermille: 300, contrastPermille: 40 }])))
      .toEqual({ label: 'Brighter', percent: 30 });
    expect(askDraftState(null)).toBeNull();
  });

  it('writes per-cents without a space', () => {
    expect(signedPercentText(33)).toBe('+33%');
    expect(signedPercentText(-12)).toBe('−12%');
    expect(askDraftBarTightPercents('Warmer, +26 %; more contrast +20 %')).toBe('Warmer, +26%; more contrast +20%');
  });
});
