import { countNoun } from '@/lib/shell/copyFormat';

/** By trial: 14 sets of 12 photos and one of 60. */
export const centsFor = (photos: number): number => Math.max(1, Math.round(0.7 + photos * 0.06));
const cents = (usd: number): string => (usd < 0.001 ? 'nothing' : usd < 0.01 ? 'less than 1 cent' : countNoun(Math.round(usd * 100), 'cent'));
const minutes = (photos: number): string => (photos <= 20 ? 'one or two minutes' : `about ${Math.max(3, Math.round(photos / 18)).toString()} minutes`);

export const SET_RUN_COPY = {
  region: 'One look for the set',
  title: (photos: number, project: string) => `One look for ${countNoun(photos, 'photo')} of ${project}`,
  goes: 'Your words and small pictures of these photos and of the results go to your own Claude account. The photos themselves stay on this Mac, and so do their names.',
  price: (photos: number) => `It uses about as much of your Claude plan as ${countNoun(centsFor(photos), 'cent')}, and takes ${minutes(photos)}.`,
  again: 'This set was begun before. It goes on where it was: what Claude has answered is not asked again.',
  leftOut: (count: number) => `${countNoun(count, 'photo')} ${count === 1 ? 'has' : 'have'} changes that are not saved yet, and ${count === 1 ? 'is' : 'are'} left out.`,
  send: 'Send', dont: 'Don’t Send', stop: 'Stop', goOn: 'Go On', drop: 'Discard',
  tooMany: (most: number) => `One look works for up to ${countNoun(most, 'photo')} at a time. Select fewer on the grid, then say it again.`,
  tooFew: 'One look needs at least two photos.',
  steps: { start: 'Cutting out the products', cut: (done: number, of: number) => `Cutting out the products: ${done.toString()} of ${of.toString()}`, sorted: (fit: number) => `${countNoun(fit, 'photo')} ${fit === 1 ? 'fits' : 'fit'}. Claude is working out the look`, made: (done: number, of: number) => `Making ${done.toString()} of ${of.toString()}`, look: 'Claude is looking at every result', again: 'Mending what is not right yet' },
  stopped: 'Stopped. What is done stays, and is neither asked nor paid again.',
  elsewhere: 'Another window is making this set. When it is done, go on here: what it asked is not asked again.',
  tooMuch: 'It took more of your Claude plan than was said here, so it was stopped.',
  noRoom: 'There is no room left on this Mac for the results. Free some space, then go on: nothing is asked twice.',
  noModel: 'The model that cuts products out is not on this Mac yet. Cut out one photo in the editor: it asks there before it fetches it. Then go on here. Nothing was sent.',
  broke: 'It could not go on.',
  spent: (usd: number) => `Used so far: ${cents(usd)}.`,
  onGrid: 'The photos to look at come first on the grid.',
  first: 'This set is still on the grid. Keep or discard it first, then say that again.',
  label: 'One look', check: 'Needs a look', alone: 'Left as it was',
  kept: (count: number) => `${countNoun(count, 'photo')} kept.`,
  keptOf: (count: number, of: number) => `Kept ${count.toString()} of ${countNoun(of, 'photo')}.`,
  isOpen: 'Not kept: the photo is open in another window.', changed: 'Not kept: the photo was changed since.', unsaved: 'Not kept: the photo has changes that are not saved.', failed: 'Not kept: it could not be saved.',
} as const;
