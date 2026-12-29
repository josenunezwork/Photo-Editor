/** What a person reads of a job in steps. Models write for each other in the states; here it becomes one plain line for each step. */
import type { ChainEnd } from '@/lib/automation/askChain/conductor';
import type { State } from '@/lib/automation/askChain/types';
import { priceInCents } from '@/lib/automation/generalImage/money';
import { APP_NAME } from '@/lib/brand';

const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`);

export const CHAIN_COPY = {
  region: 'Do this in steps', photoAlt: 'Your photo', quote: (words: string) => `“${words}”`,
  price: (canPaint: boolean) => `Usually about 10 to 20 cents, at most about 50. The photo goes to Anthropic${canPaint ? ' and to Google' : ''}.`,
  goes: (canPaint: boolean) => `Anthropic gets your words, the photo made small, and close views of the places that change.${canPaint ? ' Google gets your words and the whole photo, up to 2,048 pixels, or a part of it, to draw on. Only what you asked for is taken from that; the rest of your photo stays as it is.' : ''} Nothing is sent before you press Send.`,
  send: 'Send', dont: 'Don’t send', goOn: 'Go On', drop: 'Drop', keep: 'Keep', before: 'Before', stop: 'Stop', undo: 'Undo', answer: 'Your answer',
  underWay: `This was under way when ${APP_NAME} closed. It goes on where it was, and what was answered before is not paid again.`,
  otherPhoto: 'The photo is not as it was when this began, so it starts anew. Nothing was sent.',
  unread: 'The photo could not be read. Nothing was sent. Try again.',
  steps: 'Steps', reading: 'Reading the photo', thinking: 'Thinking about the next step', soFar: (seconds: number, usd: number) => `${Math.floor(seconds / 60).toString()}:${(seconds % 60).toString().padStart(2, '0')}, ${priceInCents(usd * 1e6, 'about')} so far`,
  cost: (usd: number) => `It cost ${priceInCents(usd * 1e6, 'about')}.`,
  done: 'Look at it on the photo before you keep it.', notRight: 'It is not right yet. This is still wrong:', unseen: 'It is not finished, and nobody has looked at it yet.', noPicture: 'Nothing was made, and the photo is as it was.',
  stopped: 'Stopped. This is how far it came.', broke: 'Something went wrong in the middle.',
  painted: 'An image model painted a part of this. It can look right and be made up, so look at that part closely.',
  differs: 'On the canvas it looks a little different from the picture that was checked. Look at it closely.',
  changed: 'The photo was changed meanwhile, so this cannot be kept on it. Undo that change to see it again.',
  layers: (names: readonly string[]) => `${names.length === 1 ? 'One new layer' : `${names.length.toString()} new layers`} over your photo: ${names.join(', ')}.`,
  kept: 'Kept.', undone: 'Undone.',
  live: {
    who: 'Claude', place: 'This place', cuts: (thing: string) => `Cutting out ${thing}`, outlines: (thing: string) => `Drawing around ${thing}`, fills: 'Filling the place with the ground around it',
    paints: 'An image model paints this place anew', draws: 'An image model draws the change, and only what you asked for is kept', puts: 'Putting it together',
    looks: { mask: 'Looking whether the cut-out is right', changes: 'Looking which changes you asked for', result: 'Comparing it with your photo', hunt: 'Hunting for faults in the close-ups' },
    failed: 'That did not work. Trying another way.', wrong: (what: string) => `Not right yet: ${what}`,
  },
  draft: {
    title: 'Ask: Done in Steps', shown: 'The result is shown on the photo', changed: 'The photo was changed meanwhile, so this cannot be kept on it. Undo that change to see it again.',
    failed: 'The result could not be shown on the photo.', occupied: 'Turn off Before/After to see the result.',
    masked: 'The result has another size than the photo, and a mask in this photo cannot follow. Merge the photo’s layers, then ask again.',
  },
} as const;

/** A line for a state; null for the photo as it was given. Kinds of steps that are not known here are told by what they made. */
export function stepWords(state: State): string | null {
  if (state.parent === null) return null;
  const piece = state.shows === null ? undefined : state.pictures.get(state.shows)?.stack.at(-1);
  if (piece) {
    if (state.did.startsWith('draw')) return `Had this drawn, and kept only what was asked for: ${piece.name}`;
    if (state.did.startsWith('program')) { const names = [...new Set((state.pictures.get(state.shows!)?.stack ?? []).filter(({ gone, name, source }) => !gone && !source && !/shadow/iu.test(name)).map(({ name }) => name))]; return names.length ? `Put together: ${list(names.slice(0, 6))}${names.length > 6 ? ` and ${(names.length - 6).toString()} more` : ''}` : 'Put it together'; }
    const things = /^Without (?<names>.+)$/u.exec(piece.name)?.groups?.names?.split(', ') ?? [], named = things.filter((name) => name !== 'bits');
    if (piece.origin === 'painted') return named.length ? `Had the place of ${list(named)} painted anew` : 'Had a place painted anew';
    if (piece.origin === 'filled') return things.length ? `Took out ${list([...named, ...(things.length > named.length ? ['small bits'] : [])])} and filled the place` : 'Filled a place';
    return piece.name;
  }
  const mask = [...state.masks.values()].at(-1);
  if (!mask) return state.note || null;
  const isCut = state.did.startsWith('cutout');
  if (mask.seen !== 'right') return `Tried to ${isCut ? 'cut out' : 'draw around'} ${mask.of}, not right yet`;
  return `${isCut ? 'Cut out' : 'Drew around'} ${mask.of}`;
}

/** Without line numbers and places: those are for the model that mends it. */
export const wrongWords = ({ wrong }: Pick<ChainEnd, 'wrong'>): string[] => [...new Set(wrong.map((one) => {
  const plain = one.replace(/^(?:Line \d+ is not true yet|The person would send it back): /u, '').replace(/, at \[[\d, ]+\]$/u, '').trim();
  return plain ? `${plain[0]!.toUpperCase()}${plain.slice(1)}` : 'Nobody could tell whether it is right.';
}))];

/** It ended before anybody judged what is there. */
export const isUnseen = ({ wrong }: ChainEnd): boolean => wrong.length === 1 && wrong[0]!.startsWith('Nobody has looked');

/** The words of the end. What the models say of a job that did not come out is only told where it is meant for the person. */
export function endWords({ did, picture, say }: ChainEnd): string {
  if (did === 'done' || did === 'stop' || did === 'ask') return say;
  if (did === 'paused') return `${say} What was done is kept, and you can go on later.`;
  if (did === 'stopped') return picture ? CHAIN_COPY.stopped : 'Stopped.';
  return 'It did not come out right within its limits.';
}
