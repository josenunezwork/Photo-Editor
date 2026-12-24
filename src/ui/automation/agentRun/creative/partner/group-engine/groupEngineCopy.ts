import { MAX_GROUP_MEMBERS, type GroupApprovalVoid, type GroupEngineCorrectionView, type GroupStopCause } from '@/lib/automation/project/groupEngine';
import { countNoun } from '@/lib/shell/copyFormat';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';

/*
 * The group card's words. What is shared is said in the set review's own sentences, imported here, so the card and
 * the set's prompt can never describe one send two ways. No sentence says the photos are alike, that the first one
 * stands for the rest, or what a result will be.
 */

const VOID_WHAT: Readonly<Record<GroupApprovalVoid, string>> = {
  'members-changed': 'the photos',
  'recipients-changed': 'who receives them',
  'sent-changed': 'what is sent',
  'limit-changed': 'the spending limit',
  'connection-changed': 'the image engine connection',
  'words-changed': 'the request',
  'run-changed': 'the run',
};

function notSentSentence(count: number): string {
  return count > 0 ? ` ${countNoun(count, 'photo')} ${count === 1 ? 'was' : 'were'} not sent.` : '';
}

function stoppedWithEngineSentence(count: number): string {
  return count > 0
    ? ` ${countNoun(count, 'photo')} ${count === 1 ? 'was' : 'were'} stopped while with the image engine.`
    : '';
}

const openToKeep = (count: number): string => `${count === 1 ? 'Open it' : 'Open each'} to keep it.`;

export type GroupEngineCeilingKind = 'limit' | 'remaining';

/** What became of the last correction, said until the next one. The engine may have charged for one that changed nothing. */
const CORRECTION_ENDED: Readonly<Record<NonNullable<GroupEngineCorrectionView['last']>, string>> = {
  corrected: 'Corrected. This is the new result.',
  unchanged: 'That correction gave no new result, so this is still the one from before. It may have been charged.',
  closed: 'Nothing was sent.',
  'not-sent': 'Nothing was sent. Something else was still running, or the connection changed. Try again.',
};

