/** What code can say about a cut before anybody uses it: is it whole, does its rim follow the photo, does ground cling to it, where did it stand. */
import { reportOn } from '@/lib/automation/askChain/maskReport';
import { scaled, whole } from '@/lib/automation/askChain/picture';
import type { Box, MaskReport, Pixels } from '@/lib/automation/askChain/types';
import type { Side } from '@/lib/automation/askChain/wholeness';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

export interface CutReport {
  /** In the photo it was cut from. */
  readonly box: Box;
  /** Where the photo itself ends the thing: on a new ground one would see a flat cut there. */
  readonly cutOff: readonly Side[];
  /** Where it runs on into something beside it. */
  readonly touches: readonly Side[];
  readonly pieces: number;
  /** Small parts found beside it and left out. */
  readonly loose: number;
  readonly holes: number;
  readonly unsureInside: number;
  /** Shares of the rim, 0 to 1: ground of the photo still inside, a bit of the thing left outside, and no edge to see at all. */
  readonly rim: { readonly ground: number; readonly bitten: number; readonly faint: number };
  /** How much of the rim has something else beside it than the two grounds, a table and a wall, that are around most of it: a hand that holds it, a neighbor. */
  readonly beside: number;
  /** The side at which most of the box it was asked in stayed empty, and how much of the box: then only a part of it was found. */
  readonly empty: { readonly side: Side; readonly share: number };
  /** How far it reaches past the box it was asked in, as a share of the box: a thing in front of it came along, or the box was too small. */
  readonly past: { readonly side: Side; readonly share: number };
  /** How far another look at the photo said the same; null for an exact cut. */
  readonly agrees: number | null;
  readonly shadow: MaskReport['shadow'];
  /** Where it touched the ground, in pixels of the photo; `tilt` in degrees, clockwise. */
  readonly foot: { readonly y: number; readonly left: number; readonly right: number; readonly tilt: number } | null;
  /** All that speaks against it in one number; 0 for a clean one. */
  readonly doubt: number;
}

/** The report is made on a copy this large: enough for the rim, and quick. */
const EDGE = 1200;
/** So far to both sides of the rim the colors are read, and how far off the photo's edge may lie, in pixels of the copy. */
const REACH = 11, INSIDE = 6, OFF = 3;
/** Thing and ground nearer to each other than this show no edge. */
const ALIKE = 16;
/** The lowest part of a thing is what it stands on, as a share of its height. */
const FOOT = 0.05;

export interface CutToRead {
  /** By the model for things, or an image model; else by color alone. */
  readonly byModel: boolean;
  readonly photo: Pixels; readonly clean: Pixels; readonly cover: Uint8Array;
  /** Where `photo` lies in the whole one. */
  readonly area: Box; readonly asked: Box; readonly thing: string; readonly agrees: number | null; readonly loose: number; readonly ends: readonly Side[]; readonly touches: readonly Side[];
}
export function readCut({ agrees, area, asked, byModel, clean, cover: full, ends, loose, photo: given, thing, touches }: CutToRead): { readonly report: CutReport; readonly use: 'yes' | 'look' | 'no'; readonly say: readonly string[] } {
  const photo = scaled(given, EDGE), by = given.width / photo.width, gray: Pixels = { width: given.width, height: given.height, data: new Uint8ClampedArray(full.length * 4) };
  full.forEach((value, p) => { gray.data[p * 4 + 3] = value; });
  const small = scaled(gray, EDGE), cover = new Uint8Array(photo.width * photo.height).map((_, p) => small.data[p * 4 + 3]!), first = reportOn(photo, cover, whole(photo));
  const box: Box = first ? { left: Math.round(area.left + first.report.box.left * by), top: Math.round(area.top + first.report.box.top * by), right: Math.round(area.left + first.report.box.right * by), bottom: Math.round(area.top + first.report.box.bottom * by) } : area;
  const holes = labelComponents(cover.map((value) => Number(value < 128)), photo.width, photo.height, 4).components.filter(({ touchesFrame }) => !touchesFrame).length;
  const stands = footOf(cover, photo.width), report: Omit<CutReport, 'doubt'> = {
    box, cutOff: ends, touches, pieces: first?.report.pieces ?? 0, loose, holes, unsureInside: first?.report.unsureInside ?? 1, ...rimOf(photo, scaled(clean, EDGE), cover), empty: mostOf(asked, box, 1), past: pastOf(asked, box), agrees, shadow: first?.report.shadow ?? 'unknown',
    foot: stands && { y: Math.round(area.top + stands.y * by), left: Math.round(area.left + stands.left * by), right: Math.round(area.left + stands.right * by), tilt: stands.tilt },
  };
  const { doubt, say, use } = judged(report, thing, byModel);
  return { report: { ...report, doubt }, use, say };
}

