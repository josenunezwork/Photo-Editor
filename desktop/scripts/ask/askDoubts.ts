/**
 * Where a doubt lies. A row says in words why a photo is to look at; for whoever looks through a run each of its sentences gets its place. The check
 * itself knew some of them (`marks` of the row). Of a cut-out only the words came along, so its place is measured again on the mask that the run kept.
 * A sentence that is about all of the picture has no place, and then none is made up.
 */
import { labelComponents } from '@/lib/automation/cutTool/labelled';
import { rimStretches, RIM_DOUBT } from '@/lib/automation/cutTool/rimCheck';
import { roughLine, ROUGH_EDGE } from '@/lib/automation/cutTool/roughLine';
import { shrunk } from '@/lib/automation/cutTool/small';
import { boxOf, scaled } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { measureOutline } from '@/lib/marketplace/outlineFault';
import { colorsAt, middle } from '@/lib/selection/groundAround';

/** Places in shares of the photo. */
export interface Doubt { readonly say: string; readonly at: readonly Box[] }
export interface Mark { readonly why: string; readonly at: Box }

/** A cut is looked at in this size; so many places of one sentence are shown at most. */
const EDGE = ROUGH_EDGE, MOST = 8;
const SIDES = ['left', 'top', 'right', 'bottom'] as const;
/** What the kit tells whoever writes the next line, and no doubt. */
const TO_A_WRITER = /^(?:Give a box|If it belongs to it, name)\b/u;
const sentencesIn = (why: string): string[] => why.replace(/Nobody looked at how “[^”]*” was cut out, and its measure says: /gu, '').split(/;\s+|(?<=[.!?])\s+/u).map((one) => one.trim().replace(/[.;]+$/u, '')).filter((one) => one && !TO_A_WRITER.test(one));
const key = (text: string): string => text.toLowerCase().replaceAll(/\W+/gu, ' ').trim();

/** With some room around it, in shares of the picture. */
function roomy({ bottom, left, right, top }: Box, { height, width }: Size, by = 0.012): Box {
  return { left: Math.max(0, left / width - by), top: Math.max(0, top / height - by), right: Math.min(1, right / width + by), bottom: Math.min(1, bottom / height + by) };
}
function around(cells: readonly number[], width: number): Box {
  const box = { left: width, top: Infinity, right: 0, bottom: 0 };
  for (const p of cells) { const x = p % width, y = (p - x) / width; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); }
  return box;
}
/** The parts of what is marked, the largest first. */
function partsIn(marked: Uint8Array, width: number, height: number, least: number): Box[] {
  const { components, labels } = labelComponents(marked, width, height), cells = new Map<number, number[]>(components.filter(({ pixels }) => pixels >= least).map(({ id }) => [id, []]));
  labels.forEach((id, p) => { cells.get(id)?.push(p); });
  return [...cells.values()].sort((a, b) => b.length - a.length).map((all) => around(all, width));
}
/** The band along one side of the thing. */
const alongSide = (box: Box, side: (typeof SIDES)[number]): Box => { const across = (box.right - box.left) * 0.14, down = (box.bottom - box.top) * 0.14; return { ...box, ...(side === 'left' ? { right: box.left + across } : side === 'right' ? { left: box.right - across } : side === 'top' ? { bottom: box.top + down } : { top: box.bottom - down }) }; };

