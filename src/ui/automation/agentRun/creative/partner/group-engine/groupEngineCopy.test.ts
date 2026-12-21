import { describe, expect, it } from 'vitest';
import type { GroupApprovalVoid, GroupStopCause } from '@/lib/automation/project/groupEngine';
import { GROUP_ENGINE_BOARD_COPY, groupEngineSendDate } from '@/ui/projects/group-engine/groupEngineBoardCopy';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import { GROUP_ENGINE_COPY } from './groupEngineCopy';

const COUNTS = [0, 1, 2, 12, 256] as const;
const NAMES = [null, 'Dark mug'] as const;
const MONEY = '$1.40';
const CAUSES: readonly GroupStopCause[] = ['person', 'not-right', 'two-failures', 'first-failed', 'approval-void', 'refused'];
const VOIDS: readonly (GroupApprovalVoid | undefined)[] = [undefined, 'members-changed', 'recipients-changed', 'sent-changed',
  'limit-changed', 'connection-changed', 'words-changed', 'run-changed'];

/** Every string each copy entry can produce for sample values. The mapped types make a new entry fail here until it is sampled. */
const CARD_SAMPLES: { readonly [K in keyof typeof GROUP_ENGINE_COPY]: readonly string[] } = {
  heading: COUNTS.map(GROUP_ENGINE_COPY.heading),
  words: [GROUP_ENGINE_COPY.words('remove the price sticker')],
  more: COUNTS.map(GROUP_ENGINE_COPY.more),
  showNames: [GROUP_ENGINE_COPY.showNames],
  hideNames: [GROUP_ENGINE_COPY.hideNames],
  goesTo: [GROUP_ENGINE_COPY.goesTo('openai')],
  sharing: [true, false].flatMap(previews => [true, false].flatMap(whole => GROUP_ENGINE_COPY.sharing(previews, whole))),
  standIn: [GROUP_ENGINE_COPY.standIn],
  upTo: COUNTS.flatMap(count => ([undefined, 'limit', 'remaining'] as const).map(ceiling => GROUP_ENGINE_COPY.upTo(MONEY, count, ceiling))),
  firstBeforeRest: [GROUP_ENGINE_COPY.firstBeforeRest],
  approve: COUNTS.map(GROUP_ENGINE_COPY.approve),
  notNow: [GROUP_ENGINE_COPY.notNow],
  connectFirst: [GROUP_ENGINE_COPY.connectFirst],
  openEngine: [GROUP_ENGINE_COPY.openEngine],
  tooMany: [GROUP_ENGINE_COPY.tooMany],
  cannotSend: [GROUP_ENGINE_COPY.cannotSend],
  workingOnFirst: NAMES.map(GROUP_ENGINE_COPY.workingOnFirst),
  waitingOnAnswer: COUNTS.map(GROUP_ENGINE_COPY.waitingOnAnswer),
  waitingOnFirstAnswer: [1, 12].flatMap(ordinal => NAMES.map(name => GROUP_ENGINE_COPY.waitingOnFirstAnswer(ordinal, name))),
  goToPhoto: [1, 12].map(GROUP_ENGINE_COPY.goToPhoto),
  stop: [GROUP_ENGINE_COPY.stop],
  firstShown: NAMES.map(GROUP_ENGINE_COPY.firstShown),
  firstLoading: NAMES.map(GROUP_ENGINE_COPY.firstLoading),
  firstNotReady: NAMES.map(GROUP_ENGINE_COPY.firstNotReady),
  firstNotShown: NAMES.map(GROUP_ENGINE_COPY.firstNotShown),
  showAgain: [GROUP_ENGINE_COPY.showAgain],
  openFullSize: [GROUP_ENGINE_COPY.openFullSize],
  othersNotSent: COUNTS.map(GROUP_ENGINE_COPY.othersNotSent),
  release: COUNTS.map(GROUP_ENGINE_COPY.release),
  stopHere: [GROUP_ENGINE_COPY.stopHere],
  backSoFar: COUNTS.map(count => GROUP_ENGINE_COPY.backSoFar(count, 256)),
  spentSoFar: [GROUP_ENGINE_COPY.spentSoFar(MONEY)],
  stopRest: [GROUP_ENGINE_COPY.stopRest],
  made: [
    GROUP_ENGINE_COPY.made(5, 0, 0),
    GROUP_ENGINE_COPY.made(3, 2, 0),
    GROUP_ENGINE_COPY.made(1, 0, 0),
    GROUP_ENGINE_COPY.made(0, 5, 0),
    GROUP_ENGINE_COPY.made(0, 1, 0),
    GROUP_ENGINE_COPY.made(0, 2, 3),
    GROUP_ENGINE_COPY.made(0, 0, 5),
    GROUP_ENGINE_COPY.made(4, 0, 1),
    GROUP_ENGINE_COPY.made(4, 0, 3, 2),
  ],
  didNotComeBack: COUNTS.map(GROUP_ENGINE_COPY.didNotComeBack),
  spent: [GROUP_ENGINE_COPY.spent(MONEY)],
  openFirst: [GROUP_ENGINE_COPY.openFirst],
  openNext: [GROUP_ENGINE_COPY.openNext],
  stopped: CAUSES.flatMap(cause => VOIDS.flatMap(why => COUNTS.flatMap(notSent =>
    COUNTS.map(stoppedWithEngine => GROUP_ENGINE_COPY.stopped(cause, why, notSent, stoppedWithEngine))))),
  cameBack: COUNTS.map(GROUP_ENGINE_COPY.cameBack),
};

