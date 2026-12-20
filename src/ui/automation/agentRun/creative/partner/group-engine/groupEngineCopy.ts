import { MAX_GROUP_MEMBERS, type GroupApprovalVoid, type GroupStopCause } from '@/lib/automation/project/groupEngine';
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
  approve: (count: number) => count === 1 ? 'Try It' : `Try It on ${count.toString()}`,
  notNow: 'Not Now',
  connectFirst: 'Open the image engine to see who receives these and the most it can cost.',
  openEngine: ASK_SET_REVIEW_COPY.openEngineButton,
  tooMany: `More than ${countNoun(MAX_GROUP_MEMBERS, 'photo')}. Leave some out first.`,
  cannotSend: 'These photos can’t be sent together as they are. Nothing was sent.',
  workingOnFirst: (name: string | null) => name ? `Working on the first one: ${name}.` : 'Working on the first one.',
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
  othersNotSent: (others: number) => others === 1 ? 'The other one has not been sent.' : `The other ${others.toString()} have not been sent.`,
  release: (others: number) => others === 1 ? 'Send the Other One' : `Send the Other ${others.toString()}`,
  stopHere: 'Stop Here',
  backSoFar: (back: number, count: number) => `${back.toString()} of ${count.toString()} ${back === 1 ? 'is' : 'are'} back.`,
  spentSoFar: (money: string) => `${money} spent so far.`,
  stopRest: 'Stop the Rest',
  made: (leftToKeep: number, kept: number, notKept: number) => {
    const total = kept + leftToKeep + notKept;
    if (leftToKeep > 0) {
      return total > 1
        ? `Made by the image engine · ${leftToKeep.toString()} of ${total.toString()} left to keep.`
        : `Made by the image engine · ${leftToKeep.toString()} left to keep.`;
    }
    if (notKept > 0) return `Made by the image engine · ${kept.toString()} kept · ${notKept.toString()} not kept.`;
    return kept > 1
      ? `Made by the image engine · all ${kept.toString()} kept.`
      : `Made by the image engine · ${kept.toString()} kept.`;
  },
  didNotComeBack: (count: number) => `${count.toString()} did not come back.`,
  spent: (money: string) => `${money} spent.`,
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
  cameBack: (count: number, leftToKeep: number = count, kept: number = 0) => {
    if (leftToKeep > 0) {
      if (leftToKeep === count) return `${count.toString()} came back. ${openToKeep(count)}`;
      return `${count.toString()} came back · ${leftToKeep.toString()} of ${count.toString()} left to keep.`;
    }
    const notKept = Math.max(0, count - kept);
    if (notKept > 0) return `${count.toString()} came back · ${kept.toString()} kept · ${notKept.toString()} not kept.`;
    return count > 1
      ? `${count.toString()} came back · all ${kept.toString()} kept.`
      : `${count.toString()} came back · ${kept.toString()} kept.`;
  },
});
