import { describe, expect, it } from 'vitest';
import { REMEMBER_COPY as COPY } from './rememberCopy';





describe('the words of Remember this', () => {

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
});