const BOARD_SAMPLES: { readonly [K in keyof typeof GROUP_ENGINE_BOARD_COPY]: readonly string[] } = {
  waiting: COUNTS.map(GROUP_ENGINE_BOARD_COPY.waiting),
  firstWorking: COUNTS.flatMap(count => [0, 1].map(sent => GROUP_ENGINE_BOARD_COPY.firstWorking(count, sent))),
  restWorking: COUNTS.map(count => GROUP_ENGINE_BOARD_COPY.restWorking(3, count, 2)),
  firstBack: COUNTS.map(GROUP_ENGINE_BOARD_COPY.firstBack),
  made: [
    GROUP_ENGINE_BOARD_COPY.made(5, 0, 0),
    GROUP_ENGINE_BOARD_COPY.made(3, 2, 0),
    GROUP_ENGINE_BOARD_COPY.made(1, 0, 0),
    GROUP_ENGINE_BOARD_COPY.made(0, 5, 0),
    GROUP_ENGINE_BOARD_COPY.made(0, 1, 0),
    GROUP_ENGINE_BOARD_COPY.made(0, 2, 3),
    GROUP_ENGINE_BOARD_COPY.made(0, 0, 5),
    GROUP_ENGINE_BOARD_COPY.made(4, 0, 1),
  ],
  stopped: COUNTS.map(count => GROUP_ENGINE_BOARD_COPY.stopped(3, count)),
  lastSend: COUNTS.flatMap(count => [null, groupEngineSendDate(Date.UTC(2026, 11, 17, 12))].flatMap(when =>
    [null, 840_000].map(spent => GROUP_ENGINE_BOARD_COPY.lastSend(count, when, spent)))),
  openAsk: [GROUP_ENGINE_BOARD_COPY.openAsk],
  openNext: [GROUP_ENGINE_BOARD_COPY.openNext],
  stop: [GROUP_ENGINE_BOARD_COPY.stop],
  stopRest: [GROUP_ENGINE_BOARD_COPY.stopRest],
};

