/**
 * What a careless mark leaves standing at its rim: a strip of the thing's shadow, the handle of a cup, a loop of a cable.
 * The large model (largeFill.ts) takes it for something that goes on behind the hole, and draws it on into it.
 */
import { smallCopy, type Box } from './edgeRays';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** Cells along the hole at most, and how far around it is looked. */
const CELLS = 160, AROUND = 96;
/** What ends within this share of the hole's length, in cells between these two, is left over; the ground is what lies beyond, so many cells wide. */
const ENDS_WITHIN = 0.36, LEAST_REACH = 12, MOST_REACH = 58, GROUND = 36;
/** Colors so far apart are one, and a color is the ground's when so much of the ground beyond has it. */
const SAME = 18, COMMON = 0.04;
/** Places of the ground that are looked at. */
const PLACES = 900;
/** With more of the rim than this it is what the thing stands on, unless it is thin: then the mark was too small all round. */
const MOST_RIM = 0.4, THIN = 0.06;
/** Fewer cells than this are grain. */
const LEAST_CELLS = 6;
/** The soft edge around it, in cells. */
const SOFT = 3;

/** `roles` with what is left over at the rim set aside (`FILL_IGNORED`), or `roles` itself where there is nothing of that kind. */
export function setLeftOverAside(image: TextureFillImage, roles: Uint8Array, hole: Box): Uint8Array {
  const { f, x0, y0, w, h, rgb, role } = smallCopy(image, roles, hole, CELLS, AROUND);
  const reach = Math.round(Math.min(MOST_REACH, Math.max(LEAST_REACH, (ENDS_WITHIN * Math.max(hole.x1 - hole.x0, hole.y1 - hole.y0)) / f)));
  // How far each cell lies from the hole, in steps to all eight sides.
  const far = new Uint16Array(w * h), list: number[] = [];
  const around = (q: number, visit: (cell: number) => void): void => {
    const x = q % w, y = (q - x) / w;
    for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j += 1) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i += 1) if (j !== y || i !== x) visit(j * w + i);
  };
  for (let q = 0; q < role.length; q += 1) if (role[q] === FILL_HOLE) { far[q] = 1; list.push(q); }
  for (let n = 0; n < list.length; n += 1) around(list[n]!, (cell) => { if (!far[cell]) { far[cell] = far[list[n]!]! + 1; list.push(cell); } });
  const beyond: number[] = [];
  for (let q = 0; q < role.length; q += 1) if (role[q] === FILL_KNOWN && far[q]! > reach + 1 && far[q]! <= reach + 1 + GROUND) beyond.push(q);
  const step = Math.max(1, Math.floor(beyond.length / PLACES)), places = beyond.filter((_, n) => n % step === 0), near = (1.5 * reach) ** 2;
  /** Whether the ground beyond, on this side of the hole, looks like this cell. Where the photo ends there is none to ask. */
  const isGround = (q: number): boolean => {
    const x = q % w, y = (q - x) / w, r = rgb[q * 3]!, g = rgb[q * 3 + 1]!, b = rgb[q * 3 + 2]!;
    let seen = 0, alike = 0;
    for (const place of places) {
      const i = place % w, j = (place - i) / w;
      if ((i - x) ** 2 + (j - y) ** 2 > near) continue;
      seen += 1;
      if ((rgb[place * 3]! - r) ** 2 + (rgb[place * 3 + 1]! - g) ** 2 + (rgb[place * 3 + 2]! - b) ** 2 < SAME * SAME) alike += 1;
    }
    return seen < 10 || alike >= COMMON * seen;
  };
  const isRim = (q: number): boolean => role[q] === FILL_KNOWN && far[q]! > 1 && far[q]! <= 3;
  const seen = new Uint8Array(w * h), aside: number[] = [];
  let rim = 0;
  for (let q = 0; q < role.length; q += 1) if (isRim(q)) rim += 1;
  for (let start = 0; start < role.length; start += 1) {
    if (!isRim(start) || seen[start] || isGround(start)) continue;
    const cells = [start];
    let goes = 0, met = 0;
    seen[start] = 1;
    for (let n = 0; n < cells.length; n += 1) {
      goes = Math.max(goes, far[cells[n]!]!);
      if (isRim(cells[n]!)) met += 1;
      around(cells[n]!, (cell) => { if (!seen[cell] && role[cell] === FILL_KNOWN && far[cell]! <= reach + 1 && !isGround(cell)) { seen[cell] = 1; cells.push(cell); } });
    }
    if (cells.length >= LEAST_CELLS && goes <= reach && (met <= MOST_RIM * rim || goes <= THIN * CELLS)) for (const q of cells) aside.push(q);
  }
  if (aside.length === 0) return roles;
  const hidden = new Uint8Array(w * h), next = roles.slice();
  for (const q of aside) hidden[q] = 1;
  for (let n = 0, soft = 0, end = aside.length; soft < SOFT; soft += 1, end = aside.length) for (; n < end; n += 1) around(aside[n]!, (cell) => { if (!hidden[cell] && role[cell] === FILL_KNOWN) { hidden[cell] = 1; aside.push(cell); } });
  for (const q of aside) {
    const x = x0 + (q % w) * f, y = y0 + Math.floor(q / w) * f;
    for (let j = y; j < Math.min(image.height, y + f); j += 1) for (let p = j * image.width + x, end = j * image.width + Math.min(image.width, x + f); p < end; p += 1) if (next[p] === FILL_KNOWN) next[p] = FILL_IGNORED;
  }
  return next;
}
