/** The best frame of a shape on a photo: what is to be seen there is read once on a small copy, then every frame is weighed by it. */
import { endsAt, isPlain, SIDES, type Side } from './carry';
import { Mask } from './maskOf';
import { boxIn, isOutline } from './places';
import { colorText, readColor, type Box, type Picture } from './pictures';
import { wordsIn } from './wordsIn';

/** The longer side of the small copy, and of what is weighed. */
const EDGE = 900, CELLS = 150;
interface Seen {
  readonly small: Picture; /** A pixel of the photo is so many of the small copy. */ readonly scale: number;
  readonly cell: number; readonly cols: number; readonly rows: number; /** How much each part matters, 0 to 1, and the same summed up. */ readonly matter: Float32Array; readonly sums: Float64Array;
  /** What stands on the ground, in the small copy; null when nothing stands out. */ readonly box: Box | null; /** Lines of words on it. */ readonly words: readonly Box[];
  /** Some of it is clear. */ readonly isClear: boolean; readonly color: string;
}
export interface Frame extends Box {
  /** Share of what matters that is outside; share of the photo that is; share of the frame that is new ground. */ readonly loses: number; readonly crops: number; readonly more: number;
  readonly sure: number; readonly stays: Box | null; readonly cutsOff: readonly Side[]; readonly cutsWords: boolean; readonly isLaid: boolean; /** Nobody said what counts in a scene, and much of it goes. */ readonly asks: boolean; readonly isClear: boolean; readonly color: string; /** How far in from each side nothing stands, in pixels of the photo. */ readonly bare: Readonly<Record<Side, number>>;
}

function smallOf({ data, height, width }: Picture): { readonly small: Picture; readonly scale: number } {
  const scale = Math.min(1, EDGE / Math.max(width, height)), w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale)), out = new Uint8ClampedArray(w * h * 4), tries = scale > 0.7 ? 1 : 3;
  const xs = Array.from({ length: w * tries }, (_, n) => Math.min(width - 1, Math.floor((n + 0.5) * width / (w * tries)))), ys = Array.from({ length: h * tries }, (_, n) => Math.min(height - 1, Math.floor((n + 0.5) * height / (h * tries))));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 4; c += 1) { let sum = 0; for (let v = 0; v < tries; v += 1) for (let u = 0; u < tries; u += 1) sum += data[(ys[y * tries + v]! * width + xs[x * tries + u]!) * 4 + c]!; out[(y * w + x) * 4 + c] = sum / (tries * tries); }
  return { small: { width: w, height: h, left: 0, top: 0, data: out }, scale: w / width };
}

const ramp = (value: number, from: number, to: number): number => Math.min(1, Math.max(0, (value - from) / (to - from)));

