import type { AskPlan, AskRoadRun, AskSends } from '@/lib/automation/askFace/askFace';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { countNoun } from '@/lib/shell/copyFormat';

export const ASK_FACE_COPY = {
  partlyHere: 'This Mac can do only a part of this by itself, so all of it goes to Ask.', name: 'Ask', byHand: 'Edit by Hand', wish: 'What should happen?', ask: 'Ask', close: 'Close', files: 'Files…', someFiles: (count: number) => countNoun(count, 'File'), photo: 'This Photo',
  /** In one line: the way and its price, then who gets what. */ line: ({ pays, short }: Pick<AskSends, 'pays' | 'short'>) => (pays === undefined ? short(true) : `${pays}. ${short(true)}`), looking: 'Looking at what you have', nobody: 'This needs Claude. Sign in to your Claude plan or add a Claude API key: Preferences, Power, “How Ask runs”. Ask beside the photo works without it.', showSent: 'See What Is Sent', withoutImage: (name: string) => `Leave ${name} out`, older: 'Your Buttons and Programs', pictures: 'Send the small pictures, too',
  back: 'Back', send: 'Send', stop: 'Stop', keep: 'Keep', keepAnyway: 'Keep Anyway', before: 'Before', now: 'Now', still: 'Still wrong? Say what', answer: 'Your answer',
  /** Goes with “Fix This” to the writer. */
  at: ({ height, left, top, width }: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }) => `It lies at [${[left, top, left + width, top + height].map(Math.round).join(', ')}] of the photo's own pixels.`,
  fine: 'Looks Fine', mend: 'Fix It',
  /** After “Fix It” on the open photo. */
  mendGoes: ({ costs, goes: { hasPictures, to }, isPlaced, usd }: { readonly goes: AskRoadRun['stillGoes']; /** The doubt has a place, and that goes too. */ readonly isPlaced: boolean; /** The way and the most it can cost. */ readonly costs?: string | undefined; readonly usd?: number | undefined }) => [`sends your words${isPlaced ? ' and this place' : ''} again${hasPictures ? ', with small pictures and close views of the whole photo and of the result,' : ''} to ${to}${usd && !costs?.includes(moneyText(usd)) ? `, about ${moneyText(usd)}` : ''}.`, costs === undefined ? '' : `${costs}.`].filter(Boolean).join(' '),
  /** Beside Keep: what it does not take. */ waitForYou: (count: number) => (count === 1 ? '1 waits for you' : `${String(count)} wait for you`), toLookAt: (count: number) => (count === 1 ? 'One place to look at.' : `${String(count)} places to look at.`), sayMore: 'Say More', details: 'Details', leaveOut: 'Leave Out', takeBack: 'Take It Back In', leave: (name: string) => `Leave “${name}” as it is`, stays: (name: string) => `${name}: this stays as it is.`,
  /** Empty when nothing was paid. */
  paid: ({ guessUsd, spentUsd }: { readonly spentUsd: number; readonly guessUsd: number }) => [spentUsd > 0 ? `Paid so far: ${moneyText(spentUsd)}.` : '', guessUsd > 0 ? `Perhaps ${moneyText(guessUsd)}${spentUsd > 0 ? ' more' : ''}: no answer said what a picture cost.` : ''].filter(Boolean).join(' '),
  goesAlong: 'These words are sent like the first ones, with small pictures and close views of the result.', goOnGoes: 'Go On sends your words again, with what was made so far and with small pictures and close views of it.', leaveGoes: (to: string) => `When you leave something out, it is sent to ${to} again.`, answerGoes: 'Your answer is sent like the first words, with the same pictures.',
  keepIn: (count: number) => (count === 1 ? 'Keep' : `Keep All ${String(count)}`),
  save: (count: number) => (count === 1 ? 'Save 1 File' : `Save ${String(count)} Files`), saved: (count: number) => `${countNoun(count, 'file')} saved in Downloads.`, look: (count: number) => (count === 1 ? 'Please look at this one before you save' : `Please look at these ${String(count)} before you save`),
  more: 'More', notFinished: 'Not finished yet', onTheWay: 'How it looks so far, not finished yet',
  stillChecked: 'Still being checked.', stopCheck: 'Stops the check. What you see stays.',
  bring: 'Show the Result', bringSays: 'Brings what was made. This costs nothing.', /** `kept`: null where a Keep broke off and nobody can say how many. */ notKept: ({ kept, left }: { readonly kept: number | null; readonly left: number }) => (kept === null ? 'Not all of this is kept yet.' : kept === 0 ? 'Nothing is kept yet.' : `${kept === 1 ? '1 is kept and stays' : `${String(kept)} are kept and stay`}.${left === 0 ? '' : ` ${left === 1 ? '1 is' : `${String(left)} are`} not kept yet.`}`), throwAway: 'Discard', lostForEarlier: 'Earlier Ask begins anew with your words, and what is not kept goes.', throwAwayForEarlier: 'Discard and Use Earlier Ask', doAll: (count: number) => `Do All ${String(count)}`, again: 'Try Again', goOn: 'Go On', goOnWords: 'Go on from there until all that I asked for is done.', earlier: 'Use Earlier Ask', earlierSays: 'Puts your words into Ask beside the photo. Nothing is sent before you send them there.', boxFull: 'Ask beside the photo has other words in its box. Send or clear them first.', program: 'Show the Program', kept: 'done', tile: { waiting: 'waiting', read: 'in hand', made: 'done' }, yourFiles: 'Your files',
  notChanged: 'Not changed', untouched: (count: number) => (count === 1 ? 'Nothing was done with this one' : `Nothing was done with these ${String(count)}`), changed: (count: number) => `Done: ${String(count)}`, okay: 'Done',
  didNothing: 'Nothing had to be changed.',
} as const;

/** Stands in what an image service gets, between what and the words for it. */
export const WITH_WORDS = ', with these words: “';
/** The same as `priceLine`, in two parts: `told`, who gets what and for how much, which never leaves the sight of the button that sends; and the words for the pictures, which may be long. */
export function priceParts(plan: AskPlan): { readonly told: string; readonly words: string } {
  const words: string[] = [], told = plan.gets.split('\n').map((line) => {
    const from = line.indexOf(WITH_WORDS), to = line.lastIndexOf('”');
    if (from < 0 || to < from) return line;
    words.push(line.slice(from + WITH_WORDS.length - 1, to + 1));
    return `${line.slice(0, from)}.${line.slice(to + 1)}`;
  });
  return { told: priceLine({ ...plan, gets: told.join('\n') }), words: words.length === 0 ? '' : `With these words: ${words.join('\n')}` };
}
/** “About 12 cents. Ask begins no picture that takes this past 50 cents. Google gets the photo.” No image model takes a limit for a single picture, so none is promised. */
export function priceLine({ aboutUsd, gets, mostUsd, price: said }: AskPlan): string {
  const price = said ?? (mostUsd <= 0 ? '' : `About ${moneyText(aboutUsd)}. Ask begins no picture that takes this past ${moneyText(mostUsd)}.`);
  return [price, gets].filter(Boolean).join(' ');
}