/** The side at which most of the box is empty (1), or past which it reaches farthest (-1). */
function mostOf(asked: Box, box: Box, way: 1 | -1): CutReport['empty'] {
  const wide = asked.right - asked.left, high = asked.bottom - asked.top;
  return ([['left', (box.left - asked.left) / wide], ['top', (box.top - asked.top) / high], ['right', (asked.right - box.right) / wide], ['bottom', (asked.bottom - box.bottom) / high]] as const).map(([side, share]) => ({ side, share: Math.max(0, share * way) })).reduce((most, one) => (one.share > most.share ? one : most));
}

/** Below the box first: see LOWER. */
function pastOf(asked: Box, box: Box): CutReport['past'] {
  const below = (box.bottom - asked.bottom) / (asked.bottom - asked.top);
  return below > LOWER ? { side: 'bottom', share: below } : mostOf(asked, box, -1);
}

/** Along the rim: where between the colors inside and outside does the photo change over? */
function rimOf(photo: Pixels, clean: Pixels, cover: Uint8Array): Pick<CutReport, 'rim' | 'beside'> {
  const { height, width } = photo, at = (from: Pixels, x: number, y: number, c: number): number => from.data[(Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))) * 4 + c]!;
  const solid = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? 0 : cover[y * width + x]! / 255);
  let all = 0, ground = 0, bitten = 0, faint = 0;
  const around: number[][] = [];
  for (let y = 2; y < height - 2; y += 1) for (let x = 2; x < width - 2; x += 1) {
    if (solid(x, y) < 0.5 || (solid(x - 1, y) >= 0.5 && solid(x + 1, y) >= 0.5 && solid(x, y - 1) >= 0.5 && solid(x, y + 1) >= 0.5) || (x + y) % 2) continue;
    // Outward, from the slope of the cover over some pixels.
    let nx = 0, ny = 0;
    for (let v = -4; v <= 4; v += 1) for (let u = -4; u <= 4; u += 1) { const by = solid(x + u, y + v); nx -= u * by; ny -= v * by; }
    const long = Math.hypot(nx, ny);
    if (long < 1) continue;
    nx /= long; ny /= long;
    // Only where there is thing on one side and ground on the other all the way.
    if (solid(Math.round(x - nx * REACH), Math.round(y - ny * REACH)) < 0.9 || solid(Math.round(x + nx * REACH), Math.round(y + ny * REACH)) > 0.1) continue;
    all += 1;
    const mean = (from: number, to: number): number[] => [0, 1, 2].map((c) => { let sum = 0, n = 0; for (let t = from; t <= to; t += 1) { sum += at(photo, x + nx * t, y + ny * t, c); n += 1; } return sum / n; });
    const inside = mean(-REACH, -INSIDE), outside = mean(INSIDE, REACH), way = inside.map((v, c) => v - outside[c]!), square = way.reduce((sum, v) => sum + v * v, 0);
    around.push(outside);
    if (square < ALIKE * ALIKE) { faint += 1; continue; }
    const share = (t: number, from = photo): number => way.reduce((sum, v, c) => sum + v * (at(from, x + nx * t, y + ny * t, c) - outside[c]!), 0) / square;
    // From inside outward the last place that is more thing than ground.
    let edge = -INSIDE;
    for (let t = -INSIDE; t <= INSIDE; t += 1) if (share(t) >= 0.5) edge = t; else if (t > edge + 1) break;
    if (edge < -OFF && share(-1, clean) < 0.5) ground += 1; else if (edge > OFF) bitten += 1;
  }
  return all ? { rim: { ground: ground / all, bitten: bitten / all, faint: faint / all }, beside: strangers(around) } : { rim: { ground: 0, bitten: 0, faint: 1 }, beside: 0 };
}

type Hue = readonly [number, number, number];
/** The share of colors that are unlike the two most common ones, light left out of account: ground in shade is still ground. */
function strangers(colors: readonly (readonly number[])[]): number {
  const far = (a: Hue, b: Hue): number => Math.hypot(a[0] - b[0], a[1] - b[1]) / 0.035 + Math.abs(a[2] - b[2]) / 0.3;
  let left = colors.map(([r, g, b]): Hue => { const sum = Math.max(24, r! + g! + b!); return [r! / sum, g! / sum, (r! + g! + b!) / 765]; });
  for (let ground = 0; ground < 2 && left.length; ground += 1) {
    const few = left.filter((_, n) => n % Math.max(1, Math.floor(left.length / 200)) === 0), near = few.map((one) => few.reduce((n, other) => n + Number(far(one, other) < 1), 0)), most = few[near.indexOf(Math.max(...near))]!;
    left = left.filter((one) => far(one, most) >= 1);
  }
  return colors.length ? left.length / colors.length : 0;
}