export function seenIn(photo: Picture): Seen {
  const { scale, small } = smallOf(photo), { data, height, width } = small, cell = Math.max(1, Math.max(width, height) / CELLS), cols = Math.max(1, Math.floor(width / cell)), rows = Math.max(1, Math.floor(height / cell)), tones = new Float32Array(cols * rows * 3), rough = new Float32Array(cols * rows), solid = new Float32Array(cols * rows);
  for (let row = 0; row < rows; row += 1) for (let col = 0; col < cols; col += 1) {
    const sum = [0, 0, 0]; let squares = 0, count = 0, cover = 0;
    for (let y = Math.floor(row * cell); y < Math.floor((row + 1) * cell); y += 1) for (let x = Math.floor(col * cell); x < Math.floor((col + 1) * cell); x += 1) { const p = (y * width + x) * 4, a = data[p + 3]! / 255; for (let c = 0; c < 3; c += 1) sum[c]! += data[p + c]! * a; squares += (data[p + 1]! * a) ** 2; cover += a; count += 1; }
    const at = row * cols + col;
    solid[at] = cover / count;
    for (let c = 0; c < 3; c += 1) tones[at * 3 + c] = sum[c]! / Math.max(1, cover);
    rough[at] = Math.sqrt(Math.max(0, squares / count - (sum[1]! / count) ** 2));
  }
  const isClear = solid.some((one) => one < 0.98), rim: number[] = [], usual = [...rough].sort((a, b) => a - b)[Math.floor(rough.length * 0.4)]!;
  for (let row = 0; row < rows; row += 1) for (let col = 0; col < cols; col += 1) if ((row < 2 || col < 2 || row >= rows - 2 || col >= cols - 2) && (row + col) % 5 === 0) rim.push(row * cols + col);
  // Unlike the border, whatever a few things at the border are; and finer in detail than most of the photo.
  const few = Math.max(1, Math.floor(rim.length * 0.05)), nearest = new Float32Array(few), matter = new Float32Array(cols * rows);
  for (let at = 0; at < matter.length; at += 1) {
    if (isClear) { matter[at] = solid[at]!; continue; }
    nearest.fill(1e6);
    for (const one of rim) {
      const r = tones[at * 3]! - tones[one * 3]!, g = tones[at * 3 + 1]! - tones[one * 3 + 1]!, b = tones[at * 3 + 2]! - tones[one * 3 + 2]!, light = (r + g * 2 + b) / 4, off = Math.sqrt((r - light) ** 2 + (g - light) ** 2 + (b - light) ** 2) * 1.6 + Math.abs(light);
      if (off >= nearest[few - 1]!) continue;
      let n = few - 1;
      while (n > 0 && nearest[n - 1]! > off) { nearest[n] = nearest[n - 1]!; n -= 1; }
      nearest[n] = off;
    }
    const u = (at % cols + 0.5) / cols * 2 - 1, v = (Math.floor(at / cols) + 0.5) / rows * 2 - 1;
    matter[at] = Math.min(1, ramp(nearest[few - 1]!, 7, 60) * 0.75 + ramp(rough[at]!, usual * 1.5 + 4, usual * 1.5 + 45) * 0.6) * (1 - 0.25 * Math.min(1, (u * u + v * v) / 2));
  }
  const sums = new Float64Array((cols + 1) * (rows + 1));
  for (let row = 0; row < rows; row += 1) { let line = 0; for (let col = 0; col < cols; col += 1) { line += matter[row * cols + col]!; sums[(row + 1) * (cols + 1) + col + 1] = sums[row * (cols + 1) + col + 1]! + line; } }
  const mean = [0, 1, 2].map((c) => { const all = rim.map((at) => tones[at * 3 + c]!).sort((a, b) => a - b); return all[all.length >> 1]!; });
  return { small, scale, cell, cols, rows, matter, sums, box: thingsBox(matter, cols, rows, cell), words: wordsIn(small), isClear, color: colorText(mean) };
}

/** What is no larger is dust. */
const CRUMB = 5;
/** Around all that stands out and hangs together, without crumbs. */
function thingsBox(matter: Float32Array, cols: number, rows: number, cell: number): Box | null {
  const map = new Uint8Array(matter.length), queue = new Int32Array(matter.length), all: { readonly weight: number; readonly box: Box }[] = [];
  for (let start = 0; start < matter.length; start += 1) {
    if (map[start] || matter[start]! < 0.1) continue;
    let head = 0, tail = 1, weight = 0, left = cols, right = 0, top = rows, bottom = 0;
    queue[0] = start; map[start] = 1;
    while (head < tail) {
      const at = queue[head]!, x = at % cols, y = (at - x) / cols;
      head += 1; weight += matter[at]!; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
      for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) { const to = at + v * cols + u; if (x + u < 0 || x + u >= cols || y + v < 0 || y + v >= rows || map[to] || matter[to]! < 0.1) continue; map[to] = 1; queue[tail] = to; tail += 1; }
    }
    all.push({ weight, box: { left, top, right, bottom } });
  }
  const most = Math.max(0, ...all.map(({ weight }) => weight)), kept = all.filter(({ weight }) => weight > Math.max(1.5, Math.min(CRUMB, most * 0.015))).map(({ box }) => box);
  return aroundAll(kept.map(({ bottom, left, right, top }) => ({ left: left * cell, top: top * cell, right: right * cell, bottom: bottom * cell })));
}

/** Whether nearly all of the border has one color. */
function isRimEven({ cell, color, small: { data, height, width } }: Seen): boolean {
  const own = readColor(color), step = Math.max(2, Math.round(cell / 2)); let same = 0, all = 0;
  const look = (x: number, y: number): void => { const p = (y * width + x) * 4; all += 1; if ([0, 1, 2].every((c) => Math.abs(data[p + c]! - own[c]!) < 14)) same += 1; };
  for (let x = 0; x < width; x += step) { look(x, 1); look(x, height - 2); }
  for (let y = 0; y < height; y += step) { look(1, y); look(width - 2, y); }
  return same > all * 0.9;
}

