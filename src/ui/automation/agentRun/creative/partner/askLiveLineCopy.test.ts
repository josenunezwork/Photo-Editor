import { describe, expect, it } from 'vitest';

import { ASK_LIVE_LINE_COPY, askLiveClock, askLiveLine, askLiveUsualRoundedMs } from './askLiveLineCopy';

const plain = (text: string) => text.replaceAll(' ', ' ');

describe('askLiveLine', () => {
  it('says what it is doing, the elapsed time and the usual time while within it', () => {
    const line = askLiveLine({ phase: 'painting', doing: 'Drafting the new background', elapsedMs: 42_000, usualMs: 120_000 });
    expect(line.stage).toBe('timing');
    expect(plain(line.text)).toBe('Drafting the new background · 0:42 of about 2 min');
    expect(line.keepWorking).toBeNull();
  });

  it('still names the usual time at exactly the usual time', () => {
    const line = askLiveLine({ phase: 'painting', elapsedMs: 120_000, usualMs: 120_000 });
    expect(line.stage).toBe('timing');
    expect(plain(line.text)).toBe('Drafting the change · 2:00 of about 2 min');
  });

  it('says it is still working, and longer than usual, once past the usual time', () => {
    const line = askLiveLine({ phase: 'painting', doing: 'Drafting the new background', elapsedMs: 160_000, usualMs: 120_000 });
    expect(line.stage).toBe('past');
    expect(plain(line.text)).toBe('Still drafting · 2:40, longer than usual');
    expect(line.keepWorking).toBeNull();
  });

  it('adds the keep-working sentence at twice the usual time', () => {
    const line = askLiveLine({ phase: 'checking', elapsedMs: 240_000, usualMs: 120_000 });
    expect(line.stage).toBe('twice');
    expect(plain(line.text)).toBe('Still checking · 4:00, longer than usual');
    expect(line.keepWorking).toBe(ASK_LIVE_LINE_COPY.keepWorking);
  });

  it('shows the elapsed time alone when no usual time is known', () => {
    for (const usualMs of [null, 0, Number.NaN]) {
      const line = askLiveLine({ phase: 'reading', elapsedMs: 42_000, usualMs });
      expect(line.stage).toBe('elapsed');
      expect(line.time).toBe('0:42');
      expect(plain(line.text)).toBe('Reading your photo · 0:42');
    }
  });

  it('never puts a breaking space inside the time, so a number cannot lose its unit', () => {
    const cases = [[42_000, 120_000], [12_000, 38_000], [160_000, 120_000], [600_000, 120_000], [42_000, null]] as const;
    for (const [elapsedMs, usualMs] of cases) {
      const line = askLiveLine({ phase: 'planning', elapsedMs, usualMs });
      expect(line.time).not.toContain(' ');
      expect(line.text).not.toMatch(/\d [a-z]/iu);
      expect(line.text.endsWith(line.time)).toBe(true);
    }
  });

  it('judges late against the usual time as it is said, not the raw figure', () => {
    // A 100 s median is said as "about 2 min": 1:50 is not late yet.
    expect(askLiveLine({ phase: 'painting', elapsedMs: 110_000, usualMs: 100_000 }).stage).toBe('timing');
    expect(askLiveLine({ phase: 'painting', elapsedMs: 121_000, usualMs: 100_000 }).stage).toBe('past');
  });
});

describe('askLiveClock and the usual time', () => {
  it('writes m:ss', () => {
    expect(askLiveClock(0)).toBe('0:00');
    expect(askLiveClock(7_900)).toBe('0:07');
    expect(askLiveClock(725_000)).toBe('12:05');
    expect(askLiveClock(-5)).toBe('0:00');
  });

  it('rounds short times to five seconds and longer ones to whole minutes', () => {
    expect(askLiveUsualRoundedMs(38_000)).toBe(40_000);
    expect(askLiveUsualRoundedMs(2_000)).toBe(5_000);
    expect(askLiveUsualRoundedMs(55_000)).toBe(60_000);
    expect(askLiveUsualRoundedMs(300_000)).toBe(300_000);
    expect(plain(askLiveLine({ phase: 'reading', elapsedMs: 12_000, usualMs: 38_000 }).time)).toBe('0:12 of about 40 s');
  });
});
