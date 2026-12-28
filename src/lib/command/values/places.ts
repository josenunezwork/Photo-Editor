/** The places people name in a photo, once for every command: "the upper third", "bottom right corner", "in the middle". */

export type Anchor = 'top-left' | 'top' | 'top-right' | 'left' | 'center' | 'right' | 'bottom-left' | 'bottom' | 'bottom-right';
export interface Place {
  /** In plain words: "top left", "left half", "center". */
  readonly name: string;
  /** As it was said, for a line that quotes it. */
  readonly said: string;
  /** From 0 to 1 across and down the photo. */
  readonly box: Readonly<{ x: number; y: number; w: number; h: number }>;
  readonly anchor: Anchor;
  /** A part with edges of its own ("left half", "corner"); "at the top" is only a direction. */
  readonly isPart: boolean;
}

const SIDE = 'top|upper|bottom|lower|left|right|middle|center|centre';
const plainSide = (side: string): string => ({ upper: 'top', lower: 'bottom', middle: 'center', centre: 'center' })[side] ?? side;
const SHARES: Readonly<Record<string, number>> = { half: 1 / 2, third: 1 / 3, quarter: 1 / 4 };
const PART = new RegExp(`\\b(?:the )?(${SIDE})(?:[- ]hand|most)? (half|third|quarter)(?: of (?:the |my |this )?(?:photo|picture|image|photograph|pic|frame))?\\b`, 'u');
const CORNER = /\b(?:the )?(?:very )?(?:(top|upper|bottom|lower)[- ]+(?:hand )?(left|right)|(left|right)[- ](?:hand )?(top|upper|bottom|lower)|(?:down|up) (?:in |at )?the (left|right))(?:[- ]hand)?(?: (?:corner|part|side|edge))?\b/u;
/** Two photos side by side: "the bottom of the left photo" lies in that half, not in the middle between them. */
const END_OF_HALF = /\b(?:the )?(?:very )?(top|upper|bottom|lower)(?: (?:edge|part|side))? of the (left|right)(?:[- ]hand)? (?:photo|picture|image|one|half|side|part)\b/u;
const MIDDLE_OF = /\b(?:the )?(?:middle|center|centre) (?:of|at) the (top|upper|bottom|lower|left|right)(?: (?:edge|side|border|part))?\b|\b(?:the )?(top|upper|bottom|lower) (?:middle|center|centre)\b/u;
const TOWARD = new RegExp(`\\b(?:(?:right |down |up |somewhere )?(?:in|at|on|to|into|across|along|near|by|over|under|from) )(?:the )?(?:very |far )?(${SIDE})(?: (?:edge|side|border|part))?\\b(?! (?:corner|of (?:my|her|his)|(?:eye|arm|hand|leg)))|\\b(?:the )?(?:far )?(top|upper|bottom|lower|left|right|middle) (?:edge|side|part|area)\\b`, 'u');

const spot = (across: string, down: string): Anchor => (across === 'center' ? down === 'center' ? 'center' : down : down === 'center' ? across : `${down}-${across}`) as Anchor;
const along = (side: string, share: number, ends: readonly [string, string]): readonly [number, number] => (side === ends[0] ? [0, share] : side === ends[1] ? [1 - share, share] : side === 'center' ? [(1 - share) / 2, share] : [0, 1]);

/** The first place a sentence names; null when it names none. */
export function readPlace(text: string): Place | null {
  const half = END_OF_HALF.exec(text);
  if (half) {
    const down = plainSide(half[1]!), [x, w] = along(half[2]!, 1 / 2, ['left', 'right']), [y, h] = along(down, 1 / 3, ['top', 'bottom']);
    return { name: `${down} ${half[2]!}`, said: half[0], box: { x, y, w, h }, anchor: spot(half[2]!, down), isPart: true };
  }
  const part = PART.exec(text);
  if (part) {
    const side = plainSide(part[1]!), share = SHARES[part[2]!]!;
    const [x, w] = /left|right|center/u.test(side) ? along(side, share, ['left', 'right']) : [0, 1];
    const [y, h] = /top|bottom/u.test(side) ? along(side, share, ['top', 'bottom']) : [0, 1];
    return { name: `${side} ${part[2]!}`, said: part[0], box: { x, y, w, h }, anchor: side as Anchor, isPart: true };
  }
  const middle = MIDDLE_OF.exec(text);
  if (middle) {
    const side = plainSide(middle[1] ?? middle[2]!);
    const [x, w] = along(side === 'left' || side === 'right' ? side : 'center', 1 / 3, ['left', 'right']), [y, h] = along(side === 'top' || side === 'bottom' ? side : 'center', 1 / 3, ['top', 'bottom']);
    return { name: side === 'top' || side === 'bottom' ? `${side} center` : `center ${side}`, said: middle[0], box: { x, y, w, h }, anchor: side as Anchor, isPart: true };
  }
  const corner = CORNER.exec(text);
  if (corner) {
    const across = corner[2] ?? corner[3] ?? corner[5]!, down = plainSide(corner[1] ?? corner[4] ?? (/\bdown\b/u.test(corner[0]) ? 'bottom' : 'top'));
    const [x, w] = along(across, 1 / 3, ['left', 'right']), [y, h] = along(down, 1 / 3, ['top', 'bottom']);
    return { name: `${down} ${across}`, said: corner[0], box: { x, y, w, h }, anchor: spot(across, down), isPart: true };
  }
  const toward = TOWARD.exec(text);
  if (!toward) return null;
  const side = plainSide(toward[1] ?? toward[2]!);
  const [x, w] = along(side === 'top' || side === 'bottom' ? '' : side, 1 / 3, ['left', 'right']), [y, h] = along(side === 'left' || side === 'right' ? '' : side, 1 / 3, ['top', 'bottom']);
  return { name: / side$/u.test(toward[0]) && side !== 'center' ? `${side} side` : side, said: toward[0], box: { x, y, w, h }, anchor: side as Anchor, isPart: /\b(?:edge|side|part|area)\b/u.test(toward[0]) };
}

/** Whole pixels of the photo, never empty. */
export function pixelsOf({ box }: Place, photo: Readonly<{ width: number; height: number }>): Readonly<{ x: number; y: number; width: number; height: number }> {
  const x = Math.round(box.x * photo.width), y = Math.round(box.y * photo.height);
  return { x, y, width: Math.max(1, Math.round((box.x + box.w) * photo.width) - x), height: Math.max(1, Math.round((box.y + box.h) * photo.height) - y) };
}