const aroundAll = (all: readonly Box[]): Box | null => (all.length ? { left: Math.min(...all.map(({ left }) => left)), top: Math.min(...all.map(({ top }) => top)), right: Math.max(...all.map(({ right }) => right)), bottom: Math.max(...all.map(({ bottom }) => bottom)) } : null);

/** Where something lies in the photo, in its pixels. */
export function boxOf(thing: unknown, { left = 0, top = 0 }: Picture): Box {
  if (thing instanceof Mask) return thing.box;
  if (typeof thing === 'object' && thing !== null && 'data' in thing) { const one = thing as Picture; return { left: one.left - left, top: one.top - top, right: one.left - left + one.width, bottom: one.top - top + one.height }; }
  if (Array.isArray(thing) && thing.length && !isOutline(thing) && !boxIn(thing)) return aroundAll(thing.map((one) => boxOf(one, { left, top } as Picture)))!;
  if (isOutline(thing)) { const xs = thing.map(([x]) => x!), ys = thing.map(([, y]) => y!); return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }; }
  const box = boxIn(thing);
  if (!box) throw new Error('fit: {keep} takes what cutOut or maskOf gave of this photo, or a box [left, top, right, bottom].');
  return { left: box[0]!, top: box[1]!, right: box[2]!, bottom: box[3]! };
}

interface Asked { /** Where the middle of the foot of what stays is to stand, in shares of the frame. */ readonly at?: readonly [number, number]; readonly named: Box | null; readonly margin?: number; readonly size?: { readonly width: number; readonly height: number } }
/** A thing fills at most and at least so much of the frame; so much ground is left around it unless the photo had less. */
const PAGE = 8, FILLS_MOST = 0.84, FILLS_LEAST = 0.5, LOST = 0.42, MARGIN = 0.07;
/** So many cells of something that a side runs through weigh as much as all of what matters. */
const SHORT_WAY = 0.08, THROUGH = 40, ASKS_FROM = 0.3, ASKS_THROUGH = 0.5, STEPS = 30, PLACES = 24, ENLARGED = 1.6;

