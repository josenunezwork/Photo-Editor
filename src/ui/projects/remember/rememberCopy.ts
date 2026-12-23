import { countNoun } from '@/lib/shell/copyFormat';

/** The two choices the app can repeat for photos that are too small. Declared here: these screens read no stored type. */
export type RememberChoice = 'keep-size' | 'smaller-result';
/** The two answers the app never repeats by itself; a line asks again and the press is the person's. */
export type AskAgainOutcome = 'original' | 'omit';

/** The one place a choice is named, so a line never calls it something its button does not. */
const CHOICE_NAME = Object.freeze({ 'keep-size': 'Keep Own Size', 'smaller-result': 'Smaller Result' } as const);
/** What each choice does, as the Remembered list says it. */
const LIST_CHOICE = Object.freeze({
  'keep-size': 'Small photos keep their own size',
  'smaller-result': 'Small photos get a smaller result',
} as const);
const listUsed = (usedOn: number) => usedOn > 0 ? `used on ${countNoun(usedOn, 'photo')}` : 'not used yet';

/**
 * The words a photo's tile carries when a remembered choice made its draft. The tile cannot import this folder (it
 * loads on demand and the tile does not), so the tile repeats the words and a test holds the two equal.
 */
export const USUAL_CHOICE_CAPTION = 'Your usual choice';

/**
 * Every word of the Remember this line, the asked-again line, the line under the band and the Remembered list.
 *
 * Each sentence only counts what the caller passes in: the person's own choices, or the photos a remembered choice
 * was used on. None names a rate, a share, a date or which runs, because the counts say none of that. A draft a
 * remembered choice made is still a draft until Keep, so no sentence says it is done or right.
 */
export const REMEMBER_COPY = Object.freeze({
  choiceName: CHOICE_NAME,

  /** The offer: how often the person made this choice themselves. */
  offer: (choice: RememberChoice, photos: number, runs: number) =>
    `You chose ${CHOICE_NAME[choice]} for ${countNoun(photos, 'photo')} over ${countNoun(runs, 'run')}.`,
  rememberThis: 'Remember this',
  /** A choice is used only on runs started from this page that stay on this device (the run's binding), never on others. */
  remembered: 'Remembered. Used on photos that are too small, in runs you start here on this device.',
  failed: 'Couldn’t remember this. Nothing changed.',
  /** The answer itself is saved; only what the project learns from it is behind. */
  choiceFailed: 'Couldn’t update what this project remembers. Your last choice for these photos is saved.',
  forget: 'Forget',

  /** The question for an answer the app will not repeat by itself. */
  askAgain: (outcome: AskAgainOutcome, photos: number) => outcome === 'original'
    ? photos === 1 ? 'Use the Original on this photo again?' : `Use Originals on these ${photos} again?`
    : photos === 1 ? 'Leave this photo out again?' : `Leave Out these ${photos} again?`,
  /** The button beside the question: the row's own action, counted. */
  askAgainAction: (outcome: AskAgainOutcome, photos: number) => outcome === 'original'
    ? photos === 1 ? 'Use Original (1)' : `Use Originals (${photos})`
    : `Leave Out (${photos})`,

  /** Under the band after a run: how many of the shown results a remembered choice made. */
  bandUsed: (choice: RememberChoice, photos: number) => choice === 'keep-size'
    ? `Remembered: ${countNoun(photos, 'small photo')} kept ${photos === 1 ? 'its' : 'their'} own size.`
    : `Remembered: ${countNoun(photos, 'small photo')} got a smaller result.`,
  /** While the drafts are being made. It counts what is left to make, never how far along. */
  bandMaking: (drafts: number) => `Your usual choice: making ${countNoun(drafts, 'draft')}…`,
  bandShow: (photos: number) => photos === 1 ? 'Show It' : `Show the ${photos}`,
  showAll: 'Show All',
  /** Asked once the person has changed two or more of the photos the choice was used on. */
  bandChanged: (changed: number) => `You changed ${countNoun(changed, 'photo')} this was used on. Forget it?`,
  notNow: 'Not Now',

  /** The Details section; drawn in capitals by its class. */
  rememberedHeading: 'Remembered',
  /** The name the page gives the section's seat while it loads or fails to. */
  rememberedRegion: 'Remembered',
  listChoice: LIST_CHOICE,
  listUsed,
  listRow: (choice: RememberChoice, usedOn: number) => `${LIST_CHOICE[choice]} · ${listUsed(usedOn)}`,
  show: 'Show',
});
