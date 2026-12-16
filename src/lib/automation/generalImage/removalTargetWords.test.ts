import { describe, expect, it } from 'vitest';
import { cleanRemovalTarget, REMOVAL_TARGET_MAX_CHARS, shortenRemovalTarget } from './removalTargetWords';

describe('shortenRemovalTarget', () => {
  it.each([
    // The four names that were replaced by "the marked object" on saved paid calls.
    ['white ribbed cup holding two toothbrushes on the left of the counter', 'white ribbed cup holding two toothbrushes'],
    ['white charging cable with USB plug and connector, coiled on the wooden dresser', 'white charging cable with USB plug and connector'],
    ['soap dish holding a bar of soap, right of the small wooden brush', 'soap dish holding a bar of soap'],
    ["red text 'Custom Colors Available' overlaid on the mailbox", "red text 'Custom Colors Available' overlaid on the mailbox"],
    ['white cup with two green toothbrushes on the counter and soap dish holding a bar of soap beside the tap', 'white cup and soap dish'],
    ["red text 'Buy one on sale and save with us today' printed on the lid of the tall box", "red text 'Buy one on sale and save with us today'"],
  ])('%s', (long, short) => { expect(shortenRemovalTarget(long)).toBe(short); });

  it('cuts whole words when nothing else is left to cut, and always keeps a name', () => {
    const short = shortenRemovalTarget('extremely shiny hand painted antique ceramic elephant shaped watering can and saucer set');
    expect(short).toBe('extremely shiny hand painted antique ceramic elephant shaped');
    expect(short.length).toBeLessThanOrEqual(REMOVAL_TARGET_MAX_CHARS);
    expect(shortenRemovalTarget('y'.repeat(90))).toBe('y'.repeat(REMOVAL_TARGET_MAX_CHARS));
  });
});

describe('cleanRemovalTarget', () => {
  it.each([
    ['the red word Colors with shadow', 'red word Colors'],
    ['stacked red words and their shadow', 'stacked red words'],
    ['red fuel can on the shelf at the left', 'red fuel can on the shelf'],
    ['silver spoon lying on the table at lower left', 'silver spoon lying on the table'],
    ['bottom-right detached corner mark', 'detached corner mark'],
    ['logo in the top right corner of the photo', 'logo'],
    ['cup on the left of the counter', 'cup on the left of the counter'],
    ['shadow', 'shadow'],
  ])('%s', (raw, clean) => { expect(cleanRemovalTarget(raw)).toBe(clean); });
});