/** Words the person never reads on these surfaces; "check" is allowed only inside "Spot check". */
const BANNED = /\b(?:kinds?|rules?|taught|learned|proofs?|proven|held|briefs?|deliver(?:y|ies)|steps?|tools?|computed|generated|free|confidence|shel(?:f|ves)|stale|per ?cent)\b|%/iu;
const CLAIMS = /\b(?:alike|same kind|similar|identical|typical|will (?:be|look|work|match)|sure|certain|likely|remember|always|don[’']t ask)\b/iu;

const ALL: readonly (readonly [string, string])[] = [
  ...Object.entries(CARD_SAMPLES).flatMap(([key, strings]) => strings.map(text => [`card.${key}`, text] as const)),
  ...Object.entries(BOARD_SAMPLES).flatMap(([key, strings]) => strings.map(text => [`board.${key}`, text] as const)),
];

describe('the group engine’s words', () => {
  it('samples every entry of both copy objects', () => {
    expect(Object.keys(CARD_SAMPLES).sort()).toEqual(Object.keys(GROUP_ENGINE_COPY).sort());
    expect(Object.keys(BOARD_SAMPLES).sort()).toEqual(Object.keys(GROUP_ENGINE_BOARD_COPY).sort());
    for (const [key, text] of ALL) expect(text.trim().length, key).toBeGreaterThan(0);
  });

  it('names a result that is neither kept nor left to keep instead of letting it read as kept', () => {
    // Five came back, one was kept and then undone: four are left, and the fifth is not a kept one.
    expect(GROUP_ENGINE_COPY.made(4, 0, 1)).toBe('Made by the image engine · 4 of 5 left to keep · 1 not kept.');
    expect(GROUP_ENGINE_BOARD_COPY.made(4, 0, 1)).toBe('Made by the image engine · 4 of 5 left to keep · 1 not kept');
    expect(GROUP_ENGINE_COPY.made(4, 1, 0)).toBe('Made by the image engine · 4 of 5 left to keep.');
    // The card names the ones that did not come back in their own sentence, so they are not also "not kept".
    expect(GROUP_ENGINE_COPY.made(4, 0, 2, 2)).toBe('Made by the image engine · 4 of 6 left to keep.');
    expect(GROUP_ENGINE_COPY.made(4, 0, 3, 2)).toBe('Made by the image engine · 4 of 7 left to keep · 1 not kept.');
  });

  it('uses no word the person should never read here', () => {
    for (const [key, text] of ALL) {
      expect(BANNED.test(text), `${key}: ${text}`).toBe(false);
      expect(/check/iu.test(text.replace(/Spot check/gu, '')), `${key}: ${text}`).toBe(false);
    }
    expect(BANNED.test('It runs each step.')).toBe(true);
    expect(BANNED.test('95% sure')).toBe(true);
  });

  it('makes no claim that the photos are alike, that the first stands for the rest, or about the result', () => {
    for (const [key, text] of ALL) expect(CLAIMS.test(text), `${key}: ${text}`).toBe(false);
  });

  it('always names the image engine in full', () => {
    for (const [key, text] of ALL) {
      if (key === 'card.openEngine') continue;
      // The stand-in line names the replay engine by its own on-screen label, which is exactly what it must not blur into "the image engine".
      if (key === 'card.standIn') { expect(text).toBe('Stand-in engine: nothing is made or charged.'); continue; }
      expect(/\bengine\b/iu.test(text.replace(/the image engine/giu, '')), `${key}: ${text}`).toBe(false);
    }
  });

  it('says what is shared in the set review’s own sentences, not new ones', () => {
    expect(GROUP_ENGINE_COPY.sharing(true, false)).toEqual([ASK_SET_REVIEW_COPY.enginePreviewSharing]);
    expect(GROUP_ENGINE_COPY.sharing(true, true)).toEqual([ASK_SET_REVIEW_COPY.enginePreviewSharing, ASK_SET_REVIEW_COPY.engineImageSharing]);
    expect(GROUP_ENGINE_COPY.sharing(false, true)).toEqual([ASK_SET_REVIEW_COPY.engineNoPreviewSharing, ASK_SET_REVIEW_COPY.engineImageSharing]);
    expect(GROUP_ENGINE_COPY.sharing(false, false)).toEqual([ASK_SET_REVIEW_COPY.engineNoPreviewSharing]);
    expect(GROUP_ENGINE_COPY.openEngine).toBe(ASK_SET_REVIEW_COPY.openEngineButton);
  });

  it('the project page\'s Stop says what the card\'s Stop says', () => {
    expect([GROUP_ENGINE_COPY.stop, GROUP_ENGINE_COPY.stopHere, GROUP_ENGINE_COPY.stopRest]).toEqual(['Stop', 'Stop the Rest', 'Stop the Rest']);
    expect([GROUP_ENGINE_BOARD_COPY.stop, GROUP_ENGINE_BOARD_COPY.stopRest]).toEqual([GROUP_ENGINE_COPY.stop, GROUP_ENGINE_COPY.stopRest]);
  });

  it('counts in the singular at one', () => {
    expect(GROUP_ENGINE_COPY.heading(1)).toBe('Try the same on this photo?');
    expect(GROUP_ENGINE_COPY.upTo(MONEY, 1)).toBe('Up to $1.40 for the whole run.');
    expect(GROUP_ENGINE_COPY.upTo(MONEY, 1, 'limit')).toBe('Up to $1.40 for the whole run (your spending limit).');
    expect(GROUP_ENGINE_COPY.upTo('$0.40', 1, 'remaining')).toBe('Up to $0.40 for the whole run (what is left of the limit).');
    expect(GROUP_ENGINE_COPY.upTo(MONEY, 12, 'remaining')).toBe('Up to $1.40 for all 12.');
    expect(GROUP_ENGINE_COPY.approve(1)).toBe('Try It');
    expect(GROUP_ENGINE_COPY.stopped('person', undefined, 1)).toBe('Stopped. 1 photo was not sent.');
    expect(GROUP_ENGINE_COPY.stopped('person', undefined, 0)).toBe('Stopped.');
    expect(GROUP_ENGINE_COPY.stopped('not-right', undefined, 1, 2))
      .toBe('Stopped. 2 photos were stopped while with the image engine. 1 photo was not sent.');
    expect(GROUP_ENGINE_COPY.stopped('person', undefined, 0, 1))
      .toBe('Stopped. 1 photo was stopped while with the image engine.');
    expect(GROUP_ENGINE_COPY.stopped('refused', undefined, 2, 0))
      .toBe('The image engine did not take the photos. 2 photos were not sent.');
    expect(GROUP_ENGINE_COPY.stopped('refused', undefined, 2, 1))
      .toBe('The image engine did not take some of the photos. 1 photo was stopped while with the image engine. 2 photos were not sent.');
    expect(GROUP_ENGINE_COPY.tooMany).toBe('More than 256 photos. Leave some out first.');
  });
});
