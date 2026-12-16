import { describe, expect, it } from 'vitest';
import { cleanRemovalTarget, REMOVAL_TARGET_MAX_CHARS, removalTargetFromIntent, removalTargetFromWords, shortenRemovalTarget } from './removalTargetWords';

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

describe('removalTargetFromWords', () => {
  it.each([
    ['Remove the red fuel can on the shelf at the left.', 'red fuel can on the shelf'],
    ['Remove the stacked red words and their shadow. Keep the open column, dark cavity, and the door edges.', 'stacked red words'],
    ['Remove the soap dish with the bar of soap from the counter, keep the bottle and everything else exactly as it is.', 'soap dish with the bar of soap'],
    ['Remove the white charging cable and its plug completely, keep the watch.', 'white charging cable and its plug'],
    ['Remove the white charging cable and its connectors completely, seamlessly filling the area with dark wood', 'white charging cable and its connectors'],
    ['Remove the red fuel can and seamlessly fill the dark metal shelf interior', 'red fuel can'],
    ['please get rid of my old lamp and brighten the photo', 'old lamp'],
    ['Can you take the price sticker off?', 'price sticker'],
    ['Erase the "Sale. Ends soon" banner', '"Sale. Ends soon" banner'],
    ['Remove the U.S. Mail plate', 'U.S. Mail plate'],
    ["Don't remove the label. Remove the dust.", 'dust'],
  ])('%s', (words, name) => { expect(removalTargetFromWords(words)).toBe(name); });

  it.each(['Remove it', 'Remove this thing.', 'Clean up the photo', 'Make it brighter', 'remove the object', 'Keep the cup', 'Do not remove the label', ''])(
    'has no name in "%s"', words => { expect(removalTargetFromWords(words)).toBeNull(); });
});

describe('removalTargetFromIntent', () => {
  it('names one object the layer describes in its own words', () => {
    expect(removalTargetFromIntent('Remove the coiled grey hose.', ['Tidy this photo.'])).toBe('coiled grey hose');
  });

  it.each([
    'Remove the hose and the bucket.', 'Remove the hose, the bucket.', 'Remove the hose. Remove the bucket.', 'Remove all hoses.',
    'Remove every object except the watch.', 'Remove everything apart from the watch.', 'Remove the note 555-0134.', 'Remove the note for Ana.',
    "Remove the 'call me' note.", 'Remove a@b.example.', 'Remove this.', 'Keep the hose.',
  ])('refuses "%s"', say => { expect(removalTargetFromIntent(say, [])).toBeNull(); });

  it('refuses words the person typed, however the sentence around them changes', () => {
    expect(removalTargetFromIntent('Erase the old ana note from the wall.', ['', 'remove the OLD  ana note, keep the wall'])).toBeNull();
  });
});
