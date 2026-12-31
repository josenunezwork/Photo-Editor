/** Words and pictures that go where a person says, by a thing: `{at: {under: found[1]}}` (photoChain.ts, `write` and `add` under front 4). */
import { NoRoom, type Near, type Rooms } from './lettering/place';
import type { BesidePlace } from './lineFront';
import { isHow } from './lineGiven';

const SIDES = ['under', 'above', 'beside', 'on'] as const satisfies readonly Near['side'][], /** Of words alone: large, and the thing stands before them. */ BEHIND = 'behind';
export type Side = Near['side'] | typeof BEHIND;
const LIKE = '{at: {under: found[1]}}, or above, beside, on, with a number, a place, a line or a mask, and {under: true} for what the line is for', LIKE_BEHIND = '; {behind: true} sets words large behind it';

/** The one side that is named, and where; null for a corner word, shares or nothing. */
export function besideOf<L>(at: unknown, called: 'text'): { readonly side: Side; readonly where: BesidePlace<L> } | null;
export function besideOf<L>(at: unknown, called: 'place'): { readonly side: Near['side']; readonly where: BesidePlace<L> } | null;
export function besideOf<L>(at: unknown, called: 'place' | 'text'): { readonly side: Side; readonly where: BesidePlace<L> } | null {
  if (!isHow(at)) return null;
  const named = Object.entries(at).filter(([, where]) => where !== undefined), [one] = named;
  if (named.length !== 1 || !([...SIDES, ...(called === 'text' ? [BEHIND] : [])] as readonly string[]).includes(one![0]) || one![1] === false || one![1] === null) throw new Error(`${called}: at takes one side: ${LIKE}${called === 'text' ? LIKE_BEHIND : ''}.`);
  return { side: one![0] as Side, where: one![1] as BesidePlace<L> };
}

const ROOMS = { under: 'under', above: 'above', left: 'beside', right: 'beside' } as const satisfies Record<keyof Rooms, Near['side']>;
/** The refusal in the writer's own pixels: how much room there is, and where there would be enough. `by`: how many pixels of the picture one of those is. */
export function noRoomFor(error: unknown, what: string, thing: string, by: number): unknown {
  if (!(error instanceof NoRoom)) return error;
  const { needs, rooms, side } = error, told = (pixels: number): string => Math.floor(pixels / by).toString(), need = Math.ceil(needs / by).toString();
  const here = side === 'on' ? `“${thing}” itself is too small` : `${side === 'beside' ? `${told(Math.max(rooms.left, rooms.right))} pixels are` : `${told(rooms[side])} pixels are`} free there`;
  const other = [...new Set((Object.keys(ROOMS) as (keyof Rooms)[]).filter((one) => ROOMS[one] !== side && rooms[one] > needs * 1.1).map((one) => ROOMS[one]))];
  return new Error(`There is no room ${side} ${thing} for ${what}: ${here}, and ${need} are needed. ${other.length ? `There is room ${other.join(' and ')} it: {at: {${other[0]!}: …}}.` : 'There is none on another side either.'} Or make some first: photo.fit('story') or another shape with more ground, or a smaller thing.`, { cause: error });
}
