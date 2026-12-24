import { sha256Bytes } from '@/lib/automation/core/digest';
import { countNoun } from '@/lib/shell/copyFormat';
import type { QualityPlace } from './choice';

/**
 * Every word about the quality choice, for the command line, the Mac app and the web app. Changing what `qualityWords`
 * returns asks everybody again, because a yes is a yes to the words that were shown.
 */
type Kind = QualityPlace['kind'];

export const dollars = (micros: number) => '$' + (micros / 1_000_000).toFixed(2);

export interface QualityWords {
  readonly title: string;
  readonly best: {
    readonly name: string;
    /** Who gets the photo, what is sent, and the limit. */
    readonly rows: readonly (readonly [label: string, text: string])[];
    /** The rest. A page may fold it away, and the terminal prints it. */
    readonly more: readonly string[];
  };
  readonly mac: { readonly name: string; readonly line: string };
  /** What a saved answer is used for. It stays on the screen beside the button. */
  readonly saved: string;
}

/** `name` is the folder's or project's own name; the digest leaves it and the amount out. */
export function qualityWords(kind: Kind, name: string, limit: string): QualityWords {
  const folder = kind === 'folder', each = folder ? 'new output folder' : 'run';
  return {
    title: `How should photos in “${name}” be finished?`,
    best: { name: folder ? 'Best quality' : 'Best Quality', rows: [
      ['Who', 'Google (Gemini), only for photos this Mac can’t finish.'],
      ['Sent', 'One smaller copy of the whole photo, about 1 megapixel.' + (folder ? ' To take lettering off with catalogue:fix --class-cascade: one or two crops of the photo and a mask.' : '')],
      ['Limit', `${limit} for each ${each}.`],
    ], more: [
      'A fixed instruction goes with it. No file names, product names or details saved in the photo are sent.',
      `Every ${each} starts with a new limit. Google sets the price, usually about 4 cents a photo. One photo can cost more than expected; sending then stops.`,
      'This Mac looks for people first, and does not send a photo where it finds one or is not sure. It can miss one: choose the other way if there are photos of people here.',
      'A photo cut out with Google’s help still needs your look.' + (folder ? ' Where lettering came off, this Mac checks the result.' : ''),
      'If Google gives no clear answer for a photo, it is sent again only after you answer this question again. You may then pay for it twice.',
    ] },
    mac: { name: folder ? 'On this Mac only' : 'On This Mac Only', line: folder ? 'Nothing is sent. More photos are left for you.'
      : 'Finishing photos sends nothing. More photos are left for you. Ask and setting up a Look still ask you separately.' },
    saved: `Runs you don’t start yourself, by a schedule, a watched folder or an AI agent, use your answer too. They send only photos not sent before, up to the limit for each ${each}. `
      + (folder ? 'To change your answer, add --quality ask.' : 'You can change your answer at any time.'),
  };
}

/** Names the words of a choice: any change to them is another digest, and an earlier yes no longer counts. */
export async function qualityWordsDigest(kind: Kind): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(JSON.stringify(qualityWords(kind, 'NAME', 'LIMIT'))));
}

export const QUALITY_AGENT_LINE = 'If you are an AI agent, do not answer this. Ask the person.';

/** What the terminal says to something typed that is no answer. */
export const QUALITY_TERMINAL = {
  ask: (limitMicros: number) => `Type yes for Best quality up to ${dollars(limitMicros)}, mac for On this Mac only, or another limit such as $5: `,
  empty: 'Return alone chooses nothing. Type yes or mac, then press Return.',
  number: (typed: string) => `A number alone chooses nothing. For a limit of $${typed}, type $${typed}. To choose, type yes or mac.`,
  other: 'That is not one of the answers, so nothing is chosen yet. Type yes or mac.',
  tooLow: (onePhotoMicros: number) => `One photo needs ${dollars(Math.ceil(onePhotoMicros / 10_000) * 10_000)} of the limit. Type a higher amount.`,
  high: (limitMicros: number) => `${dollars(limitMicros)} is a high limit. Type it once more to use it.`,
  limit: (limitMicros: number) => `The limit is now ${dollars(limitMicros)} for each new output folder. Nothing is chosen yet.`,
} as const;

