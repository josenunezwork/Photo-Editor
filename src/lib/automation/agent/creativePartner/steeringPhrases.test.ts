import { describe, expect, it } from 'vitest';
import { bisectSteeringIntervalV1, readComparativeSteeringV1, stepSteeringValueV1 } from './steeringPhrases';

describe('comparative steering', () => {
  it('recognizes bare comparisons and a reversal without treating wider requests as feedback', () => {
    expect(readComparativeSteeringV1('A little warmer, please.')).toEqual({ axis: 'warmth', direction: 1, small: true });
    expect(readComparativeSteeringV1('cooler')).toEqual({ axis: 'warmth', direction: -1, small: false });
    expect(readComparativeSteeringV1('softer shadow')).toEqual({ axis: 'shadow-softness', direction: 1, small: false });
    expect(readComparativeSteeringV1('darker')).toEqual({ axis: 'lightness', direction: -1, small: false });
    expect(readComparativeSteeringV1('less intense')).toEqual({ axis: 'intensity' });
    expect(readComparativeSteeringV1('too far, back off slightly')).toEqual({ axis: 'reverse', small: true });
    expect(readComparativeSteeringV1('too far, back off')).toEqual({ axis: 'reverse', small: false });
    expect(readComparativeSteeringV1('much darker')).toEqual({ axis: 'lightness', direction: -1, small: false, large: true });
    expect(readComparativeSteeringV1('darker background')).toBeNull();
    expect(readComparativeSteeringV1('warmer by 20')).toBeNull();
  });

  it('moves one step when nothing bounds that side, and first turns back only part of the way to the photo', () => {
    const steps = { normal: 350, small: 120 }, normal = { small: false }, small = { small: true };
    expect(stepSteeringValueV1(350, 1, steps, normal, 0, false)).toBe(700);
    expect(stepSteeringValueV1(350, 1, steps, small, 0, false)).toBe(470);
    expect(stepSteeringValueV1(350, 1, steps, { small: false, large: true }, 0, false)).toBe(1050);
    expect(stepSteeringValueV1(350, -1, steps, normal, 0, false)).toBe(175);
    expect(stepSteeringValueV1(175, -1, steps, normal, 0, true)).toBe(-175);
    expect(stepSteeringValueV1(1400, -1, steps, normal, 0, false)).toBe(1050);
    expect(stepSteeringValueV1(100, -1, steps, small, 0, false)).toBe(0);
    expect(stepSteeringValueV1(0, -1, steps, small, 0, true)).toBe(-120);
  });

  it('removes half the live interval on each turn and never revisits a rejected value', () => {
    let largestError = 0;
    let reversals = 0;
    let triggers = 0;
    for (const cur of [0, 1, 75, 129, 512, 997, 1000]) {
      for (let target = 0; target <= 1000; target++) {
        let interval = { lo: 0, cur, hi: 1000 };
        let priorDirection = 0;
        for (let turn = 0; turn < 3 && target !== interval.cur; turn++) {
          const direction = target > interval.cur ? 1 : -1;
          const narrowed = bisectSteeringIntervalV1(interval, direction, true);
          if (priorDirection !== 0 && priorDirection !== direction) reversals++;
          priorDirection = direction;
          if (narrowed.lo < interval.lo || narrowed.hi > interval.hi
            || target < narrowed.lo || target > narrowed.hi || (narrowed.cur - interval.cur) * direction <= 0) {
            throw new Error('Feedback reintroduced a ruled-out value or lost the target');
          }
          interval = narrowed;
          triggers++;
        }
        largestError = Math.max(largestError, Math.abs(interval.cur - target));
      }
    }
    expect(largestError).toBeLessThanOrEqual(125);
    expect(reversals).toBeGreaterThan(0);
    const endpoint = { lo: 0, cur: 1000, hi: 1000 };
    expect(bisectSteeringIntervalV1(endpoint, 1, true)).toBe(endpoint);
    console.info(`steering intervals: reached=7007 triggered=${triggers} adversarialRejected=1 reversals=${reversals} maxError=${largestError / 10}%`);
  });
});
