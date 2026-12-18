import { describe, expect, it } from 'vitest';
import { REMEMBER_COPY as COPY, USUAL_CHOICE_CAPTION, type AskAgainOutcome, type RememberChoice } from './rememberCopy';

const CHOICES: readonly RememberChoice[] = ['keep-size', 'smaller-result'];
const OUTCOMES: readonly AskAgainOutcome[] = ['original', 'omit'];
const COUNTS = [0, 1, 2, 12] as const;

/**
 * Every sentence each key can produce at the counts above. Typed over the object's own keys, so a key added without a
 * producer here fails the typecheck: the scan below can never pass by scanning less than the object holds.
 */
const PRODUCED: { readonly [Key in keyof typeof COPY]: () => readonly string[] } = {
  choiceName: () => Object.values(COPY.choiceName),
  offer: () => CHOICES.flatMap(choice => COUNTS.flatMap(photos => COUNTS.map(runs => COPY.offer(choice, photos, runs)))),
  rememberThis: () => [COPY.rememberThis],
  remembered: () => [COPY.remembered],
  failed: () => [COPY.failed],
  forget: () => [COPY.forget],
  askAgain: () => OUTCOMES.flatMap(outcome => COUNTS.map(photos => COPY.askAgain(outcome, photos))),
  askAgainAction: () => OUTCOMES.flatMap(outcome => COUNTS.map(photos => COPY.askAgainAction(outcome, photos))),
  bandUsed: () => CHOICES.flatMap(choice => COUNTS.map(photos => COPY.bandUsed(choice, photos))),
  bandMaking: () => COUNTS.map(drafts => COPY.bandMaking(drafts)),
  bandShow: () => COUNTS.map(photos => COPY.bandShow(photos)),
  showAll: () => [COPY.showAll],
  bandChanged: () => COUNTS.map(changed => COPY.bandChanged(changed)),
  notNow: () => [COPY.notNow],
  rememberedHeading: () => [COPY.rememberedHeading],
  rememberedRegion: () => [COPY.rememberedRegion],
  listChoice: () => Object.values(COPY.listChoice),
  listUsed: () => COUNTS.map(usedOn => COPY.listUsed(usedOn)),
  listRow: () => CHOICES.flatMap(choice => COUNTS.map(usedOn => COPY.listRow(choice, usedOn))),
  show: () => [COPY.show],
};

const WHOLE_WORDS = ['kind', 'rule', 'taught', 'learned', 'proof', 'proven', 'held', 'brief', 'delivery', 'step', 'tool', 'computed',
  'generated', 'free', 'confidence', 'shelf', 'stale', 'per cent', 'check'];
const ANYWHERE = ['%', 'fixed', 'corrected', 'last 2 runs'];

/** The barred words a sentence uses, if any. */
function barredIn(sentence: string): readonly string[] {
  const lower = sentence.toLowerCase();
  return [...WHOLE_WORDS.filter(word => new RegExp(`\\b${word}\\b`, 'i').test(sentence)), ...ANYWHERE.filter(part => lower.includes(part))];
}