/** Inside of the thing, off its rim, what has the color of the ground around it. */
function likeGround(photo: Pixels, cover: Uint8Array): Uint8Array {
  const { height, width } = photo, { at: read, lab } = colorsAt(photo), marked = new Uint8Array(cover.length), beside: number[] = [], near = Math.max(3, Math.round(Math.max(width, height) / 90)), isIn = (p: number): boolean => cover[p]! >= 128;
  for (let y = near; y < height - near; y += 1) for (let x = near; x < width - near; x += 1) { const p = y * width + x; if (cover[p]! < 12 && (isIn(p - near) || isIn(p + near) || isIn(p - near * width) || isIn(p + near * width))) { read(p); beside.push(p); } }
  if (!beside.length) return marked;
  const ground = [0, 1, 2].map((c) => middle(Float32Array.from(beside, (p) => lab[p * 3 + c]!)));
  for (let y = 4; y < height - 4; y += 1) for (let x = 4; x < width - 4; x += 1) { const p = y * width + x; if (isIn(p) && isIn(p - 3) && isIn(p + 3) && isIn(p - 3 * width) && isIn(p + 3 * width)) { read(p); if (Math.hypot(lab[p * 3]! - ground[0]!, lab[p * 3 + 1]! - ground[1]!, lab[p * 3 + 2]! - ground[2]!) < 5) marked[p] = 1; } }
  return marked;
}

/** `cover`: the mask of the thing, as large as the photo; null where the run kept none. */
export function doubtsOf(why: string, marks: readonly Mark[], photo: Pixels, cover: Uint8Array | null): Doubt[] {
  const small = scaled(photo, EDGE), on = cover && shrunk(cover, photo, EDGE), box = on && boxOf(on, small.width), { height, width } = small, all = marks.map((one) => ({ ...one, key: key(one.why) }));
  let rims: ReturnType<typeof rimStretches> | null = null;
  const rim = (is: (one: ReturnType<typeof rimStretches>[number]) => boolean): Box[] => (rims ??= rimStretches(small, on!)).filter(is).sort((a, b) => b.share - a.share).map(({ cells }) => roomy(around(cells, width), small));
  const placesOf = (say: string): Box[] => {
    if (!on || !box) return [];
    const sides = SIDES.filter((side) => new RegExp(`\\bat the (?:\\w+ and the )*${side}\\b|\\bpast the ${side}\\b`, 'u').test(say));
    if (/\bragged at\b/u.test(say)) { const photoThen = scaled(photo, ROUGH_EDGE), { at, worst } = roughLine(photoThen, shrunk(cover!, photo, ROUGH_EDGE)); return worst > 0 ? [roomy({ left: at.x, top: at.y, right: at.x, bottom: at.y }, { width: 1, height: 1 }, 0.05)] : []; }
    if (/\boutline wavers\b/u.test(say)) return measureOutline({ width, height, rgba: small.data }, on).filter(({ amount, reason }) => reason === 'outline-ragged' && amount >= 1).map(({ place }) => roomy(place, { width: 1, height: 1 }));
    if (/\bnot follow an edge\b/u.test(say)) return rim(({ kind, share }) => kind !== 'bitten' && share > RIM_DOUBT[kind]);
    if (/\bbitten off\b/u.test(say)) return rim(({ kind, share }) => kind === 'bitten' && share > RIM_DOUBT[kind]);
    if (/\bmany short stretches\b/u.test(say)) return rim(({ kind, share }) => kind !== 'open' && share <= RIM_DOUBT[kind]);
    if (/\bcolor of the ground\b/u.test(say)) { const count = Number(/^(\d+) places/u.exec(say)?.[1] ?? 1); return partsIn(likeGround(small, on), width, height, 6).slice(0, count).map((one) => roomy(one, small)); }
    if (/\bin \d+ pieces\b/u.test(say)) return partsIn(Uint8Array.from(on, (v) => Number(v >= 128)), width, height, 12).slice(1).map((one) => roomy(one, small));
    if (/\bhalf see-through\b/u.test(say)) return partsIn(Uint8Array.from(on, (v) => Number(v >= 40 && v < 215)), width, height, 40).slice(0, 3).map((one) => roomy(one, small));
    return sides.map((side) => roomy(alongSide(box, side), small));
  };
  return sentencesIn(why).map((say) => { const mark = all.find((one) => one.key === key(say)); return { say, at: mark ? [mark.at] : placesOf(say).slice(0, MOST) }; });
}
