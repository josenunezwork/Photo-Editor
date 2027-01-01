import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import { setPrice } from '@/lib/automation/askSet/setPrice';
import type { SideBySide } from '@/lib/automation/askSet/sideBySide';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { ASK_WAY_COPY } from '@/lib/automation/askWay/askWay';
import { SIGN_IN_COPY, type Pays } from '@/lib/automation/askWay/signIn';
import { countNoun } from '@/lib/shell/copyFormat';

import type { SetWork } from './setRunJob';

/** By trial, with a close look at each cut: a set of 60 photos took 9 cents and one of 20 took 2.5. */
export const centsFor = (photos: number): number => Math.max(1, Math.round(photos * 0.15));
/** Said on the card. No question is sent from five cents below it: what is under way at that moment is still answered. */
export const mostCentsFor = (photos: number, work: SetWork = 'look'): number => (work === 'once' ? onceCents(photos)[1] : centsFor(photos) * 2 + 7);
/** Worked out group by group. About, and at the most: the command line says the same two numbers (askSet/setPrice.ts). */
const onceCents = (photos: number): readonly [number, number] => { const { about, most } = setPrice(photos); return [about, most]; };
/** `cuts`: photos this Mac cuts out at once, each about six a minute; `asks`: questions at once, each photo has about two of six seconds (60 photos took 278 seconds with four questions at once). The slower of the two counts, for they run side by side. */
const minutes = (photos: number, { asks, cuts }: Pick<SideBySide, 'asks' | 'cuts'>): string => (photos <= 20 ? 'one to three minutes' : `about ${Math.max(3, Math.round(2 + Math.max(photos / (6 * cuts), photos * 0.2 / asks))).toString()} minutes`);

/** About, and at the most, where the app can hold it to that. An account that is billed by use, or one the app cannot tell, is called no plan, in the words of the card for one photo. */
const priced = (about: number, most: number, pays: Pays): string => (pays === 'billed' || pays === 'unknown' ? `${SIGN_IN_COPY.pays[pays]} These photos take about ${moneyText(about / 100)}.` : `About ${moneyText(about / 100)} ${pays === 'key' ? 'on your API key, held to' : 'of your Claude plan, never more than'} ${moneyText(most / 100)}.${pays === 'plan' ? ` ${SIGN_IN_COPY.pastPlan}` : ''}`);

export const SET_RUN_COPY = {
  region: 'One look for the set',
  title: (photos: number, project: string) => `One look for ${countNoun(photos, 'photo')} of ${project}`,
  goes: (byKey: boolean) => `Your words, small pictures of these photos and of the results, and enlarged parts of them go to Claude, with ${byKey ? 'your API key' : 'your own sign-in'}. The photos themselves stay on this Mac, and so do their names.${byKey ? '' : ` ${addedBy('claude')!}`}`,
  price: (photos: number, atOnce: Pick<SideBySide, 'asks' | 'cuts'>, pays: Pays) => `${priced(centsFor(photos), mostCentsFor(photos), pays)} It takes ${minutes(photos, atOnce)}.`,
  once: {
    label: 'Same work',
    title: (photos: number, project: string) => `The same work on ${countNoun(photos, 'photo')} of ${project}`,
    goes: (byKey: boolean) => `Your words, small pictures of these photos and of the results, and enlarged parts of them go to Claude, with ${byKey ? 'your API key' : 'your own sign-in'}. The files themselves stay on this Mac, and so do their names.${byKey ? '' : ` ${addedBy('claude')!}`}`,
    price: (photos: number, pays: Pays) => `${priced(...onceCents(photos), pays)} Claude works out what each kind of photo needs, then this Mac makes them: about ${Math.round(2 + photos * 0.2).toString()} minutes.`,
    start: 'Looking at the photos', reads: (done: number, of: number) => `Looking at the photos: ${done.toString()} of ${of.toString()}`, writes: 'Claude is working out what these photos need',
  },
  again: 'This set was begun before. It goes on where it was: what Claude has answered is not asked again.',
  replaces: (words: string) => `An earlier set of this project is not kept yet${words ? `: “${words}”` : ''}. Send discards it. To go on with it, say its words again.`,
  leftOut: (count: number) => `${countNoun(count, 'photo')} ${count === 1 ? 'has' : 'have'} changes that are not saved yet, and ${count === 1 ? 'is' : 'are'} left out.`,
  earlier: 'Use Earlier Ask', /** By key, over the button that goes on. */ left: ASK_WAY_COPY.keyLeft, send: 'Send', back: 'Back', stop: 'Stop', goOn: 'Go On', drop: 'Discard',
  tooMany: (most: number) => `One look works for up to ${countNoun(most, 'photo')} at a time. Select fewer on the grid, then say it again.`,
  tooFew: 'One look needs at least two photos.',
  engineComes: 'Image Engine is starting. This set opens as soon as it is ready. Nothing is sent yet.',
  engineLate: 'Image Engine did not get ready. Nothing was sent. Look at it under Power in Preferences, then say this again.',
  newer: 'You asked for another set before Image Engine was ready. That one opens instead.',
  otherPage: 'You went to another project before Image Engine was ready. Nothing was sent. Say this again here.',
  steps: { start: 'Cutting out the products', cut: (done: number, of: number) => `Cutting out the products: ${done.toString()} of ${of.toString()}`, sorted: (fit: number) => `${countNoun(fit, 'photo')} ${fit === 1 ? 'fits' : 'fit'}. Claude is working out the look`, made: (done: number, of: number) => `Making ${done.toString()} of ${of.toString()}`, look: 'Claude is looking at every result', again: 'Mending what is not right yet' },
  stopped: 'Stopped. What is done stays, and is neither asked nor paid again.',
  elsewhere: 'Another window is making this set. When it is done, go on here: what it asked is not asked again.',
  tooMuch: 'It took as much as was said here before a look was found, so it was stopped. Going on will not help. Discard it, then try fewer photos.',
  noRoom: 'There is no room left on this Mac for the results. Free some space, then go on: nothing is asked twice.',
  noModel: 'The model that cuts products out is not on this Mac yet. Nothing was sent. Go on to fetch it.',
  broke: 'It could not go on.',
  spent: (usd: number) => `Used so far: ${moneyText(usd)}.`,
  onGrid: 'The photos to look at come first on the grid.',
  first: 'This set is still on the grid. Keep or discard it first, then say that again.',
  label: 'One look', check: 'Needs a look', alone: 'Left as it was',
  kept: (count: number) => `${countNoun(count, 'photo')} kept.`,
  keptOf: (count: number, of: number) => `Kept ${count.toString()} of ${countNoun(of, 'photo')}.`,
  takenOut: (count: number) => `${countNoun(count, 'new photo')} taken out again.`, stayed: (count: number) => `${countNoun(count, 'new photo')} changed since and stayed.`,
  isOpen: 'Not kept: the photo is open in another window.', changed: 'Not kept: the photo was changed since.', unsaved: 'Not kept: the photo has changes that are not saved.', failed: 'Not kept: it could not be saved.',
} as const;
export const titleOf = (work: SetWork): typeof SET_RUN_COPY.title => (work === 'once' ? SET_RUN_COPY.once.title : SET_RUN_COPY.title);