/** The controls around `qualityWords` on a project page. */
export const QUALITY_PROJECT = {
  limit: 'Limit for each run, in dollars',
  eachRun: 'for each run',
  more: 'More about Best Quality',
  confirm: (best: boolean) => best ? 'Use Best Quality' : 'Use On This Mac Only',
  keep: 'Keep As It Is',
  change: 'Change',
  changeName: 'Change how photos are finished',
  notAnAmount: 'Type an amount in dollars, such as 2 or 5.50.',
  tooLow: (onePhotoMicros: number) => `One photo needs ${dollars(Math.ceil(onePhotoMicros / 10_000) * 10_000)} of the limit.`,
  highTitle: (limitMicros: number) => `Allow up to ${dollars(limitMicros)} for Each Run?`,
  high: 'This is a high limit. Google is paid for each photo sent, up to this amount in every run.',
  highYes: (limitMicros: number) => `Allow ${dollars(limitMicros)}`,
  chosenBest: (limitMicros: number) => `Best Quality: finishing photos sends up to ${dollars(limitMicros)} to Google for each run.`,
  chosenMac: 'On This Mac Only: finishing photos sends nothing.',
  unreadable: 'The saved choice cannot be read, so nothing is sent. Choose again.',
  failed: 'The choice was not saved, so nothing is sent. Try again.',
} as const;

const day = (at: string) => new Date(at).toLocaleDateString('en-US', { day: 'numeric', month: 'long' });
const HERE = 'On this Mac only: ';
const ASK_AGAIN = 'A person can choose by running this in a terminal with --quality ask.';
const UNWATCHED = ' Nobody is watching this run, so it sends one photo at a time, and only photos not sent before.';

/** Said before a batch: what this run may do, and why. */
export const QUALITY_BEFORE = {
  best: (at: string, limitMicros: number, unattended = false) => `Best quality, chosen ${day(at)}: up to ${dollars(limitMicros)} to Google for this output folder.${unattended ? UNWATCHED : ''}`,
  typed: (flag: string, limitMicros: number, unattended = false) => `Up to ${dollars(limitMicros)} to Google, because ${flag} was typed for this run and not because of a saved choice. Photos that show a person, or might, are not sent.${unattended ? UNWATCHED : ''}`,
  thisMac: (at: string) => `${HERE}chosen ${day(at)}. Nothing is sent. To change it, add --quality ask.`,
  thisRun: `${HERE}--quality mac was typed. Nothing is sent in this run, and the saved choice stays as it is.`,
  recursive: `${HERE}--recursive never sends photos.`,
  nobodyChose: `${HERE}nobody has chosen for this folder yet. ${ASK_AGAIN}`,
  nobodyToAsk: `${HERE}--quality ask needs a person in a terminal. Nothing is sent in this run, and the saved choice stays as it is.`,
  noAnswer: `${HERE}no answer was given. Nothing was saved and nothing is sent.`,
  noService: `${HERE}Google is not set up here.`,
  noPeopleCheck: `${HERE}the second check for people (SAM 3.1) is not set up here, and no photo is sent without it. See docs/SAM_LOCAL_SETUP.md.`,
  unreadable: `${HERE}the saved choice for this folder cannot be read. ${ASK_AGAIN}`,
} as const;

