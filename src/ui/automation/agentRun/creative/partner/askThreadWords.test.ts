import { describe, expect, it } from 'vitest';
import { ASK_AREA_COPY } from './area/askAreaCopy';
import { ASK_COMPOSER_COPY } from './askComposerCopy';
import { ASK_COPY, ASK_REFUSAL_COPY, ASK_THREAD_COPY } from './askCopy';
import { ASK_NEXT_WORDS_COPY } from './askNextWordsCopy';
import { ASK_OFFER_COPY } from './askOfferCopy';
import { ASK_REFINE_ROW_COPY } from './askRefineRowCopy';
import { ASK_KEPT_PILL_COPY } from './askKeptPillCopy';
import { askHeldPhotoAnswer } from './askStartingPointsCopy';
import { ASK_STEP_COPY } from './askStepCopy';
import { CREATIVE_PARTNER_HOST_COPY } from './host/creativePartnerHostCopy';

// Ask's thread names only controls that are on screen: there is no Point button, so no line tells the person to use one.
describe('Ask thread words name real controls', () => {
  it('says "click" where it used to say "Point"', () => {
    expect(ASK_AREA_COPY.toolsWaitForFinder).toBe('Finding the object you clicked; Brush is back in a moment');
    expect(ASK_AREA_COPY.markCoversMostOfPhoto).toBe('This area covers most of the photo. Click the object again, or use Brush to mark less.');
    expect(askHeldPhotoAnswer('outline-uncertain').line).toBe('Click the product on the photo, then say what to keep.');
    expect(askHeldPhotoAnswer('no-product-found').line).toBe('Click the product on the photo, then say what to keep.');
    expect(askHeldPhotoAnswer('multiple-products').line).toBe('Click the one product to keep on the photo.');
    expect(ASK_THREAD_COPY.pointCannot).toBe('I can’t tell which part you mean yet. Click it on the photo, or start from one of these.');
    expect(ASK_THREAD_COPY.point).toBe('Click It on Photo');
  });
});

// The thread and the pill on the photo name a discarded draft the same way, after the button that was pressed.
describe('Ask thread says Discarded, as the pill does', () => {
  it('names one discarded step, and folds every kind of earlier try under one noun', () => {
    expect(ASK_STEP_COPY.state['not-kept']).toBe(ASK_KEPT_PILL_COPY.discarded);
    for (const fold of [ASK_STEP_COPY.foldNotKept, ASK_STEP_COPY.foldReplaced, ASK_STEP_COPY.foldNoChange, ASK_STEP_COPY.foldMixed]) {
      expect(fold(3)).toBe('3 earlier tries');
      expect(fold(1)).toBe('1 earlier try');
    }
  });
});

// One action, one name: both routes to the other photos read the same. "Open in Image Engine" keeps its own name: with a
// remembered setup it starts the engine without the Send card, so "Review and Send…" would promise a review it skips.
describe('Ask names each action once', () => {
  it('matches the other-photos route to its twin and keeps the engine hand-off distinct from the review-only one', () => {
    expect(ASK_COPY.openInEngine).toBe('Open in Image Engine');
    expect(ASK_COPY.openInEngine).not.toBe(ASK_OFFER_COPY.reviewInEngine);
    expect(ASK_NEXT_WORDS_COPY.sameOnOtherPhotos).toBe(ASK_OFFER_COPY.applyToOthers);
    expect(ASK_NEXT_WORDS_COPY.sameOnOtherPhotos).toBe('Apply to Other Photos…');
  });
});

// Refusals point at the control by its on-screen name, Ideas.
describe('Ask refusals name Ideas', () => {
  it('says Ideas, not starting point', () => {
    expect(ASK_REFUSAL_COPY.unsupported).toBe('I can’t make part of this change yet. Open Ideas to see what works on this photo.');
    expect(ASK_COPY.quickEditsCan).toBe('Pick one of these, or describe another change.');
    expect(ASK_COPY.starters).toBe(ASK_COMPOSER_COPY.ideas);
    expect(ASK_COPY.moreMoods).toBe('More Ideas');
  });
});

// The refine row's chips are title case like every other Ask action, and its menu is not named after one of its items.
describe('Ask refine row words', () => {
  it('names the menu Refine… and title-cases the chips', () => {
    expect(ASK_REFINE_ROW_COPY.moreMenu).toBe('Refine…');
    expect(ASK_REFINE_ROW_COPY.moreMenu).not.toBe(`${ASK_REFINE_ROW_COPY.more}…`);
    expect(ASK_REFINE_ROW_COPY.tryAgain).toBe(ASK_COPY.tryAgain);
    expect(ASK_REFINE_ROW_COPY.onlyHere).toBe('Only Here');
  });
});

// One name for every on-device send (a new edit, a steer, a reply); only the engine press says the photo leaves.
describe('Ask send button name', () => {
  it('names the on-device action Send and points a cancelled request back at it', () => {
    expect(ASK_COPY.submit).toBe('Send');
    expect(ASK_COPY.submitEngine).toBe('Send to Image Engine');
    expect(CREATIVE_PARTNER_HOST_COPY.pendingRequestCancelled).toContain(`Choose ${ASK_COPY.submit} when`);
  });
});

it('names the first working step with the same words as the reading stage, without an ellipsis', () => {
  expect(CREATIVE_PARTNER_HOST_COPY.firstRequestWorking).toBe('Reading your request');
});
