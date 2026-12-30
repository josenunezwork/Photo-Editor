/** Several photos on one sheet with their numbers, names or prices, and one photo with a strip of words below it. */
import { checkedPicture, colorText, cut, fill, inRange, readColor, resize, type Box, type Picture, type Rgb } from '@/lib/automation/programBox/kit/pictures';
import { deskOf, isAmount, type Desk, type Free, type Letters } from './lettering';
import { letter, rounded, shape } from './paint';
import { around, Calm } from './place';
import { fromHsl, lightOf, mean, readable, samples, toHsl } from './tones';
import { breaksOf, Type, typeset, type Block, type Row } from './type';

function lay(into: Picture, one: Picture, left: number, top: number): void {
  for (let y = 0; y < one.height; y += 1) into.data.set(one.data.subarray(y * one.width * 4, (y + 1) * one.width * 4), ((y + top) * into.width + left) * 4);
}
/** `inside`: where the photo itself lies in its frame. */
interface Framed { readonly picture: Picture; readonly inside: Box }
/** The photo in a frame of that shape. Only ground is cut away: where that would touch what is to be seen, all of it stays, on ground of its own color. */
function framed(photo: Picture, width: number, height: number, keep: Box | null, ground: string): Framed {
  const isWide = photo.width / photo.height > width / height, long = isWide ? photo.width : photo.height, side = isWide ? photo.height * width / height : photo.width * height / width, calm = new Calm(photo);
  const strip = (from: number, to: number): Box => (isWide ? { left: from, right: to, top: 0, bottom: photo.height } : { left: 0, right: photo.width, top: from, bottom: to }), all = calm.at(strip(0, long)).busy;
  const held = (from: number, to: number): number => (all ? calm.at(strip(from, to)).busy / all : 1), bands = [...Array(40).keys()].map((n) => held(long * n / 40, long * (n + 1) / 40)), sum = bands.reduce((total, one) => total + one, 0), center = sum ? long * bands.reduce((total, one, n) => total + one * (n + 0.5), 0) / 40 / sum : long / 2;
  // What is to be seen comes to the middle, unless more of it fits in elsewhere.
  const ways = [center - side / 2, ...[...Array(21).keys()].map((n) => (long - side) * n / 20)].map((from) => Math.min(long - side, Math.max(0, from))).map((from) => ({ from, share: held(from, from + side) })), best = ways.reduce((one, other) => (other.share > one.share + 0.03 ? other : one)), most = best.share;
  let start = best.from;
  if (keep) start = Math.min(long - side, Math.max(0, (isWide ? keep.left + keep.right : keep.top + keep.bottom) / 2 - side / 2));
  const isWhole = keep ? (isWide ? keep.left >= start && keep.right <= start + side : keep.top >= start && keep.bottom <= start + side) : side > long * 0.88 || most > 0.86;
  if (isWhole) return { inside: { left: 0, top: 0, right: width, bottom: height }, picture: resize(cut(photo, isWide ? { left: Math.round(start), right: Math.round(start + side), top: 0, bottom: photo.height } : { left: 0, right: photo.width, top: Math.round(start), bottom: Math.round(start + side) }), { width, height, fit: 'stretch' }) };
  // An even ground goes on to the frame unseen; a photo with a busy edge lies on the paper of the page.
  const small = resize(photo, { width, height, fit: 'inside' }), rim = Math.max(1, Math.round((isWide ? photo.height : photo.width) * 0.02)), rims = isWide ? [{ left: 0, top: 0, right: photo.width, bottom: rim }, { left: 0, top: photo.height - rim, right: photo.width, bottom: photo.height }] : [{ left: 0, top: 0, right: rim, bottom: photo.height }, { left: photo.width - rim, top: 0, right: photo.width, bottom: photo.height }];
  const edge = rims.flatMap((box) => samples(photo, box)), even = mean(edge), isEven = edge.filter((one) => one.every((value, n) => Math.abs(value - even[n]!) < 7)).length > edge.length * 0.97, out = fill(width, height, isEven ? colorText(even) : ground);
  const x = Math.round((width - small.width) / 2), y = Math.round((height - small.height) / 2);
  lay(out, small, x, y);
  return { picture: out, inside: isEven ? { left: 0, top: 0, right: width, bottom: height } : { left: x, top: y, right: x + small.width, bottom: y + small.height } };
}
const put = (type: Type, into: Picture, block: Block, unit: number, left: number, top: number, color: Rgb, accent = color): void => { for (const one of type.draw(block, unit, left, top)) letter(into, one.picture, one.left, one.top, one.cell.role === 'accent' ? accent : color); };

