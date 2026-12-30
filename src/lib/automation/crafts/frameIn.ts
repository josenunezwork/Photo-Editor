/**
 * Where a cut-out thing goes on a canvas so that a whole set matches: one margin, one line under all of them, clear of the
 * logo, and never enlarged past what its own pixels allow. Only places come out; whoever calls resizes and lays.
 */
import type { Box } from '@/lib/automation/askChain/types';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import type { Named } from '@/lib/automation/programBox/kit/setting';
import { dilate } from '@/lib/marketplace/morphology';

export interface FrameAsk {
  readonly width: number;
  readonly height: number;
  /** Free at each side, as a share of it. */
  readonly margin?: number;
  /** The line all of a set stand on, in pixels of the canvas; without it each lies in the middle. */
  readonly foot?: number;
  /** As it lies on this canvas, with its own `left` and `top`. */
  readonly logo?: Picture;
  /** How many times a thing may be enlarged. */
  readonly most?: number;
  /** The canvas may get smaller, in its own shape, for a thing with too few pixels. Never when a size was named. */
  readonly smaller?: boolean;
}
export interface Laid { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
export type Framed =
  | { readonly ok: true; readonly canvas: { readonly width: number; readonly height: number }; /** Of its whole picture, clear edges too. */ readonly thing: Laid; readonly logo: Laid | null; readonly scale: number; /** For the person. */ readonly say: readonly string[] }
  | { readonly ok: false; readonly say: string };

/** Marketplaces offer zoom only from 1000 pixels on the shorter side. */
const ZOOM_EDGE = 1000;
/** So much of the canvas a thing may fall short of its share before a smaller canvas shows it better. */
const SIZE_GAP = 0.04;
/** Below this share of its room a thing is lost on the canvas. */
const LEAST_FILL = 0.1;
/** Beside a logo a thing may shrink to this share of its size; and the middle is kept for up to a tenth of it. */
const LEAST_BESIDE = 0.75, FOR_THE_MIDDLE = 0.9;
/** Fainter than this, of 255, is no outline; from the other on it is solid enough to stand on. */
const OUTLINE = 31, SOLID = 192;

function outlineOf({ data, height, width }: Picture): Box | null {
  let left = width, right = 0, top = height, bottom = 0;
  for (let y = 0, at = 3; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) if (data[at]! >= OUTLINE) {
    if (x < left) left = x;
    if (x >= right) right = x + 1;
    if (y < top) top = y;
    bottom = y + 1;
  }
  return right > left ? { left, top, right, bottom } : null;
}

/**
 * The line a thing stands on, from the picture's own top: the lowest level on which enough of its under side agrees. A cable
 * or the tip of a stand below it is no foot. Null when nothing there is level.
 */
export function contactLine(thing: Picture, box: Box | null = outlineOf(thing)): number | null {
  if (!box) return null;
  const { data, width } = thing, high = box.bottom - box.top, across = box.right - box.left, found = new Uint8Array(across);
  const support = new Uint32Array(high), first = new Int32Array(high).fill(across), last = new Int32Array(high).fill(-1);
  let lowest = high, solidLeft = across, solidRight = -1;
  for (let row = 0, open = across; row < high && open > 0; row += 1) for (let x = 0, at = ((box.bottom - 1 - row) * width + box.left) * 4 + 3; x < across; x += 1, at += 4) {
    if (found[x] || data[at]! < SOLID) continue;
    found[x] = 1; open -= 1; support[row]! += 1;
    first[row] = Math.min(first[row]!, x); last[row] = x;
    solidLeft = Math.min(solidLeft, x); solidRight = Math.max(solidRight, x);
    lowest = Math.min(lowest, row);
  }
  if (lowest === high) return null;
  const wide = solidRight - solidLeft + 1, tall = high - lowest, end = lowest + Math.ceil(tall / 4), band = Math.max(1, Math.round(tall * 0.01));
  // One broad base needs 15 % of the width; narrow feet need 6 %, if they stand at least half the width apart.
  const base = Math.max(2, Math.ceil(wide * 0.15)), feet = Math.max(4, Math.ceil(wide * 0.06));
  let count = 0, sum = 0;
  for (let row = lowest; row < end; row += 1) {
    count += support[row]!; sum += row * support[row]!;
    const gone = row - band;
    if (gone >= lowest) { count -= support[gone]!; sum -= gone * support[gone]!; }
    if (count >= base) return box.bottom - sum / count;
    if (count < feet) continue;
    let from = across, to = -1;
    for (let one = Math.max(lowest, gone + 1); one <= row; one += 1) { from = Math.min(from, first[one]!); to = Math.max(to, last[one]!); }
    if (to - from >= wide / 2) return box.bottom - sum / count;
  }
  return null;
}

/** The logo's painted pixels with the free room it needs, on a piece of the canvas. */
interface Zone extends Box { readonly is: Uint8Array }
function zoneOf(logo: Picture, width: number, height: number): Zone | null {
  const gap = Math.max(4, Math.round(Math.min(width, height) * 0.012)), x0 = Math.round(logo.left), y0 = Math.round(logo.top);
  const left = Math.max(0, x0 - gap), top = Math.max(0, y0 - gap), right = Math.min(width, x0 + logo.width + gap), bottom = Math.min(height, y0 + logo.height + gap);
  if (right <= left || bottom <= top) return null;
  const across = right - left, ink = new Uint8Array(across * (bottom - top));
  for (let y = Math.max(top, y0); y < Math.min(bottom, y0 + logo.height); y += 1) for (let x = Math.max(left, x0); x < Math.min(right, x0 + logo.width); x += 1) {
    if (logo.data[((y - y0) * logo.width + x - x0) * 4 + 3]) ink[(y - top) * across + x - left] = 1;
  }
  return { left, top, right, bottom, is: dilate(ink, across, bottom - top, gap) };
}

/** Where the corner of the thing's picture lies on the canvas, and how large it is there. */
interface Spot { readonly left: number; readonly top: number; readonly scale: number; readonly isOnLine: boolean }

/** By pixels, not by boxes: a round thing leaves the corner free. One pixel more to each side, because resizing spreads that far. */
function touches({ data, height, width }: Picture, zone: Zone, { left, scale, top }: Spot): boolean {
  const across = zone.right - zone.left;
  for (let y = zone.top; y < zone.bottom; y += 1) {
    const y0 = Math.max(0, Math.floor((y - top) / scale) - 1), y1 = Math.min(height - 1, Math.floor((y + 1 - top) / scale) + 1);
    if (y1 < y0) continue;
    for (let x = zone.left; x < zone.right; x += 1) {
      if (!zone.is[(y - zone.top) * across + x - zone.left]) continue;
      const x0 = Math.max(0, Math.floor((x - left) / scale) - 1), x1 = Math.min(width - 1, Math.floor((x + 1 - left) / scale) + 1);
      for (let v = y0; v <= y1; v += 1) for (let u = x0; u <= x1; u += 1) if (data[(v * width + u) * 4 + 3]) return true;
    }
  }
  return false;
}

export function frameIn(thing: Named, { foot, height, logo, margin = 0.1, most = 1.3, smaller = false, width }: FrameAsk): Framed {
  const name = `“${thing.name ?? 'It'}”`, no = (say: string): Framed => ({ ok: false, say }), box = outlineOf(thing);
  if (![width, height].every((side) => Number.isInteger(side) && side > 0) || !(margin >= 0 && margin < 0.45) || !(most >= 1)) return no('A frame needs width and height in whole pixels, a margin from 0 to 0.45 and an enlargement of 1 or more.');
  if (foot !== undefined && !(foot > height * margin && foot <= height)) return no(`foot is a line on the canvas, below its upper margin: from ${Math.ceil(height * margin).toString()} to ${height.toString()}.`);
  if (!box) return no(`There is nothing to see in ${name}.`);
  const [isLeft, isTop, isRight, isBottom] = ['left', 'top', 'right', 'bottom'].map((side) => thing.cutOff?.includes(side) ?? false) as [boolean, boolean, boolean, boolean];
  const wide = box.right - box.left, high = box.bottom - box.top, line = foot === undefined || isTop || isBottom ? null : foot;
  const level = line === null ? null : contactLine(thing, box), contact = level ?? box.bottom, tail = box.bottom - contact, zone = logo ? zoneOf(logo, width, height) : null;

  /** A side where the photo cut the thing lies on that edge of the canvas. What hangs below the line may reach into the margin. */
  const roomFor = (on: number | null): Box => ({ left: isLeft ? 0 : width * margin, right: isRight ? width : width * (1 - margin), top: isTop ? 0 : height * margin, bottom: isBottom || on !== null ? height : height * (1 - margin) });
  const spotIn = (room: Box, on: number | null, limit: number): Spot | null => {
    const across = room.right - room.left, down = room.bottom - room.top;
    if (across <= 1 || down <= 1 || (on !== null && (on <= room.top || on > room.bottom))) return null;
    const tall = on === null ? down / high : Math.min((on - room.top) / (contact - box.top), tail > high * 0.01 ? (room.bottom - on) / tail : Infinity);
    const scale = Math.min(limit, across / wide, tall), w = wide * scale, h = high * scale;
    if (!(scale > 0) || (isLeft && isRight && w < across - 0.5) || (isTop && isBottom && h < down - 0.5)) return null;
    const x = isLeft ? room.left : isRight ? room.right - w : (room.left + room.right - w) / 2;
    const y = isTop ? room.top : isBottom ? room.bottom - h : on === null ? (room.top + room.bottom - h) / 2 : on - (contact - box.top) * scale;
    return { scale, left: x - box.left * scale, top: y - box.top * scale, isOnLine: on !== null };
  };
  const place = (limit: number): Spot | string => {
    const full = spotIn(roomFor(line), line, limit);
    if (!full) return `The photo ends in the middle of ${name} at the ${(thing.cutOff ?? []).join(' and the ')}, and it cannot reach those edges of the canvas. Take another shape of canvas, or have the rest drawn first.`;
    if (!zone || !touches(thing, zone, full)) return full;
    const isLow = zone.top + zone.bottom >= height, isFarRight = zone.left + zone.right >= width;
    // Off the line only when it cannot be on it.
    for (const on of line === null ? [null] : [line, null]) {
      const room = roomFor(on), good = (part: Partial<Box>, isCut: boolean): Spot | null => { const spot = isCut ? null : spotIn({ ...room, ...part }, on, limit); return spot && spot.scale >= full.scale * LEAST_BESIDE ? spot : null; };
      const over = good(isLow ? { bottom: zone.top } : { top: zone.bottom }, isLow ? isBottom : isTop), beside = good(isFarRight ? { right: zone.left } : { left: zone.right }, isFarRight ? isRight : isLeft);
      const best = over && beside ? (over.scale >= beside.scale * FOR_THE_MIDDLE ? over : beside) : over ?? beside;
      if (best) return best;
    }
    return `${name} and the logo do not fit side by side. Make the logo smaller, or put it into another corner.`;
  };

  const wanted = place(Infinity);
  if (typeof wanted === 'string') return no(wanted);
  // All places are reckoned on the canvas that was asked for; a smaller one has the same shape, so they only shrink with it.
  const share = 1 - 2 * margin, isShort = smaller && share - share * most / wanted.scale > SIZE_GAP, by = isShort ? Math.min(1, Math.max(most / wanted.scale, ZOOM_EDGE / Math.min(width, height))) : 1;
  const canvas = { width: Math.floor(width * by + 1e-6), height: Math.floor(height * by + 1e-6) }, real = Math.min(canvas.width / width, canvas.height / height), spot = place(most / real);
  if (typeof spot === 'string') return no(spot);
  const scale = spot.scale * real, fills = Math.max(wide * spot.scale / width, high * spot.scale / height);
  if (fills < share * LEAST_FILL) return no(`${name} is only ${wide.toString()} × ${high.toString()} pixels in its photo: too small for this canvas. Ask for a larger photo.`);
  const onCanvas = ({ height: h, left, top, width: w }: Laid): Laid => ({ left: Math.round(left * real), top: Math.round(top * real), width: Math.max(1, Math.round(w * real)), height: Math.max(1, Math.round(h * real)) });
  const laid = onCanvas({ left: spot.left, top: spot.top, width: thing.width * spot.scale, height: thing.height * spot.scale });
  return {
    ok: true, canvas, scale, logo: logo ? onCanvas(logo) : null,
    // Rounded by itself, a cut side could leave a line of ground at the edge.
    thing: { ...laid, ...(isRight && !isLeft ? { left: canvas.width - Math.round(box.right * scale) } : {}), ...(isBottom && !isTop ? { top: canvas.height - Math.round(box.bottom * scale) } : {}) },
    say: [
      ...(line !== null && !spot.isOnLine ? [`${name} does not stand on the common line: the logo is in its way.`] : []),
      ...(line !== null && level === null ? [`${name} has no level foot: its lowest point was taken.`] : []),
      ...(share - fills > SIZE_GAP && wanted.scale > most / real + 1e-6 ? [`${name} is smaller than the margin allows: its photo has too few pixels for more.`] : []),
    ],
  };
}
