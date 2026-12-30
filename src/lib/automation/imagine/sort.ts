/**
 * Which of the changes were wanted: one question to a small model, with one picture of close pairs, each with its
 * number. It is only asked when there is more than one place and code cannot tell.
 */
import { blank, cut, wider, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';
import { away, planesOf, soft } from './plane';

export const SORT_PAGE = `An image model was asked to change a photo, and it often changes more than it was asked to. You see close pairs, one for each place where it changed something, each with its number: on the left the photo as it was, on the right what the model drew. A thin red line runs around the changed place in both; only what lies inside of it is asked about, not what else looks different beside it, which is pale and blurred here and only shows where it belongs. The line itself is not in the photo.
For each number say whether this change belongs to what the person asked for.
true: it was asked for, or it goes with it: the thing that goes, any piece of it that sticks out or shows behind something else, its shadow, its blurred mirror image, a crumb or a leftover of it; the light of a new lamp; the ground behind a thing that is gone. Nobody can know what stood behind it, so whatever was drawn there is right, also when you would have expected something else.
false: only when you are sure that it has nothing to do with what was asked for: another thing that should have stayed got another form, color or lettering; words or things were added that nobody asked for; or the same thing is still there, only a little different in edge, shape or shade, and nothing that was asked for lies beside it. That place is then given back as it was.
Answer with one JSON object and nothing else: {"places": [{"n": 1, "see": "in a few words what was there and what is there now", "wanted": true or false}, …]}, one for each number.`;

/** The question about these places: the words and one picture. `at`: the number of the place at each pixel. */
export function sortQuestion(words: string, was: Pixels, now: Pixels, places: readonly { readonly n: number; readonly box: Box }[], at: Uint8Array): { readonly words: string; readonly picture: Pixels } {
  const across = places.length > 3 ? 2 : 1, rows = Math.ceil(places.length / across), cell = Math.min(across === 1 ? 420 : 236, Math.floor((LONGEST - rows * GAP) / rows)), out = blank(across * (cell * 2 + GAP * 3), rows * (cell + GAP));
  out.data.fill(255);
  places.forEach(({ box, n }, k) => {
    const left = k % across * (cell * 2 + GAP * 3), top = Math.floor(k / across) * (cell + GAP), area = squared(box, was);
    const lift = lifted([was, now], n, at);
    [was, now].forEach((from, side) => { const one = fitted(cut(from, area), cell); for (let p = 0; p < one.data.length; p += 1) if (p % 4 < 3) one.data[p] = Math.min(255, one.data[p]! * lift); outlined(one, n, at, was.width, area); put(out, one, left + side * (cell + GAP), top); });
    number(out, n, left + 4, top + 4);
  });
  return { words: `The person said: “${words}”\n${places.length.toString()} places: ${places.map(({ n }) => n.toString()).join(', ')}.`, picture: out };
}
/** The numbers of the wanted ones; null when it did not answer for each. */
export function readSorted(answer: string, asked: readonly number[]): ReadonlyMap<number, { readonly wanted: boolean; readonly see: string }> | null {
  const start = answer.indexOf('{'), end = answer.lastIndexOf('}');
  let raw: unknown;
  try { raw = JSON.parse(answer.slice(start, end + 1)); } catch { return null; }
  if (!isRecord(raw) || !Array.isArray(raw.places)) return null;
  const out = new Map<number, { wanted: boolean; see: string }>();
  for (const one of raw.places as unknown[]) if (isRecord(one) && typeof one.wanted === 'boolean') out.set(Number(one.n), { wanted: one.wanted, see: typeof one.see === 'string' ? one.see.slice(0, 160) : '' });
  return asked.every((n) => out.has(n)) ? out : null;
}

/** A dark thing in a dark shadow cannot be told in a small picture: so many times brighter are both sides shown. */
const BRIGHT = 170, MOST_LIFT = 3;
function lifted(both: readonly Pixels[], n: number, at: Uint8Array): number {
  const many = new Uint32Array(256);
  let count = 0;
  at.forEach((one, p) => { if (one === n) for (const { data } of both) { many[Math.max(data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!)]! += 1; count += 1; } });
  let top = 255;
  for (let over = 0; top > 0 && (over += many[top]!) < count * 0.05; top -= 1);
  return Math.min(MOST_LIFT, Math.max(1, BRIGHT / Math.max(1, top)));
}

const LONGEST = 1480, GAP = 8, RED = [255, 0, 60, 255];
/** A line two pixels wide around the changed pixels of place `n`, a little outside of them, and what lies outside of it pale and blurred. `area` of the photo is what `on` shows. */
function outlined(on: Pixels, n: number, at: Uint8Array, width: number, area: Box): void {
  const kx = (area.right - area.left) / on.width, ky = (area.bottom - area.top) / on.height, far = away((p) => { const x = p % on.width; return at[(area.top + Math.floor(((p - x) / on.width + 0.5) * ky)) * width + area.left + Math.floor((x + 0.5) * kx)] === n; }, on.width, on.height, 9);
  const blurred = planesOf(on, on).map((of) => soft(of, Math.max(2, Math.round(on.width / 80))));
  far.forEach((by, p) => { if (by > 6) for (let c = 0; c < 3; c += 1) on.data[p * 4 + c] = blurred[c]!.of[p]! * 0.5 + 80; else if (by > 4) on.data.set(RED, p * 4); });
}
/** A square around the place with room, so that one sees what it belongs to; around a small one, a good piece of the picture. */
function squared(box: Box, size: Size): Box {
  const long = Math.max(size.width, size.height), most = Math.max(box.right - box.left, box.bottom - box.top), room = wider(box, Math.max(Math.round(most * 0.35), Math.round((long * 0.22 - most) / 2))), side = Math.max(room.right - room.left, room.bottom - room.top), x = (room.left + room.right) / 2, y = (room.top + room.bottom) / 2;
  return within({ left: x - side / 2, top: y - side / 2, right: x + side / 2, bottom: y + side / 2 }, size);
}
function fitted(from: Pixels, edge: number): Pixels {
  const by = edge / Math.max(from.width, from.height), to = { width: Math.max(1, Math.round(from.width * by)), height: Math.max(1, Math.round(from.height * by)) }, of = planesOf(from, to), out = blank(to.width, to.height);
  for (let p = 0; p < to.width * to.height; p += 1) { for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = of[c]!.of[p]!; out.data[p * 4 + 3] = 255; }
  return out;
}
function put(to: Pixels, from: Pixels, left: number, top: number): void { for (let y = 0; y < Math.min(from.height, to.height - top); y += 1) to.data.set(from.data.subarray(y * from.width * 4, (y + 1) * from.width * 4), ((top + y) * to.width + left) * 4); }
/** Digits of 3 by 5 squares, white on black: there is no font here. */
const DIGITS = ['75557', '26227', '71747', '71717', '55711', '74717', '74757', '71222', '75757', '75717'], DOT = 5;
function number(to: Pixels, n: number, left: number, top: number): void {
  const said = n.toString(), wide = said.length * 4 * DOT + DOT, high = 7 * DOT;
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    const c = Math.floor((x - DOT) / DOT), r = Math.floor((y - DOT) / DOT), k = Math.floor(c / 4), isOn = x >= DOT && r >= 0 && r < 5 && c % 4 < 3 && k < said.length && (Number(DIGITS[Number(said[k])]![r]) & (4 >> c % 4)) !== 0, at = ((top + y) * to.width + left + x) * 4;
    if (top + y < to.height && left + x < to.width) to.data.set(isOn ? [255, 255, 255, 255] : [0, 0, 0, 255], at);
  }
}