type Label = string | number | readonly (string | number)[];
export interface Sheet { readonly labels?: readonly Label[]; readonly columns?: number; readonly width?: number; readonly height?: number; readonly color?: string; readonly on?: boolean; readonly look?: Free['look'] }
export function sheet(letters: Letters, photos: readonly Picture[], { color = '#ffffff', columns, height, labels = [], look = 'modern', on = false, width }: Sheet = {}): Picture {
  const called = "sheet(photos, {labels: ['1', '2']})";
  if (!Array.isArray(photos) || !photos.length) throw new Error(`${called} takes a list of photos.`);
  const all = (photos as readonly Picture[]).map(checkedPicture), count = all.length;
  if (labels.length && labels.length !== count) throw new Error(`${called}: ${count.toString()} photos need as many labels, not ${labels.length.toString()}.`);
  const across = columns ?? (count <= 3 ? count : count === 4 ? 2 : Math.ceil(Math.sqrt(count * 1.1))), rows = Math.ceil(count / inRange(across, 1, 40, 'columns')), ratios = all.map((one) => one.width / one.height).sort((one, other) => one - other), middle = ratios[Math.floor((count - 1) / 2)]!, evens = Math.sqrt(ratios[0]! * ratios.at(-1)!), ratio = ratios.at(-1)! / ratios[0]! > 1.45 && count < 7 ? evens : middle;
  const own = Math.min(...all.map((one) => one.width)), full = Math.round(inRange(width ?? Math.min(count <= 3 ? 3600 : 3000, own * across * 1.1), 200, 12_000, 'width')), type = new Type(letters, look), texts = labels.map((label) => (Array.isArray(label) ? label as readonly (string | number)[] : [label as string | number]).map((one) => typeset(String(one))));
  const rowsOf = (lines: readonly string[]): Row[] => lines.map((text, n) => ({ gap: n ? 0.1 : 0, cells: [{ text, size: n ? 0.78 : 1, weight: n ? 500 : 600 }] })), blocks = texts.map((lines) => type.block(rowsOf(lines), 'left'));
  const isNumbers = texts.every(([one, more]) => more === undefined && /^\d{1,3}$/u.test(one!)), measure = (w: number, shape = ratio): { readonly cell: number; readonly gap: number; readonly margin: number; readonly tall: number; readonly under: number; readonly unit: number; readonly all: number } => {
    const margin = Math.round(w * 0.035), gap = Math.round(w * (across > 3 ? 0.022 : 0.026)), cell = Math.floor((w - margin * 2 - gap * (across - 1)) / across), tall = Math.round(cell / shape), unit = Math.min(cell * (on ? (across > 2 ? 0.085 : 0.055) : isNumbers ? (across > 2 ? 0.15 : 0.08) : across > 2 ? 0.12 : 0.06), ...blocks.map((block) => cell * (on ? 0.7 : 1) / block.width)), under = blocks.length && !on ? Math.round(Math.max(...blocks.map((block) => block.height)) * unit + unit * 0.7) : 0;
    return { cell, gap, margin, tall, under, unit, all: margin * 2 + rows * (tall + under) + (rows - 1) * Math.round(gap * (under ? 1.5 : 1)) };
  };
  let inner = full, plan = measure(inner);
  // On a page of a given size the frames grow or shrink to fill it, as far as photos bear it.
  let frame = ratio;
  if (height !== undefined) { const free = (height - plan.all) / rows; frame = Math.min(ratio * 1.35, Math.max(ratio * 0.75, plan.cell / Math.max(1, plan.tall + free))); plan = measure(inner, frame); }
  while (height !== undefined && plan.all > height && inner > 200) { inner = Math.floor(inner * 0.98); plan = measure(inner, frame); }
  const out = fill(full, height ?? plan.all, color), ground = lightOf(readColor(color)), ink: Rgb = ground > 0.3 ? [28, 27, 26] : [250, 249, 247], x0 = Math.round((full - inner) / 2) + plan.margin, y0 = Math.round((out.height - plan.all) / 2) + plan.margin;
  const cells = all.map((photo) => framed(photo, plan.cell, plan.tall, null, color)), pad = plan.unit * 0.72, off = Math.round(plan.cell * 0.035), sized = blocks.map((block): readonly [number, number] => [block.width * plan.unit + pad * 2, block.height * plan.unit + pad * 1.3]);
  // On the photos all labels lie in the same corner, the one where they cover least.
  const corners = [[0, 0], [1, 0], [0, 1], [1, 1]] as const, calms = on ? cells.map(({ picture }) => new Calm(picture)) : [], boxAt = ([right, low]: readonly [number, number], n: number): Box => { const [w, h] = sized[n]!, { inside } = cells[n]!, x = right ? inside.right - off - w : inside.left + off, y = low ? inside.bottom - off - h : inside.top + off; return { left: x, top: y, right: x + w, bottom: y + h }; };
  const covered = corners.map((corner) => blocks.length ? calms.reduce((most, calm, n) => Math.max(most, calm.at(boxAt(corner, n)).rough), 0) : 0), corner = corners[covered.findIndex((one) => one <= Math.min(...covered) + 0.012)]!;
  for (const [n, cell] of cells.entries()) {
    // A last row that is not full stays on the left, under the others.
    const left = x0 + (n % across) * (plan.cell + plan.gap), top = y0 + Math.floor(n / across) * (plan.tall + plan.under + Math.round(plan.gap * (plan.under ? 1.5 : 1))), block = blocks[n];
    lay(out, cell.picture, left, top);
    if (!block) continue;
    if (!on) { put(type, out, block, plan.unit, left, top + plan.tall + plan.unit * 0.6, ink); continue; }
    const inside = boxAt(corner, n), box = { left: left + inside.left, top: top + inside.top, right: left + inside.right, bottom: top + inside.bottom };
    shape(out, box, [252, 251, 249], rounded(box, (box.bottom - box.top) / 2), 0.94);
    put(type, out, block, plan.unit, box.left + pad, box.top + pad * 0.65, [28, 27, 26]);
  }
  return out;
}