export const GROUP_ENGINE_COPY = Object.freeze({
  heading: (count: number) => count === 1 ? 'Try the same on this photo?' : `Try the same on these ${countNoun(count, 'photo')}?`,
  words: (words: string) => `“${words}”`,
  more: (hidden: number) => `+${hidden.toString()}`,
  showNames: 'Show Names',
  hideNames: 'Hide Names',
  goesTo: (recipients: string) => `Goes to: ${recipients}.`,
  /** The set review's sentences for what may leave the device, in its order. */
  sharing: (sharePreviews: boolean, wholePhotos: boolean): readonly string[] => [
    sharePreviews ? ASK_SET_REVIEW_COPY.enginePreviewSharing : ASK_SET_REVIEW_COPY.engineNoPreviewSharing,
    ...(wholePhotos ? [ASK_SET_REVIEW_COPY.engineImageSharing] : []),
  ],
  /** Said on the card while the engine is the replay stand-in, so a run against it is never read as real work or real spend. */
  standIn: 'Stand-in engine: nothing is made or charged.',
  upTo: (money: string, count: number, ceiling?: GroupEngineCeilingKind) => count === 1
    ? ceiling === 'limit'
      ? `Up to ${money} for the whole run (your spending limit).`
      : ceiling === 'remaining'
        ? `Up to ${money} for the whole run (what is left of the limit).`
        : `Up to ${money} for the whole run.`
    : `Up to ${money} for all ${count.toString()}.`,
  firstBeforeRest: 'You see the first one before the rest.',
  goesFirst: 'Photo to send first',
  goesFirstMark: 'First:',
  approve: (count: number) => count === 1 ? 'Try It' : `Try It on ${count.toString()}`,
  notNow: 'Not Now',
  connectFirst: 'Open the image engine to see who receives these and the most it can cost.',
  openEngine: ASK_SET_REVIEW_COPY.openEngineButton,
  tooMany: `More than ${countNoun(MAX_GROUP_MEMBERS, 'photo')}. Leave some out first.`,
  cannotSend: 'These photos can’t be sent together as they are. Nothing was sent.',
  workingOnFirst: (name: string | null) => name ? `Working on the first one: ${name}.` : 'Working on the first one.',
  correctingFirst: (name: string | null) => name ? `Correcting the first one: ${name}.` : 'Correcting the first one.',
  waitingOnAnswer: (count: number) => `${count.toString()} waiting on your answer.`,
  waitingOnFirstAnswer: (ordinal: number, name: string | null) => name
    ? `1 waiting on your answer: #${ordinal.toString()} ${name}.`
    : `1 waiting on your answer: #${ordinal.toString()}.`,
  goToPhoto: (ordinal: number) => `Go to #${ordinal.toString()}`,
  stop: 'Stop',
  firstShown: (name: string | null) => name ? `Here is the first one: ${name}.` : 'Here is the first one.',
  firstLoading: (name: string | null) => name ? `The first one is back: ${name}. Showing it…` : 'The first one is back. Showing it…',
  firstNotReady: (name: string | null) => name ? `The first one is back: ${name}. Its picture is not ready to show yet.`
    : 'The first one is back. Its picture is not ready to show yet.',
  firstNotShown: (name: string | null) => name ? `The first one is back: ${name}. Its picture could not be shown.`
    : 'The first one is back. Its picture could not be shown.',
  showAgain: 'Try Showing It Again',
  openFullSize: 'Open at Full Size',
  before: 'Before',
  after: 'After',
  beforeOf: (name: string) => name ? `Before: ${name}` : 'Before',
  /**
   * A result the engine did not pass as ready. That covers a finished one it has a doubt about as well as an unfinished
   * one, so nothing here says which; its own sentence does, quoted, so nobody reads it as the app's.
   */
  toCheck: (note: string) => note ? `The image engine says to check this one: “${note}”` : 'The image engine says to check this one.',
  sayWrong: 'Say what’s wrong',
  sayWrongButton: 'Say What’s Wrong',
  sayWrongLabel: (ordinal: number, name: string) => `Say what’s wrong with #${ordinal.toString()} ${name}`,
  wrongPlaceholder: 'For example: the left edge is rough',
  correctionEnded: (last: NonNullable<GroupEngineCorrectionView['last']>) => CORRECTION_ENDED[last],
  /** `words` are quoted whole: together with the person's own they are everything that is sent. */
  correctionClosed: (words: string) => `It is too late to correct this result where it is. This photo is sent again from the start with “${words}” and what you write here, and this result is replaced.`,
  correctionPrice: (about: string | null, most: string) => `Only this photo is sent. ${about === null ? 'Never' : `About ${about}, never`} more than ${most}, what is left of your spending limit.`,
  noMoney: 'What is left of your spending limit cannot cover another photo.',
  sendCorrection: 'Send Correction',
  sendAfresh: 'Send It Again from the Start',
  closeCorrection: 'Cancel',
  correctingPhoto: 'Correcting this photo…',
  /** Why a send is refused. */
  sayWrongFirst: 'Say what is wrong first.',
  wordsMissing: 'Write what to do first.',
  wordsTooLong: 'These words are longer than the image engine takes. Shorten them.',
  engineBusy: 'Wait until the image engine has finished.',
  wordsForRest: (others: number) => others === 1 ? 'Words sent with the other one' : `Words sent with the other ${others.toString()}`,
  wordsForOffer: (count: number) => count === 1 ? 'Words sent with this photo' : 'Words sent with these photos',
  upToRest: (money: string, others: number, ceiling?: GroupEngineCeilingKind) => `Up to ${money} for the other ${others === 1 ? 'one' : others.toString()}${
    ceiling === 'limit' ? ' (your spending limit)' : ceiling === 'remaining' ? ' (what is left of the limit)' : ''}.`,
  othersNotSent: (others: number) => others === 1 ? 'The other one has not been sent.' : `The other ${others.toString()} have not been sent.`,
  release: (others: number) => others === 1 ? 'Send the Other One' : `Send the Other ${others.toString()}`,
  stopHere: 'Stop the Rest',
  backSoFar: (back: number, count: number) => `${back.toString()} of ${count.toString()} ${back === 1 ? 'is' : 'are'} back.`,
  spentSoFar: (money: string) => `${money} spent so far.`,
  stopRest: 'Stop the Rest',
  made: (leftToKeep: number, kept: number, notKept: number, failed = 0) => {
    const total = kept + leftToKeep + notKept;
    if (leftToKeep > 0) {
      // "3 of 5 left" alone reads as two kept: a result skipped or undone is named, never folded into the kept ones.
      // The card says "did not come back" for the failed ones itself, so they are not named twice.
      const rest = notKept > failed ? ` · ${(notKept - failed).toString()} not kept` : '';
      return total > 1
        ? `Made by the image engine · ${leftToKeep.toString()} of ${total.toString()} left to keep${rest}.`
        : `Made by the image engine · ${leftToKeep.toString()} left to keep.`;
    }
    if (notKept > 0) return `Made by the image engine · ${kept.toString()} kept · ${notKept.toString()} not kept.`;
    return kept > 1
      ? `Made by the image engine · all ${kept.toString()} kept.`
      : `Made by the image engine · ${kept.toString()} kept.`;
  },
  didNotComeBack: (count: number) => `${count.toString()} did not come back.`,
  /** Said beside the count of results, which counts these too. */
  countToCheck: (count: number) => `The image engine says to check ${count.toString()} of them.`,
  spent: (money: string) => `${money} spent.`,
  openFirst: 'Open the First',
  openNext: 'Open the Next',
  stopped: (cause: GroupStopCause, why: GroupApprovalVoid | undefined, notSent: number, stoppedWithEngine = 0): string => {
    switch (cause) {
      case 'two-failures': return `Stopped: two in a row did not come back.${stoppedWithEngineSentence(stoppedWithEngine)}${notSentSentence(notSent)}`;
      case 'first-failed': return 'The first one did not come back. Nothing else was sent.';
      case 'refused': return `The image engine did not take ${stoppedWithEngine > 0 ? 'some of ' : ''}the photos.${stoppedWithEngineSentence(stoppedWithEngine)}${notSentSentence(notSent)}`;
      case 'approval-void': return `Stopped: ${why ? VOID_WHAT[why] : 'something'} changed after you said yes.${stoppedWithEngineSentence(stoppedWithEngine)}${stoppedWithEngine > 0 ? notSentSentence(notSent) : ' Nothing more was sent.'}`;
      case 'person':
      case 'not-right': return `Stopped.${stoppedWithEngineSentence(stoppedWithEngine)}${notSentSentence(notSent)}`;
    }
  },
  cameBack: (count: number) => `${count.toString()} came back. ${openToKeep(count)}`,
});
