import { describe, expect, it } from 'vitest';
import { createLookTimer } from './lookTimer';

function clock() {
  let t = 1_000;
  return { now: () => t, pass: (ms: number) => { t += ms; } };
}

describe('createLookTimer', () => {
  it('counts the time a result was shown', () => {
    const c = clock();
    const timer = createLookTimer(c.now);
    timer.show(3);
    c.pass(1_900);
    expect(timer.leave()).toEqual({ ordinal: 3, shownMs: 1_900 });
  });

  it('does not count the time it was paused', () => {
    const c = clock();
    const timer = createLookTimer(c.now);
    timer.show(3);
    c.pass(1_000);
    timer.pause();
    c.pass(10_000);
    timer.resume();
    c.pass(1_500);
    expect(timer.leave()).toEqual({ ordinal: 3, shownMs: 2_500 });
  });

  it('gives null when nothing was shown, and resume alone starts nothing', () => {
    const c = clock();
    const timer = createLookTimer(c.now);
    timer.resume();
    c.pass(5_000);
    expect(timer.leave()).toBeNull();
  });

  it('drops the first result when another is shown without leaving', () => {
    const c = clock();
    const timer = createLookTimer(c.now);
    timer.show(1);
    c.pass(3_000);
    timer.show(2);
    c.pass(500);
    expect(timer.leave()).toEqual({ ordinal: 2, shownMs: 500 });
    expect(timer.leave()).toBeNull();
  });

  it('keeps the time when the same result is shown again', () => {
    const c = clock();
    const timer = createLookTimer(c.now);
    timer.show(1);
    c.pass(1_200);
    timer.show(1);
    c.pass(1_000);
    expect(timer.leave()).toEqual({ ordinal: 1, shownMs: 2_200 });
  });
});