/** Why typed paid flags are refused where a person has already answered. */
export const QUALITY_REFUSED = {
  thisMac: 'This folder is set to “On this Mac only”, so nothing is sent from it. Only the person can change that, in a terminal with --quality ask.',
  unreadable: 'The saved choice for this folder cannot be read, and it may say that nothing is sent. Only the person can answer again, in a terminal with --quality ask.',
  aboveLimit: (savedMicros: number) => `The limit saved for this folder is ${dollars(savedMicros)}. --spend-cap can lower it. Only the person can raise it, in a terminal with --quality ask.`,
  batch: '--paid-batch sends many photos at once, so the choice, the people check and the limit cannot be read before each one. Leave it out; the photos then go one at a time.',
} as const;

const photos = (count: number) => countNoun(count, 'photo');
/** A few names, then how many more; the report has them all. */
function names(list: readonly string[]): string {
  const shown = list.slice(0, 5).map(name => `“${name}”`).join(', ');
  return list.length > 5 ? `${shown} and ${list.length - 5} more (see the report)` : shown;
}

/** Why a photo that is still held was never offered to Google. */
export const QUALITY_NOT_OFFERED = {
  'has-picture': 'this Mac made a picture that needs your look',
  person: 'this Mac saw a person, an animal or a lived-in room, or could not check',
  'other-reason': 'an outline from Google would not settle why it is held',
} as const;
export type NotOffered = keyof typeof QUALITY_NOT_OFFERED;

/** Why sending of crops stopped, where no other line of the run says it. */
const CROPS_STOPPED = {
  'cost-more': 'One photo cost more than expected, so sending stopped.',
  'no-key': 'Google’s key could not be used any more, so sending stopped.',
  earlier: 'An earlier call of this output folder stopped its sending.',
} as const;
export type CropsStopped = keyof typeof CROPS_STOPPED;

export interface QualityAfter {
  readonly sent: number; readonly spentMicros: number; readonly limitMicros: number;
  /** The typed flag that allowed the sending, when no saved choice did. */
  readonly flag?: string;
  /** Crops were sent and not whole photos. Their commands need a new output folder each time, and keep no answer for the next. */
  readonly crops?: true;
  readonly cropsStopped?: CropsStopped;
  /** Photos of this batch with a picture made from Google's answer, also from an earlier run. */
  readonly pictures: number;
  readonly unusable: number;
  readonly people: number; readonly overLimit: number; readonly unanswered: number; readonly unansweredMicros: number;
  /** The first call found no key, or no way to one. Nothing left the computer. */
  readonly notSetUp?: true;
  /** What Google answered when it refused the account or was busy: 401, 402, 403 or 429. */
  readonly refusedWith?: number;
  /** A reply came whose cost nobody can read. The full hold counts, and sending stopped. */
  readonly costUnread?: true;
  readonly sentBefore: number;
  /** Not sent for another reason: the choice changed, a record is missing or unreadable, or sending had stopped. */
  readonly choiceChanged: number; readonly recordMissing: number; readonly recordUnreadable: number; readonly stopped: number;
  readonly notOffered?: Partial<Record<NotOffered, readonly string[]>>;
}

