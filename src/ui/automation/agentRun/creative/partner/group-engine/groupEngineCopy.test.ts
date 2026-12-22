import { describe, expect, it } from 'vitest';
import type { GroupApprovalVoid, GroupStopCause } from '@/lib/automation/project/groupEngine';
import { GROUP_ENGINE_BOARD_COPY, groupEngineSendDate } from '@/ui/projects/group-engine/groupEngineBoardCopy';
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

const CLAIMS = /\b(?:alike|same kind|similar|identical|typical|will (?:be|look|work|match)|sure|certain|likely|remember|always|don[’']t ask)\b/iu;

const ALL: readonly (readonly [string, string])[] = [
  ...Object.entries(CARD_SAMPLES).flatMap(([key, strings]) => strings.map(text => [`card.${key}`, text] as const)),
  ...Object.entries(BOARD_SAMPLES).flatMap(([key, strings]) => strings.map(text => [`board.${key}`, text] as const)),
];

describe('the group engine’s words', () => {

  it('names a result that is neither kept nor left to keep instead of letting it read as kept', () => {
    // Five came back, one was kept and then undone: four are left, and the fifth is not a kept one.
    expect(GROUP_ENGINE_COPY.made(4, 0, 1)).toBe('Made by the image engine · 4 of 5 left to keep · 1 not kept.');
    expect(GROUP_ENGINE_BOARD_COPY.made(4, 0, 1)).toBe('Made by the image engine · 4 of 5 left to keep · 1 not kept');
    expect(GROUP_ENGINE_COPY.made(4, 1, 0)).toBe('Made by the image engine · 4 of 5 left to keep.');
    // The card names the ones that did not come back in their own sentence, so they are not also "not kept".
    expect(GROUP_ENGINE_COPY.made(4, 0, 2, 2)).toBe('Made by the image engine · 4 of 6 left to keep.');
    expect(GROUP_ENGINE_COPY.made(4, 0, 3, 2)).toBe('Made by the image engine · 4 of 7 left to keep · 1 not kept.');
  });

  it('makes no claim that the photos are alike, that the first stands for the rest, or about the result', () => {
    for (const [key, text] of ALL) expect(CLAIMS.test(text), `${key}: ${text}`).toBe(false);
  });
});