export function frameIn(seen: Seen, ratio: number, { at: place, margin, named, size }: Asked): Frame {
  const { cell, cols, isClear, rows, scale, small, sums, words } = seen, { height: H, width: W } = small, all = Math.max(1e-6, sums.at(-1)!), at = (value: number, most: number): number => Math.min(most, Math.max(0, Math.round(value / cell)));
  const held = (box: Box): number => { const l = at(box.left, cols), r = Math.max(l, at(box.right, cols)), t = at(box.top, rows), b = Math.max(t, at(box.bottom, rows)); return sums[b * (cols + 1) + r]! - sums[t * (cols + 1) + r]! - sums[b * (cols + 1) + l]! + sums[t * (cols + 1) + l]!; };
  const free = seen.box ? { left: seen.box.left, top: seen.box.top, right: W - seen.box.right, bottom: H - seen.box.bottom } : { left: W, top: H, right: W, bottom: H };
  const ends = Object.fromEntries(SIDES.map((side) => [side, endsAt(small, side, free[side])])) as Record<Side, Uint8Array>, limit = Object.fromEntries(SIDES.map((side) => [side, isPlain(small, side, free[side]) ? Infinity : (side === 'left' || side === 'right' ? W : H) * SHORT_WAY])) as Record<Side, number>;
  const summed = Object.fromEntries(Object.entries(ends).map(([side, line]) => { const out = new Int32Array(line.length + 1); line.forEach((one, n) => { out[n + 1] = out[n]! + one; }); return [side, out]; })) as Record<Side, Int32Array>;
  const reached = (side: Side, from: number, to: number): number => { const line = summed[side], a = Math.min(line.length - 1, Math.max(0, Math.round(from))), b = Math.min(line.length - 1, Math.max(a, Math.round(to))); return line[b]! - line[a]!; };
  const isEven = isClear || (['left', 'right', 'top', 'bottom'] as const).reduce((sum, side) => sum + reached(side, 0, 1e6) / ends[side].length / 4, 0) < 0.2;
  /** A poster, a card, a page: words from one side to the other, and all of them count. */
  const printed = aroundAll(words), isPage = words.length >= PAGE && printed !== null && printed.right - printed.left > W * 0.55 && printed.bottom - printed.top > H * 0.5;
  const stays = named ? { left: named.left * scale, top: named.top * scale, right: named.right * scale, bottom: named.bottom * scale } : isEven ? aroundAll([...(seen.box ? [seen.box] : []), ...words]) : isPage ? printed : null;
  const wide = stays ? stays.right - stays.left : 0, high = stays ? stays.bottom - stays.top : 0, filled = stays ? Math.max(wide / W, high / H) : 0, target = margin === undefined ? Math.min(FILLS_MOST, Math.max(FILLS_LEAST, filled)) : 1 - 2 * margin;
  // From the smallest frame that holds what stays to the one that holds all of the photo.
  const whole = Math.max(W, H * ratio), least = stays ? Math.max(wide, high * ratio) : Math.min(W, H * ratio) * 0.8, asked = size ? size.width * scale / ENLARGED : 0, /** So wide that it stays sharp at the size asked for, if the thing does not get lost in it. */ wants = asked && (!stays || Math.max(wide / asked, high * ratio / asked) >= LOST) ? asked : 0;
  let best: { readonly box: Box; readonly cost: number; readonly loses: number; readonly more: number; readonly crops: number; readonly through: number; readonly cutsWords: boolean } | null = null;
  const weigh = (left: number, top: number, w: number): void => {
    const h = w / ratio, box = { left, top, right: left + w, bottom: top + h }, inW = Math.min(W, box.right) - Math.max(0, left), inH = Math.min(H, box.bottom) - Math.max(0, top);
    if (inW < 4 || inH < 4) return;
    let cost = 0;
    if (!isClear) {
      if (-left > limit.left || -top > limit.top || box.right - W > limit.right || box.bottom - H > limit.bottom) return;
      if (left < -0.5 && reached('left', top, box.bottom)) return;
      if (box.right > W + 0.5 && reached('right', top, box.bottom)) return;
      if (top < -0.5 && reached('top', left, box.right)) return;
      if (box.bottom > H + 0.5 && reached('bottom', left, box.right)) return;
    }
    const loses = 1 - held(box) / all, more = 1 - inW * inH / (w * h), crops = 1 - inW * inH / (W * H);
    let through = 0;
    // What a side of the frame runs through, where it lies in the photo.
    const line = cell * 1.5;
    if (left > 1) through += held({ left: left - line, right: left + line, top, bottom: box.bottom }) / (THROUGH * 3);
    if (box.right < W - 1) through += held({ left: box.right - line, right: box.right + line, top, bottom: box.bottom }) / (THROUGH * 3);
    if (top > 1) through += held({ left, right: box.right, top: top - line, bottom: top + line }) / (THROUGH * 3);
    if (box.bottom < H - 1) through += held({ left, right: box.right, top: box.bottom - line, bottom: box.bottom + line }) / (THROUGH * 3);
    let cutsWords = false, lost = 0;
    for (const one of words) { const w = Math.min(one.right, box.right) - Math.max(one.left, left), h = Math.min(one.bottom, box.bottom) - Math.max(one.top, top), share = w > 0 && h > 0 ? w * h / ((one.right - one.left) * (one.bottom - one.top)) : 0; if (share < 0.05) lost += 1; else if (share < 0.99) cutsWords = true; }
    cost += (cutsWords ? 1.5 : 0) + (words.length ? lost / words.length * 0.5 : 0);
    if (stays) {
      const short = Math.min(w, h), want = margin ?? MARGIN;
      for (const [gap, had] of [[stays.left - left, stays.left], [stays.top - top, stays.top], [box.right - stays.right, W - stays.right], [box.bottom - stays.bottom, H - stays.bottom]] as const) {
        if (gap < -1) cost += 4 + 10 * -gap / short;
        else if (gap < short * want) cost += (had < cell * 1.5 && gap <= had + 1 ? 0.2 : 2) * (1 - gap / (short * want));
      }
      const fills = Math.max(wide / w, high / h), offX = ((stays.left + stays.right) / 2 - left) / w - (place?.[0] ?? 0.5), offY = place ? (stays.bottom - top) / h - place[1] : ((stays.top + stays.bottom) / 2 - top) / h - 0.5;
      cost += Math.abs(Math.log(fills / target)) * 0.9 + (place ? 10 : 1) * (offX * offX * 6 + offY * offY * 4) + (named ? loses * 0.4 + through * 0.5 : through * 1.5) + more * 0.25 + crops * 0.12;
    } else cost += loses * 2.2 + through * 1.1 + crops * 0.35 + more * 0.3;
    if (wants && w < wants) cost += (wants / w - 1) * 2;
    if (!best || cost < best.cost) best = { box, cost, loses, more, crops, through, cutsWords };
  };
  const spots = (long: number, w: number, center: number | null, own?: number): number[] => { const low = Math.min(0, long - w), high = Math.max(0, long - w), out = [0, long - w, (long - w) / 2]; for (let n = 0; n <= PLACES; n += 1) out.push(low + (high - low) * n / PLACES); if (center !== null) for (const share of [0.5, 0.48, 0.52, 0.46, 0.54, 0.56]) out.push(center - w * share); if (own !== undefined) out.push(own); return out; };
  const top = Math.max(whole, least * 1.02, stays ? Math.max(wide, high * ratio) / Math.max(0.2, target) * 1.1 : 0, Math.min(wants, whole * 1.6)), widths = [W, H * ratio, whole, ...(stays ? [Math.max(wide, high * ratio) / target] : []), ...(wants > least ? [wants] : []), ...Array.from({ length: STEPS + 1 }, (_, n) => least * (top / least) ** (n / STEPS))];
  for (const w of new Set(widths)) if (w >= Math.min(8, W)) for (const x of spots(W, w, stays ? (stays.left + stays.right) / 2 : null, stays && place ? (stays.left + stays.right) / 2 - w * place[0] : undefined)) for (const y of spots(H, w / ratio, stays ? (stays.top + stays.bottom) / 2 : null, stays && place ? stays.bottom - w / ratio * place[1] : undefined)) weigh(x, y, w);
  const room = Object.fromEntries(SIDES.map((side) => [side, free[side] / scale])) as Record<Side, number>;
  const found = best as { readonly box: Box; readonly cost: number; readonly loses: number; readonly more: number; readonly crops: number; readonly through: number; readonly cutsWords: boolean } | null, real = (box: Box): Box => { const w = (box.right - box.left) / scale, left = box.left / scale, up = box.top / scale, ownW = size ? w : Math.round(w), ownH = size ? w / ratio : Math.round(w / ratio); return { left, top: up, right: left + ownW, bottom: up + ownH }; };
  const cuts = found && stays ? ([['left', stays.left - found.box.left], ['top', stays.top - found.box.top], ['right', found.box.right - stays.right], ['bottom', found.box.bottom - stays.bottom]] as const).filter(([, gap]) => gap < -cell * 1.5).map(([side]) => side) : [];
  // Nothing can be cut away and nothing go on: all of it on a plain band.
  if (!found || cuts.length) { const w = whole, h = whole / ratio; return { ...real({ left: (W - w) / 2, top: (H - h) / 2, right: (W + w) / 2, bottom: (H + h) / 2 }), loses: 0, crops: 0, more: 1 - W * H / (w * h), sure: 0.4, stays: null, cutsOff: [], cutsWords: false, isLaid: true, asks: false, isClear, color: isEven || isRimEven(seen) ? seen.color : '#ffffff', bare: room }; }
  return { ...real(found.box), loses: found.loses, crops: found.crops, more: found.more, sure: 0.95 - (stays ? 0 : found.loses * 0.8 + found.through * 0.4) - (found.cutsWords ? 0.35 : 0) - (found.more > 0.4 ? 0.1 : 0), stays: stays && { left: stays.left / scale, top: stays.top / scale, right: stays.right / scale, bottom: stays.bottom / scale }, cutsOff: cuts, cutsWords: found.cutsWords, isLaid: false, asks: !stays && (found.cutsWords || found.loses > ASKS_FROM || found.through > ASKS_THROUGH), isClear, color: seen.color, bare: room };
}