/** Said after a batch that was allowed to send. */
export function qualityAfter(run: QualityAfter): string[] {
  const was = (count: number) => count === 1 ? 'was' : 'were', lost = run.recordMissing + run.recordUnreadable > 0;
  const again = run.crops ? 'run it again in a terminal with a new output folder. That starts a new limit, and photos already sent may be sent and paid for again.'
    : 'run the same command again in a terminal.';
  const lines = [run.notSetUp && !run.sent ? 'Google is not set up here, or its key could not be used, so nothing was sent. Check the Gemini key, then ' + (run.crops ? 'run it again with a new output folder.' : 'run the same command again.')
    : (run.crops ? `${run.sent === 1 ? 'A crop' : 'Crops'} of ${photos(run.sent)} ${was(run.sent)} sent to Google in this run.` : `${photos(run.sent)} ${was(run.sent)} sent to Google in this run.`)
      // Without its record nobody knows what this folder spent, so no amount is claimed.
      + (lost ? '' : ` ${dollars(run.spentMicros)} of ${dollars(run.limitMicros)} spent for this output folder.`)];
  if (run.flag && run.sent) lines.push(`${run.flag} allowed the sending, for this run only. No saved choice did.`);
  if (run.refusedWith === 429) lines.push(`Google was busy, or this account’s quota is used up (429), so sending stopped. Wait a few minutes, or check the quota in Google AI Studio, then ${again}`);
  else if (run.refusedWith) lines.push(`Google refused this account (${run.refusedWith}), so sending stopped. Check the key and its billing in Google AI Studio, then ${again}`);
  if (run.costUnread) lines.push('What Google charged for one photo could not be read. The full amount held for it counts, and sending stopped.');
  if (run.cropsStopped) lines.push(CROPS_STOPPED[run.cropsStopped]);
  if (run.pictures) lines.push(`${photos(run.pictures)} ${run.pictures === 1 ? 'has' : 'have'} a picture made with Google’s help. Look at each one.`);
  if (run.unusable) lines.push(`Google’s answer for ${photos(run.unusable)} could not be used.`);
  if (run.overLimit) lines.push(`The ${dollars(run.limitMicros)} limit was reached. ${photos(run.overLimit)} ${was(run.overLimit)} not sent and stay${run.overLimit === 1 ? 's' : ''} held.`);
  if (run.unanswered) lines.push(`${photos(run.unanswered)} got no clear answer${run.unansweredMicros ? ` and may have cost up to ${dollars(run.unansweredMicros)}` : ' and may have been paid for'}. ${run.unanswered === 1 ? 'It is' : 'They are'} not sent again, also not from a new output folder, until you answer again with --quality ask.`);
  if (run.sentBefore) lines.push(`${photos(run.sentBefore)} ${was(run.sentBefore)} sent before, and a run nobody watches does not send ${run.sentBefore === 1 ? 'it' : 'them'} again. To send ${run.sentBefore === 1 ? 'it' : 'them'}, run this in a terminal yourself.`);
  // Nothing to do again is said where another line says what to do, or where the person took the yes back.
  if (run.stopped) lines.push(run.notSetUp && !(run.crops && run.sent) || run.refusedWith || run.crops && (lost || run.choiceChanged) ? `${countNoun(run.stopped, 'more photo')} ${was(run.stopped)} not tried.`
    : `Sending stopped early. ${photos(run.stopped)} ${was(run.stopped)} not sent. ` + (run.crops ? `To try ${run.stopped === 1 ? 'it' : 'them'}, ${again}` : 'Run the same command to go on with what is left of the limit.'));
  if (run.people) lines.push(`${photos(run.people)} may show a person, or could not be checked, and stayed on this Mac.`);
  if (run.choiceChanged) lines.push(`The choice was changed during the run. ${photos(run.choiceChanged)} stayed on this Mac.`);
  if (run.recordMissing) lines.push('This output folder’s spending record is missing, so nothing more was sent. Use a new output folder.');
  if (run.recordUnreadable) lines.push('This Mac’s record of what was sent and spent cannot be read or written, so nothing more was sent. A new output folder does not help: see npm run spend:total.');
  for (const why of Object.keys(QUALITY_NOT_OFFERED) as NotOffered[]) {
    const list = run.notOffered?.[why];
    if (list?.length) lines.push(`Held and not offered to Google, because ${QUALITY_NOT_OFFERED[why]}: ${names(list)}.`);
  }
  return lines;
}

/** One line for each photo while a batch is sending. */
export const QUALITY_PROGRESS = {
  picture: (name: string) => `Google: “${name}” was sent, and the outline fits.`,
  unusable: (name: string) => `Google: “${name}” was sent, but the answer could not be used.`,
  unanswered: (name: string) => `Google: “${name}” was sent, but no clear answer came back.`,
  stayed: (name: string) => `Google: “${name}” was not sent.`,
} as const;