/** The line it stands on: through the lowest points of its columns, where they lie near the lowest of all. */
function footOf(cover: Uint8Array, width: number): { readonly y: number; readonly left: number; readonly right: number; readonly tilt: number } | null {
  const height = cover.length / width, lowest = new Int32Array(width).fill(-1);
  let top = -1, bottom = -1, left = width, right = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (cover[y * width + x]! >= 128) { if (top < 0) top = y; bottom = y; lowest[x] = y; left = Math.min(left, x); right = Math.max(right, x); }
  if (bottom < 0) return null;
  const near = (by: number): number[] => { const out: number[] = []; for (let x = left; x <= right; x += 1) if (lowest[x]! >= bottom - by) out.push(x); return out; };
  const tall = bottom - top + 1, on = near(Math.max(2, tall * FOOT)), wide = near(Math.max(3, tall * FOOT * 2.5));
  // The slope from the lowest point of one half to that of the other: a round foot is level.
  const mid = (wide[0]! + wide.at(-1)!) / 2, half = (is: (x: number) => boolean): readonly [number, number] => { const mine = wide.filter(is), low = Math.max(...mine.map((x) => lowest[x]!)), at = mine.filter((x) => lowest[x]! >= low - 1); return [at.reduce((sum, x) => sum + x, 0) / at.length, low]; };
  const [x0, y0] = half((x) => x <= mid), [x1, y1] = half((x) => x >= mid);
  return { y: bottom + 1, left: on[0]!, right: on.at(-1)! + 1, tilt: x1 - x0 > (right - left) * 0.2 ? Math.round(Math.atan2(y1 - y0, x1 - x0) * 1800 / Math.PI) / 10 : 0 };
}

/** Each kind of doubt: how large it is before somebody has to look, and from where on the cut cannot be used. Read off 23 real cuts; those that are clean keep a wide distance. */
export const SURE = 0.975;
/** What stands in front of a thing has its foot lower in the picture: past the bottom of the box counts much sooner than past a side. */
const LOWER = 0.025;
const LOOK = { agrees: SURE, past: 0.07, pieces: 3, unsure: 0.02, empty: 0.13, beside: 0.35 }, REFUSE = { agrees: 0.72, unsure: 0.12, empty: 0.25 };
const share = (value: number): string => `${Math.round(value * 100).toString()} %`;

function judged(report: Omit<CutReport, 'doubt'>, thing: string, byModel: boolean): { readonly doubt: number; readonly use: 'yes' | 'look' | 'no'; readonly say: readonly string[] } {
  const { agrees, beside, cutOff, empty, past, pieces, touches, unsureInside } = report, say: string[] = [];
  let doubt = byModel ? 0 : 0.2, isBad = false;
  const tell = (by: number, tooMuch: boolean, words: string): void => { doubt += by; isBad ||= tooMuch; say.push(words); };
  if (empty.share > LOOK.empty) tell(empty.share * 2, empty.share > REFUSE.empty, `Only a part of “${thing}” was found: ${share(empty.share)} of the box stays empty at the ${empty.side}. Give a box close around all of it.`);
  if (unsureInside > LOOK.unsure) tell(unsureInside * 3, unsureInside > REFUSE.unsure, `It is half see-through in ${share(unsureInside)} of its inside: glass, or a part that was not told from the ground.`);
  if (agrees !== null && agrees < LOOK.agrees) tell((1 - agrees) * 1.5, agrees < REFUSE.agrees, `Two looks at it agree on only ${share(agrees)}: something beside it was taken for a part of it, or a part is missing.`);
  if (past.share > (past.side === 'bottom' ? LOWER : LOOK.past)) tell(past.share, false, `It reaches ${share(past.share)} past the ${past.side} of the box: something in front of it or beside it may have come along.`);
  if (pieces >= LOOK.pieces) tell(0.1, false, `It lies there in ${pieces.toString()} pieces: something between them was not found.`);
  if (touches.length) tell(0.3, false, `It runs into something beside it at the ${touches.join(' and the ')}.`);
  if (beside > LOOK.beside) tell(0.1, false, `Other things lie against ${share(beside)} of its outline: one of them may hide a part of it.`);
  if (!byModel && !say.length) say.push('It was found by its colors alone.');
  if (cutOff.length) say.push(`The photo ends in the middle of “${thing}” at the ${cutOff.join(' and the ')}: that side may only lie on the edge of a picture.`);
  return { doubt, use: isBad ? 'no' : doubt > 0 ? 'look' : 'yes', say };
}
