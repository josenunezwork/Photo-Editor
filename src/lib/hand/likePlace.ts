import { parseHandSeen, readHandPlan, type HandSeen, type HandStroke } from './contract';
import { measurePoints } from './look';
import { LINEAR, middleOfList, shrunk, toByte } from './patch';
import { coverAlong, coverInside, curveThrough, rectAround } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';
import { ovalOf, shadeUnder } from './softLight';

/**
 * "like": a stroke points at a place that is as it should be, instead of guessing numbers. Programs see well where the neck
 * is and badly how many stops the face lacks. What is measured there becomes the stroke's own "amount", "color" or "size"
 * before it is played, so the stroke that is kept says exactly what was done.
 */
type Raw = Readonly<Record<string, unknown>>;
type Rgb = readonly [number, number, number];
export type LikeAnswer = { readonly stroke: Raw; readonly told: string } | { readonly wrong: string };

/** What is measured at "like", for each tool that takes it; what is given beside it counts for nothing. A line that goes on is even, whatever pen is named. */
const MEASURED: Readonly<Record<string, readonly string[] | undefined>> = { lighten: ['amount', 'even'], darken: ['amount', 'even'], tint: ['color'], paint: ['color', 'size', 'pen', 'taper', 'soft'] };
/** Less than so many stops is no difference anybody sees. */
const SAME_LIGHT = 0.08;
/** Beyond this a place falls apart into noise, and the point was more likely on something else, or in the sun. */
const MOST_STOPS = 1.6;
/** Light that is missing on a face or a thing ends softly. This share of the place's shorter side is the least over which it fades: a narrower rim shows as a line. */
const LEAST_FADE = 0.2;
/** Channels that lie no farther apart than this are gray. */
const GRAY = 8;
/** Where so much of a place is as good as white, light has washed it out: white stays white there, and only what lies under it gets darker. "like" is other stuff there more often than not, so it only says that something is to be done, up to so many stops. */
const WHITE = 0.9, MUCH_WHITE = 0.1, MOST_FOR_WASHED = 1.8;
/** Stops on the scale on which nothing gets whiter than white. */
const underWhite = (light: number): number => Math.log2(light / Math.max(0.01, 1 - light));
const lightOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const hexOf = (color: readonly number[]): string => `#${color.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const apart = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

/** The middle light under a stroke, 0 to 1, how much of it is white, and whether most of it has no color. */
function lightUnder(photo: HandPhoto, stroke: HandStroke): { readonly light: number; readonly white: number; readonly gray: boolean } | null {
  const line = stroke.corners ? stroke.path : curveThrough(stroke.path, stroke.area), step = Math.max(1, Math.floor(Math.max(photo.width, photo.height) / 1500));
  const small = { width: Math.ceil(photo.width / step), height: Math.ceil(photo.height / step) }, there = line.map((p) => ({ x: p.x / step, y: p.y / step }));
  const cover = stroke.area ? coverInside(there, 0, small) : coverAlong(there, stroke.size / step, 0, small), seen: number[] = [], colors: number[] = [];
  if (!cover) return null;
  for (let i = 0; i < cover.data.length; i += 1) if (cover.data[i]! > 0.6) {
    const at = (Math.min(photo.height - 1, (cover.rect.y + Math.floor(i / cover.rect.w)) * step) * photo.width + Math.min(photo.width - 1, (cover.rect.x + i % cover.rect.w) * step)) * 4;
    seen.push(lightOf(LINEAR[photo.data[at]!]!, LINEAR[photo.data[at + 1]!]!, LINEAR[photo.data[at + 2]!]!));
    colors.push(Math.max(photo.data[at]!, photo.data[at + 1]!, photo.data[at + 2]!) - Math.min(photo.data[at]!, photo.data[at + 1]!, photo.data[at + 2]!));
  }
  return seen.length ? { gray: middleOfList(colors) < GRAY, white: seen.filter((v) => v > WHITE).length / seen.length, light: Math.max(0.002, middleOfList(seen)) } : null;
}

/**
 * The middle light of the stuff the point lies on, outside the stroke: from the point over whatever goes on in the same color.
 * One pixel would say more about a fold or the shade under a chin than about the neck.
 */
function lightOfStuff(photo: HandPhoto, stroke: HandStroke, at: HandPoint): number {
  const k = Math.max(1, Math.max(photo.width, photo.height) / 500), { width: w, height: h, data } = shrunk(photo, { x: 0, y: 0, w: photo.width, h: photo.height }, k), kx = photo.width / w, ky = photo.height / h;
  const own = stroke.area ? coverInside((stroke.corners ? stroke.path : curveThrough(stroke.path, true)).map((p) => ({ x: p.x / kx, y: p.y / ky })), 0, { width: w, height: h }) : null;
  const inside = (x: number, y: number) => own !== null && x >= own.rect.x && y >= own.rect.y && x < own.rect.x + own.rect.w && y < own.rect.y + own.rect.h && own.data[(y - own.rect.y) * own.rect.w + x - own.rect.x]! > 0.1;
  const stuff = (i: number) => { const [r, g, b] = [0, 1, 2].map((c) => LINEAR[data[i * 4 + c]!]! + 0.004) as [number, number, number]; return { hue: [Math.log(r / g), Math.log(b / g)] as const, light: Math.max(0.002, lightOf(r, g, b) - 0.004) }; };
  const first = Math.min(h - 1, Math.round(at.y / ky)) * w + Math.min(w - 1, Math.round(at.x / kx)), like = stuff(first), seen = new Uint8Array(w * h), list = [first], lights: number[] = [];
  seen[first] = 1;
  for (let i = list.pop(); i !== undefined; i = list.pop()) {
    const { light } = stuff(i), x = i % w, y = (i - x) / w;
    lights.push(light);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy, next = ny * w + nx;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[next] || inside(nx, ny)) continue;
      const one = stuff(next);
      if (Math.hypot(one.hue[0] - like.hue[0], one.hue[1] - like.hue[1]) > 0.2 || Math.abs(Math.log2(one.light / light)) > 0.5) continue;
      seen[next] = 1; list.push(next);
    }
  }
  return middleOfList(lights);
}

/** An end of a line that breaks off: its middle, where it was heading, and how wide it is. */
interface LineEnd { readonly at: HandPoint; readonly to: HandPoint; readonly wide: number; readonly color: Rgb }

/** The end nearest to `gap` of the piece of line that `inside` marks, or null where that is no line. */
function endOf(piece: readonly HandPoint[], gap: HandPoint, colorAt: (p: HandPoint) => Rgb): LineEnd | null {
  const near = piece.reduce((best, p) => (Math.hypot(p.x - gap.x, p.y - gap.y) < Math.hypot(best.x - gap.x, best.y - gap.y) ? p : best));
  let reach = 24, wide = 4, part: HandPoint[] = [];
  for (let round = 0; round < 6; round += 1) {
    part = piece.filter((p) => Math.hypot(p.x - near.x, p.y - near.y) <= reach);
    wide = Math.max(1, part.length / reach);
    reach = Math.max(8, 4 * wide);
  }
  if (part.length < 12) return null;
  const x = part.reduce((sum, p) => sum + p.x, 0) / part.length, y = part.reduce((sum, p) => sum + p.y, 0) / part.length;
  let xx = 0, xy = 0, yy = 0;
  for (const p of part) { xx += (p.x - x) ** 2; xy += (p.x - x) * (p.y - y); yy += (p.y - y) ** 2; }
  const turn = Math.atan2(2 * xy, xx - yy) / 2, sign = Math.cos(turn) * (near.x - x) + Math.sin(turn) * (near.y - y) < 0 ? -1 : 1, to = { x: Math.cos(turn) * sign, y: Math.sin(turn) * sign };
  // Across the way the piece must be much narrower than along it, or it is a spot.
  const along = part.map((p) => (p.x - x) * to.x + (p.y - y) * to.y).sort((a, b) => a - b), across = part.map((p) => Math.abs((p.y - y) * to.x - (p.x - x) * to.y)).sort((a, b) => a - b), length = along.at(-1)! - along[0]!, half = across[Math.floor(across.length * 0.95)]!;
  if (length < 3 * half) return null;
  const colors = part.map(colorAt), end = along[Math.floor(along.length * 0.97)]!;
  return { at: { x: x + to.x * end, y: y + to.y * end }, to, wide: Math.max(1, 2 * half / 0.95), color: [0, 1, 2].map((c) => middleOfList(colors.map((one) => one[c]!))) as unknown as Rgb };
}

/** The mean of three by three pixels. */
function boxBlurred(data: Uint8ClampedArray, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += data[(Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))) * 4 + c]!;
    out[(y * w + x) * 3 + c] = sum / 9;
  }
  return out;
}

/** The missing piece of a line: as wide, of the same color, and leaving both ends the way they were heading. */
function lineBetween(photo: HandPhoto, stroke: HandStroke, like: HandPoint): { readonly path: readonly (readonly [number, number, number])[]; readonly size: number; readonly color: Rgb; readonly both: boolean } | null {
  const rect = rectAround([...stroke.path, like], 60 * Math.max(1, stroke.scale), photo);
  if (!rect) return null;
  const k = Math.max(1, Math.max(rect.w, rect.h) / 1400), view = shrunk(photo, rect, k), { width: w, height: h, data } = view, kx = rect.w / w, ky = rect.h / h;
  const small = (p: HandPoint) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky }), rgb = (at: number): Rgb => [data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!], colorAt = (p: HandPoint) => rgb(Math.round(p.y) * w + Math.round(p.x));
  const seed = small(like), far = Math.max(0, Math.min(h - 1, Math.round(seed.y))) * w + Math.max(0, Math.min(w - 1, Math.round(seed.x)));
  const ground = [0, 1, 2].map((c) => middleOfList(Array.from({ length: Math.ceil(w * h / 97) }, (_, i) => data[i * 97 * 4 + c]!)));
  // The point may lie a little beside the line: the place near it that is least like the ground is the line. On rough ground a place says more than a pixel.
  const calm = boxBlurred(data, w, h), calmAt = (at: number): Rgb => [calm[at * 3]!, calm[at * 3 + 1]!, calm[at * 3 + 2]!];
  let start = far, most = -1;
  for (let dy = -8; dy <= 8; dy += 1) for (let dx = -8; dx <= 8; dx += 1) {
    const at = far + dy * w + dx;
    if (at < 0 || at >= w * h) continue;
    const unlike = apart(calmAt(at), ground) - 3 * Math.hypot(dx, dy);
    if (unlike > most) { most = unlike; start = at; }
  }
  const ink = calmAt(start);
  if (apart(ink, ground) < 24) return null;
  const isInk = (at: number) => apart(calmAt(at), ink) < 0.5 * apart(calmAt(at), ground), taken = new Uint8Array(w * h);
  const pieceFrom = (from: number): HandPoint[] => {
    const list = [from], out: HandPoint[] = [];
    taken[from] = 1;
    for (let at = list.pop(); at !== undefined; at = list.pop()) {
      const x = at % w, y = (at - x) / w;
      out.push({ x, y });
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) { const nx = x + dx, ny = y + dy, next = ny * w + nx; if (nx >= 0 && ny >= 0 && nx < w && ny < h && !taken[next] && isInk(next)) { taken[next] = 1; list.push(next); } }
    }
    return out;
  };
  const hint = stroke.path.map(small), here = pieceFrom(start), from = (p: HandPoint) => here.reduce((least, q) => Math.min(least, Math.hypot(p.x - q.x, p.y - q.y)), Infinity), way = from(hint[0]!) <= from(hint.at(-1)!) ? hint : [...hint].reverse();
  const gap = { x: (way[0]!.x + way.at(-1)!.x) / 2, y: (way[0]!.y + way.at(-1)!.y) / 2 }, first = endOf(here, gap, colorAt);
  if (!first) return null;
  // A line stands out from what lies on both sides of it; an even wall that only changes slowly has none.
  const beside = [-1.5, 1.5].map((side) => apart(first.color, [0, 1, 2].map((c) => middleOfList([1, 2, 3].map((back) => {
    const x = first.at.x - first.to.x * first.wide * back - first.to.y * first.wide * side, y = first.at.y - first.to.y * first.wide * back + first.to.x * first.wide * side;
    return colorAt({ x: Math.max(0, Math.min(w - 1, x)), y: Math.max(0, Math.min(h - 1, y)) })[c]!;
  })))));
  if (Math.min(...beside) < 20) return null;
  let last: LineEnd | null = null;
  const goal = way.at(-1)!, search = Math.max(3 * first.wide, 40 * Math.max(1, stroke.scale) / k);
  const spots = Array.from({ length: w * h }, (_, at) => at).filter((at) => !taken[at] && Math.hypot(at % w - goal.x, Math.floor(at / w) - goal.y) < search && isInk(at)).sort((a, b) => Math.hypot(a % w - goal.x, Math.floor(a / w) - goal.y) - Math.hypot(b % w - goal.x, Math.floor(b / w) - goal.y));
  for (const at of spots) {
    if (taken[at]) continue;
    const piece = pieceFrom(at), end = piece.length > first.wide * first.wide ? endOf(piece, gap, colorAt) : null;
    if (end && end.wide < 2.5 * first.wide && end.wide > first.wide / 2.5) { last = end; break; }
  }
  const size = Math.max(first.wide, last?.wide ?? 0), back = (p: HandPoint, press: number) => [rect.x + p.x * kx, rect.y + p.y * ky, Math.min(1, press)] as const, inside = ({ at, to, wide }: LineEnd) => ({ x: at.x - to.x * wide * 0.6, y: at.y - to.y * wide * 0.6 });
  if (!last) return { path: [back(inside(first), 1), ...way.slice(1).map((p) => back(p, 1))], size: size * kx, color: first.color, both: false };
  const a = inside(first), b = inside(last), pull = Math.hypot(b.x - a.x, b.y - a.y), end = last;
  const path = Array.from({ length: 13 }, (_, i) => {
    const t = i / 12, t2 = t * t, t3 = t2 * t, on = (p: number, d: number, q: number, e: number) => (2 * t3 - 3 * t2 + 1) * p + (t3 - 2 * t2 + t) * d * pull + (3 * t2 - 2 * t3) * q - (t3 - t2) * e * pull;
    return back({ x: on(a.x, first.to.x, b.x, end.to.x), y: on(a.y, first.to.y, b.y, end.to.y) }, (first.wide + (end.wide - first.wide) * t) / size);
  });
  return { path, size: size * kx, color: first.color.map((v, c) => Math.round((v + end.color[c]!) / 2)) as unknown as Rgb, both: true };
}

/** Puts what is measured at "like" into the stroke. `seen` is that of the plan; the stroke's own counts first. */
export function strokeLike(photo: HandPhoto, raw: Raw, seen: HandSeen | undefined): LikeAnswer {
  const tool = String(raw.tool), measured = MEASURED[tool], { like, ...stroke } = Object.fromEntries(Object.entries(raw).filter(([name]) => !measured?.includes(name))) as Raw, own = stroke.seen === undefined ? seen : parseHandSeen(stroke.seen) ?? undefined;
  if (!measured) return { wrong: `"like" is for ${Object.keys(MEASURED).join(', ')}.` };
  if (!Array.isArray(like) || like.length !== 2 || !like.every((v) => typeof v === 'number' && Number.isFinite(v))) return { wrong: '"like" is one point [x, y] on what already looks as it should.' };
  const probe = { ...stroke, ...(tool === 'paint' ? { color: '#000000', size: 1 } : tool === 'tint' ? { color: '#000000' } : { amount: 0.5 }) };
  const read = readHandPlan({ ...(own ? { seen: own } : {}), strokes: [probe] }, photo);
  if ('wrong' in read) return { wrong: read.wrong.replace(/^Stroke 1: /u, '') };
  const parsed = read.plan.strokes[0]!, [there] = measurePoints(photo, [[like[0] as number, like[1] as number]], own ? { seen: own } : {}), at = { x: there!.photo[0], y: there!.photo[1] };
  if (at.x < 0 || at.y < 0 || at.x >= photo.width || at.y >= photo.height) return { wrong: `"like" lies outside the photo: it is a point in the same picture as "path"${own ? ` (${own.size[0]} by ${own.size[1]})` : ''}.` };
  if (tool === 'paint') {
    if (parsed.area || parsed.drawn || parsed.path.length < 2) return { wrong: '"like" with paint goes on with a line: "path" runs from where it breaks off to where it should end.' };
    const line = lineBetween(photo, parsed, at);
    if (!line) return { wrong: 'No line was found at "like". Put it onto the line that goes on, a little before it breaks off.' };
    const kx = own ? own.size[0] / own.box[2] : 1, ky = own ? own.size[1] / own.box[3] : 1, x0 = own?.box[0] ?? 0, y0 = own?.box[1] ?? 0;
    return {
      stroke: { ...stroke, hold: 'none', color: hexOf(line.color), size: Number((line.size * kx).toFixed(2)), path: line.path.map(([x, y, press]) => [Number(((x - x0) * kx).toFixed(2)), Number(((y - y0) * ky).toFixed(2)), Number(press.toFixed(3))]) },
      told: line.both ? 'Joined both ends of the line, as wide and as strong as they are, the way they were heading: keep its color.' : 'Went on from the end of the line at its width. No other end was found near the last point of the path.',
    };
  }
  const under = lightUnder(photo, parsed), color = [1, 3, 5].map((i) => LINEAR[parseInt(there!.color.slice(i, i + 2), 16)]!), light = Math.max(0.002, lightOf(color[0]!, color[1]!, color[2]!));
  if (under === null) return { wrong: 'The path lies outside the photo.' };
  // A person who names a color means that one, whatever the place beside it looks like.
  if (tool === 'tint' && typeof raw.color === 'string') return { stroke: { ...stroke, color: raw.color }, told: 'The color you named counts; "like" was left aside.' };
  if (tool === 'tint') return { stroke: { ...stroke, color: hexOf(color.map((v) => toByte(v * under.light / light))), ...(under.gray && !parsed.drawn && !parsed.natural ? { keep: 'light' } : {}) }, told: `Took the color ${there!.color} from "like"; the place keeps its own light.` };
  // A shade ends softly where it ends, not where it was outlined: what lies in good light under a rough outline gets none.
  const shade = tool === 'lighten' && parsed.area && !parsed.thing.length && !parsed.not.length ? shadeUnder(photo, parsed.path) : null;
  if (shade) {
    const back = (p: HandPoint) => [Number(((p.x - (own?.box[0] ?? 0)) * (own ? own.size[0] / own.box[2] : 1)).toFixed(1)), Number(((p.y - (own?.box[1] ?? 0)) * (own ? own.size[1] / own.box[3] : 1)).toFixed(1))];
    const { corners: _corners, ...rest } = stroke, amount = Number(shade.stops.toFixed(2)), [, , rx, ry, soft] = shade.patch;
    return { stroke: { ...rest, path: ovalOf(shade.patch).map(back), amount, hold: 'none', soft: Number((soft * Math.sqrt(rx * ry) * (own ? own.size[0] / own.box[2] : 1)).toFixed(1)) }, told: `The outline was moved to where the light is missing; there it lacks ${amount} stops.` };
  }
  const goal = lightOfStuff(photo, parsed, at), stops = Math.log2(goal / under.light) * (tool === 'lighten' ? 1 : -1);
  if (stops < SAME_LIGHT) return { wrong: `the place is already ${stops < -SAME_LIGHT ? `${Math.abs(stops).toFixed(2)} stops ${tool === 'lighten' ? 'lighter' : 'darker'} than` : 'as light as'} "like". Point at a place with the light it should have, or give "amount".` };
  const white = tool === 'darken' && (stroke.keep === 'white' || under.white > MUCH_WHITE), amount = Number((white ? Math.min(MOST_FOR_WASHED, underWhite(under.light) - underWhite(goal)) : Math.min(MOST_STOPS, stops)).toFixed(2));
  const each = own ? own.size[0] / own.box[2] : 1, span = (of: 'x' | 'y') => Math.max(...parsed.path.map((p) => p[of])) - Math.min(...parsed.path.map((p) => p[of])), fade = LEAST_FADE * Math.min(span('x'), span('y'));
  const soft = tool === 'lighten' && parsed.area && !parsed.thing.length && parsed.soft < fade ? { soft: Number((fade * each).toFixed(1)), hold: 'none' } : {};
  return { stroke: { ...stroke, amount, ...soft, ...(white ? { keep: 'white', corners: true } : {}) }, told: white ? `Light has washed the place out: it gets ${amount} stops and white stays white ("keep": "white").` : `The place gets ${amount} stops, measured at "like".` };
}
