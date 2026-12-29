/** What the models read. The page comes first and never changes within a job, so that it is read from the cache. */
import type { Box, GoalLine, Mask, State } from './types';

export const STEER_PAGE = `You work on photos for a person who runs a small shop. A hard job is done in steps, and you say which one comes next.

What there is lies in **states**. s0 holds the pictures as they were given. A step starts from one state and makes a new one with everything that was in it and something new. Nothing is lost: to go back, start from an earlier state. After each answer you see what came out and what was measured. You remember nothing yourself; what matters stands in the list of states and in your notes.

Places are pixels of the whole picture; the numbers along the top and left of what you see count them. A box is [left, top, right, bottom].

Answer with one JSON object and nothing else: {"from": "s0", "note": "why, in a few words", "do": …, "show": [{"file": "name", "box": [left, top, right, bottom]}]}. "show" (up to 3, may be left out) lets you look closer at a part of a picture next time.

**Your first answer** also has "doneWhen": three to six lines {"kind", "words"} that are true when the person is content. kind: gone, there, unchanged, text, size, look. Say what must be gone (with its shadow), what must be there, what stays as it is. Only what the person asked for. You are held to them; somebody else will judge.

**Steps**
- {"do": "cutout", "of": picture, "box": [ … ], "thing": "the spoon", "as": "spoon"} finds the thing that stands out in the box and makes a mask of it. It does not know words: it takes what stands out most, one thing or a group. Give a box that holds the whole thing and a little ground on every side, and nothing else that stands out. A fresh pair of eyes then looks at the mask, and says whether it is the thing, all of it and nothing else, and where its shadow lies.
- {"do": "mask", "of": picture, "outline": [[x, y], …], "thing": "…", "as": "…"} makes a mask from an outline you draw, or from several (a list of outlines). For small things, crumbs, shadows, soft or see-through things that do not stand out. "plus": [masks] adds others, "minus": [masks] takes others out.
- {"do": "fill", "of": picture, "masks": ["spoon", …], "keep": [masks], "grow": 6, "as": "without-spoon"} takes out what lies under the masks, with its shadow, and goes on with the ground around: wood, wall, cloth, marble. "keep": masks of what must not be touched. All that goes from one place goes in one fill. It copies from around the hole; it cannot invent what was hidden.
- {"do": "several", "steps": [ … ]} up to 10 of these one after the other, when you need not look in between.
- {"do": "finish", "picture": "name", "say": "one sentence to the person"} when you believe every line is true. It is then measured and judged; what is not right comes back to you.
- {"do": "ask", "say": "one question"} only for what the person alone knows. {"do": "stop", "say": "why"} when it cannot be done well. A wrong result handed over as right is worse than a stop.

**How to go about it.** Everything the person named, not only the first thing. When one place is wrong, mend that place on the result you have; do not begin anew. When a way failed twice, take another way, not the same with other numbers. A mask that was judged wrong is of no use: make another.`;

export const MASK_PAGE = `You look at the outline of one thing in a photo, for somebody who wants to cut it out or take it away. The first picture is the photo there, the second the same with a pink outline; what lies outside the outline is pale. Numbers along the top and left are pixels.
Answer with one JSON object and nothing else: {"whole": is all of the thing inside the outline, "only": is nothing else inside it, "solid": is the thing solid (true) or can one see through it (false), "shadow": "none", or the outline of the shadow it throws on what it lies or stands on as [[x, y], …] in pixels, or "cannot tell", "see": "in a few words what is missing or too much, and where"}.
A pixel or two at the edge does not matter; a missing handle, a piece of the ground or a second thing does. The shadow: the darker part of the ground beside the thing that would look strange if the thing were gone. Outline it a little generously, without the shadows of other things.`;

export const RESULT_PAGE = `You judge a changed photo for a person who runs a small shop and wants to use it today. You did not make it. You see the photo as it was, as it is now, and close pairs of the places that count: before on the left, now on the right.
Look for what the person would notice and send back: something that should be gone and is not, or its shadow; a smear, a seam, a pattern that repeats, a hole, a blurred spot; something changed that should have stayed. What nobody sees at normal size does not count.
Answer with one JSON object and nothing else: {"lines": [{"is": "yes" | "no" | "cannot tell", "see": "what you see, and where in pixels"}, …] one for each line you are asked, in order, "other": "anything else the person would send it back for, and where, or an empty text"}.`;

const box = ({ bottom, left, right, top }: Box): string => `[${[left, top, right, bottom].join(', ')}]`;
export function maskWords({ name, of, report }: Mask, seen: string): string {
  return `mask “${name}” (${of}): inside ${box(report.box)}, ${(report.share * 100).toFixed(1)} % of the picture${report.pieces > 1 ? `, in ${report.pieces.toString()} pieces` : ''}${report.touches.length ? `, touches the ${report.touches.join(' and ')} of the box: it may be cut off there` : ''}; ${seen}`;
}
export const goalWords = (goals: readonly GoalLine[]): string => goals.map(({ kind, words }, n) => `${(n + 1).toString()}. (${kind}) ${words}`).join('\n');

/** The list of states, newest last, and what each holds. */
export const statesWords = (states: readonly State[]): string => states.map((state) => {
  const { did, facts, masks, note, number, parent, pictures } = state;
  return `s${number.toString()}${parent === null ? '' : ` from s${parent.toString()}`}: ${did}${note ? ` (${note})` : ''}${facts.length ? `\n   ${facts.join('\n   ')}` : ''}\n   pictures: ${[...pictures.values()].map((one) => `${one.name} ${one.width.toString()}x${one.height.toString()}`).join(', ')}; masks: ${[...masks.values()].map(({ name, seen }) => `${name}${seen === 'right' ? '' : ' (wrong)'}`).join(', ') || 'none'}`;
}).join('\n');