export interface Post extends Free { readonly width?: number; readonly height?: number }
/** The photo above, the words on a strip in a pale tone of its ground: a price stands on the right, on one line with the first words. */
export function post(letters: Letters, photo: Picture, lines: string | readonly string[], how: Post = {}): Picture {
  const called = "write(photo, ['Back in stock', '$32'], {as: 'strip', keep, width: 1080, height: 1080})", { color } = how, words = (Array.isArray(lines) ? lines as readonly string[] : [lines as string]).map((one) => typeset(String(one).trim())).filter(Boolean);
  if (!words.length) throw new Error(`${called} needs its words.`);
  const from: Desk = deskOf(letters, photo, how, called), { tones, type } = from, price = words.length > 1 && isAmount(words.at(-1)!) ? words.at(-1)! : null, said = price ? words.slice(0, -1) : words;
  // Without a size the photo stays whole and as wide as it is, and the strip comes below it.
  const share = 0.17 + 0.045 * (said.length - 1), width = how.width ?? (how.height === undefined ? photo.width : 1080), below = photo.height + width * share, height = how.height ?? (how.width === undefined ? Math.round(below >= width ? below : photo.height / (1 - share)) : 1080);
  inRange(width, 200, 12_000, 'width'); inRange(height, 200, 12_000, 'height');
  // Boxes read off a small picture are often a little narrow: some air around them, so that no heel or handle is cut off.
  const near = from.things.length ? around(from.things) : null, airX = near ? (near.right - near.left) * 0.06 : 0, airY = near ? (near.bottom - near.top) * 0.06 : 0, thing = near && { left: Math.max(0, near.left - airX), right: Math.min(photo.width, near.right + airX), top: Math.max(0, near.top - airY), bottom: Math.min(photo.height, near.bottom + airY) };
  const most = Math.min(height * 0.32, Math.min(width, height) * share), margin = Math.round(width * 0.06), rim = Math.round(photo.height * 0.12), [h, s] = toHsl(mean([...samples(photo, { left: 0, top: 0, right: photo.width, bottom: rim }), ...samples(photo, { left: 0, top: photo.height - rim, right: photo.width, bottom: photo.height })]));
  // The strip gives way a little before the photo would have to leave its frame.
  const fits = (part: number): boolean => { const high = height - most * part, isWide = photo.width / photo.height > width / high; return !thing || (isWide ? thing.right - thing.left <= photo.height * width / high : thing.bottom - thing.top <= photo.width * high / width); };
  const strip = Math.round(most * ([1, 0.92, 0.84, 0.78].find(fits) ?? 1)), high = height - strip;
  const paper = color ? readColor(color) : fromHsl(h, Math.min(s * 1.2, 0.5), 0.935), ink = lightOf(paper) > 0.3 ? tones.dark : tones.light, out = fill(width, height, colorText(paper)), room = width - margin * 2;
  lay(out, framed(photo, width, high, thing, colorText(paper)).picture, 0, 0);
  const rowsOf = (some: readonly string[]): Row[] => some.map((text, n) => ({ gap: n ? 0.12 : 0, cells: [{ text, size: n ? 0.62 : 1, weight: n ? 500 : 600 }] }));
  const right = price ? type.block([{ cells: [{ text: price, size: 1, weight: 600, role: 'accent' }] }], 'right') : null, broken = said.length === 1 && !price ? breaksOf(said[0]!, 2) : [said], left = broken.map((one) => type.block(rowsOf(one), price ? 'left' : 'center'));
  const sizeOf = (block: Block): number => Math.min(strip * (said.length > 1 ? 0.3 : 0.34), strip * 0.62 / block.height, room / (block.width + (right ? right.width + 1 : 0))), block = left.reduce((best, one) => (sizeOf(one) > sizeOf(best) * 1.25 ? one : best)), unit = sizeOf(block);
  const top = high + (strip - block.height * unit) / 2, accent = tones.accent ? readable(tones.accent, lightOf(paper), 4.5) ?? ink : ink;
  put(type, out, block, unit, right ? margin : (width - block.width * unit) / 2, top, ink);
  if (right) put(type, out, right, unit, width - margin - right.width * unit, top + (block.pieces[0]!.base - right.pieces[0]!.base) * unit, ink, accent);
  return out;
}