describe('the words of Remember this', () => {
  it('uses no barred word in any sentence it can produce', () => {
    const sentences = [USUAL_CHOICE_CAPTION, ...Object.values(PRODUCED).flatMap(produce => produce())];
    expect(sentences.length).toBeGreaterThan(80);
    expect(sentences.every(sentence => typeof sentence === 'string' && sentence.length > 0)).toBe(true);
    expect(sentences.flatMap(sentence => barredIn(sentence).map(word => `${word}: ${sentence}`))).toEqual([]);
  });

  it('would catch a barred word, whatever its case and wherever a barred part sits', () => {
    expect(barredIn('Checked on your last 2 runs.')).toEqual(['last 2 runs']);
    expect(barredIn('One Check, 40% FIXED')).toEqual(['check', '%', 'fixed']);
    expect(barredIn('A new Rule was learned.')).toEqual(['rule', 'learned']);
    expect(barredIn('7 per cent')).toEqual(['per cent']);
    // Whole words only: "kindly" and "freely" are not the barred "kind" and "free".
    expect(barredIn('Kindly and freely.')).toEqual([]);
  });

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(COPY)).toBe(true);
    expect(Object.isFrozen(COPY.choiceName)).toBe(true);
    expect(Object.isFrozen(COPY.listChoice)).toBe(true);
  });

  it('counts the person’s own choices in the offer, one or many', () => {
    expect(COPY.offer('keep-size', 7, 3)).toBe('You chose Keep Own Size for 7 photos over 3 runs.');
    expect(COPY.offer('smaller-result', 7, 3)).toBe('You chose Smaller Result for 7 photos over 3 runs.');
    expect(COPY.offer('keep-size', 1, 1)).toBe('You chose Keep Own Size for 1 photo over 1 run.');
    expect(COPY.offer('smaller-result', 12, 2)).toBe('You chose Smaller Result for 12 photos over 2 runs.');
  });

  it('says what happens after the tick, and when it could not be saved', () => {
    expect(COPY.rememberThis).toBe('Remember this');
    expect(COPY.remembered).toBe('Remembered. Used on photos that are too small, in runs you start here on this device.');
    expect(COPY.failed).toBe('Couldn’t remember this. Nothing changed.');
    expect(COPY.forget).toBe('Forget');
  });

  it('asks again in the singular and the plural', () => {
    expect(COPY.askAgain('original', 3)).toBe('Use Originals on these 3 again?');
    expect(COPY.askAgain('omit', 3)).toBe('Leave Out these 3 again?');
    expect(COPY.askAgain('original', 1)).toBe('Use the Original on this photo again?');
    expect(COPY.askAgain('omit', 1)).toBe('Leave this photo out again?');
    expect(COPY.askAgainAction('original', 3)).toBe('Use Originals (3)');
    expect(COPY.askAgainAction('original', 1)).toBe('Use Original (1)');
    expect(COPY.askAgainAction('omit', 3)).toBe('Leave Out (3)');
    expect(COPY.askAgainAction('omit', 1)).toBe('Leave Out (1)');
  });

  it('counts what a remembered choice made, one or many', () => {
    expect(COPY.bandUsed('keep-size', 2)).toBe('Remembered: 2 small photos kept their own size.');
    expect(COPY.bandUsed('keep-size', 1)).toBe('Remembered: 1 small photo kept its own size.');
    expect(COPY.bandUsed('smaller-result', 2)).toBe('Remembered: 2 small photos got a smaller result.');
    expect(COPY.bandUsed('smaller-result', 1)).toBe('Remembered: 1 small photo got a smaller result.');
    expect(COPY.bandShow(2)).toBe('Show the 2');
    expect(COPY.bandShow(12)).toBe('Show the 12');
    expect(COPY.bandShow(1)).toBe('Show It');
    expect(COPY.showAll).toBe('Show All');
  });

  it('says drafts are being made without saying how far along', () => {
    expect(COPY.bandMaking(3)).toBe('Your usual choice: making 3 drafts…');
    expect(COPY.bandMaking(1)).toBe('Your usual choice: making 1 draft…');
  });

  it('asks whether to forget once photos were changed', () => {
    expect(COPY.bandChanged(2)).toBe('You changed 2 photos this was used on. Forget it?');
    expect(COPY.bandChanged(12)).toBe('You changed 12 photos this was used on. Forget it?');
    expect(COPY.bandChanged(1)).toBe('You changed 1 photo this was used on. Forget it?');
    expect(COPY.notNow).toBe('Not Now');
  });

  it('lists each choice with how many photos it was used on', () => {
    expect(COPY.rememberedHeading).toBe('Remembered');
    expect(COPY.rememberedRegion).toBe('Remembered');
    expect(COPY.listRow('keep-size', 5)).toBe('Small photos keep their own size · used on 5 photos');
    expect(COPY.listRow('keep-size', 1)).toBe('Small photos keep their own size · used on 1 photo');
    expect(COPY.listRow('smaller-result', 0)).toBe('Small photos get a smaller result · not used yet');
    expect(COPY.show).toBe('Show');
  });

  it('names the caption a tile carries', () => {
    expect(USUAL_CHOICE_CAPTION).toBe('Your usual choice');
  });
});
