/** Lays a logo on the flat face, the round body or the cloth of a thing in a photo: along its perspective, curve and folds, and in its light. */
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import { deltaE2000Lab, encodeLinear, median, SRGB8_TO_LINEAR as LINEAR, srgb8ToLab } from '@/lib/marketplace/color';
import { boxBlurExtrapolated } from '@/lib/pixelOps/scalarFieldFilter';
import { edgeCarried, onPlain } from './clearGround';
import { freeLogo, type LogoGround } from './logoGround';
import { checkedPicture, cut, inkBox, inRange, resize, type Picture } from './pictures';
import { shownLogo } from './shownLogo';
import { toldPlace, type CountedAs } from '@/lib/automation/programBox/seenUnit';
import { edgeLine, edgePair, type Edges } from './edgeLine';
import { freeCloth } from './freeCloth';
import { meet, type Corner, type Segment } from './straight';

export interface PrintOptions {
  readonly on: 'flat' | 'round' | 'cloth';
  /** Share of the width of the face or body. */
  readonly width?: number;
  /** In words: the kit finds how far the face or the free cloth goes, and takes so much of it. */
  readonly size?: PrintSize;
  /** Its middle, in shares of the face from the top left; 'spot': the middle of the corners, for a place that was named. */
  readonly at?: readonly [number, number] | 'spot';
  readonly ground?: LogoGround;
  /** What lies in front of the place, as cutOut gave it. */
  readonly keep?: Picture | readonly Picture[];
  /** The writer has looked, and what the kit doubts is right as it is. */
  readonly anyway?: boolean;
  /** The corners are those of a print that lay there before, as code reckoned them: no edge is looked for near them or across them. */
  readonly just?: boolean;
}
export type PrintSize = 'small' | 'medium' | 'large';
/** Shares of the width, and the most of the height, that a print of this name takes. */
const SIZES: Readonly<Record<PrintSize, { readonly face: number; readonly round: number; readonly tall: number }>> = { small: { face: 0.24, round: 0.32, tall: 0.24 }, medium: { face: 0.5, round: 0.55, tall: 0.46 }, large: { face: 0.74, round: 0.78, tall: 0.62 } };
/** The least width of a print by its word, as a share of the photo's long side. */
const READABLE = 0.055;
/** Where a pixel of the photo lies on the logo, 0 to 1 each way; null beside the face. */
type OnLogo = (x: number, y: number) => readonly [number, number] | null;
interface Laid { readonly onLogo: OnLogo; readonly point: (u: number, v: number) => Corner; readonly outline: readonly Corner[]; readonly corners: readonly Corner[]; readonly width: number; readonly height: number; readonly span: number; readonly share: number; /** How wide the laid part is for its height, seen from the front. */ readonly shape: number }

const CALL = 'printOn(photo, logo, corners, {on})', FLAT = 'four corners: top left, top right, bottom right, bottom left', ROUND = 'six points on the outline of its body, without handle or lid: top left, top middle, top right, bottom right, bottom middle, bottom left; the two middle ones lie on the front edge, where it bows towards you';
/** Room left between a logo and the edge of its face. */
const EDGE = 0.1, WIDEST_ROUND = 0.8;
const held = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const between = (a: Corner, b: Corner, t: number): Corner => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const far = (a: Corner, b: Corner): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const shares = (count: number): number[] => Array.from({ length: count + 1 }, (_, n) => n / count);
const EDGES: readonly Corner[] = shares(24).flatMap((n): Corner[] => [[n, 0], [n, 1], [0, n], [1, n]]);

/** A writer reads a corner off up to this share of the photo beside its place. */
const REACH = 0.06;
const reachOf = (photo: Picture): number => Math.max(6, Math.max(photo.width, photo.height) * REACH);
/** The long side of the copy in which edges are looked for first: a size to work at, and not the unit of a place (seenUnit.ts). */
const COPY = 640;
/** Of a cut-out, against a plain ground. */
function edgesOf(given: Picture): Edges {
  const { picture: photo } = onPlain(given), by = Math.max(1, Math.max(photo.width, photo.height) / COPY);
  return { by, photo, small: by > 1 ? resize(photo, { width: Math.round(photo.width / by) }) : photo };
}
/** How wide a flat face is for its height, seen from the front: its perspective tells, together with the middle of the photo. */
function shapeOf(corners: QuadCorners, photo: Picture): number {
  const h = homographyFromUnitSquare(corners)!, long = Math.max(photo.width, photo.height), x = photo.width / 2, y = photo.height / 2;
  const one = [h[0] - x * h[6], h[3] - y * h[6], h[6]] as const, other = [h[1] - x * h[7], h[4] - y * h[7], h[7]] as const;
  // Both pairs of edges must run together clearly for that. Where one pair is nearly parallel, an ordinary lens is the better guess.
  const both = one[2] * other[2], square = -(one[0] * other[0] + one[1] * other[1]) / both, lens = Math.abs(both) > 0.004 && square > 0 ? held(Math.sqrt(square), long * 0.7, long * 2.5) : long * 1.1;
  return Math.hypot(one[0] / lens, one[1] / lens, one[2]) / Math.hypot(other[0] / lens, other[1] / lens, other[2]);
}

/** The largest share up to `share` at which the logo stays on the face, and the middle moved just as far as it must. */
function fitted(share: number, tall: (share: number) => number, [x, y]: readonly [number, number], isRound: boolean, tallest = 1): { readonly share: number; readonly at: readonly [number, number] } {
  const most = 1 - 2 * EDGE;
  let now = Math.min(share, isRound ? WIDEST_ROUND : most);
  while (tall(now) > Math.min(most, tallest)) now *= 0.98;
  const down = tall(now) / 2 + EDGE, across = now / 2 + EDGE;
  return { share: now, at: [isRound ? x : held(x, across, 1 - across), held(y, down, 1 - down)] };
}

const shareOf = (back: NonNullable<ReturnType<typeof invertHomography>>, [x, y]: Corner): readonly [number, number] => { const w = back[6] * x + back[7] * y + back[8]; return [held((back[0] * x + back[1] * y + back[2]) / w, 0, 1), held((back[3] * x + back[4] * y + back[5]) / w, 0, 1)]; };

function onFlat(photo: Picture, given: readonly Corner[], logo: Picture, how: PrintOptions, isWhole = false): Laid {
  let corners = given;
  const spot: Corner = [given.reduce((sum, [x]) => sum + x, 0) / 4, given.reduce((sum, [, y]) => sum + y, 0) / 4];
  // A place that was given by its numbers is meant just so.
  if (how.on === 'cloth' && how.size && !Array.isArray(how.at)) ({ corners } = freeCloth(edgesOf(photo), given, SIZES[how.size].face, how.at === 'spot'));
  if (how.on === 'flat' && !how.just) {
    const [tl, tr, br, bl] = given as [Corner, Corner, Corner, Corner], edges = edgesOf(photo), tall = (far(tl, bl) + far(tr, br)) / 2, wide = (far(tl, tr) + far(bl, br)) / 2;
    // An edge is never looked for beyond the middle of the face.
    const [upper, lower] = edgePair(edges, [tl, tr], [br, bl], Math.min(reachOf(photo), tall * 0.45), tall), [right, left] = edgePair(edges, [tr, br], [bl, tl], Math.min(reachOf(photo), wide * 0.45), wide), sides = [upper, right, lower, left];
    // The short sides alone do not tell how a face lies.
    const isFound = sides.filter(Boolean).length >= 2 && Boolean(wide >= tall ? upper ?? lower : right ?? left);
    if (!isWhole && !isFound && !how.anyway) throw new Error(`${CALL}: the edges of this face are not where you say. Look at the small picture again and give ${FLAT} of the face itself, not of the place for the logo. If they cannot be seen, answer with did: 'ask'. Cloth, or a bag without straight edges, is on: 'cloth'.`);
    // An edge that something hides runs about as the one opposite.
    const lines = sides.map((side, n): Segment => {
      const a = given[n]!, b = given[(n + 1) % 4]!, other = sides[(n + 2) % 4];
      if (side || !other) return side ?? [a, b];
      const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2, dx = (other[0][0] - other[1][0]) / 2, dy = (other[0][1] - other[1][1]) / 2;
      return [[x - dx, y - dy], [x + dx, y + dy]];
    });
    // A place within a face, or on a bare wall, is meant as it was given.
    if (isFound || (isWhole && !how.anyway)) corners = given.map((one, n) => { const found = meet(lines[(n + 3) % 4]!, lines[n]!); return Number.isFinite(found[0] + found[1]) && far(found, one) < reachOf(photo) * 2 ? found : one; });
  }
  const quad = corners.map(([x, y]) => ({ x, y })) as unknown as QuadCorners, to = homographyFromUnitSquare(quad), back = to && invertHomography(to);
  if (!to || !back) throw new Error(`${CALL} needs ${FLAT}, in this order, around an open area.`);
  // The corners of cloth are only read off, and a slight slip of them would pass for a strong perspective.
  const shape = how.on === 'flat' ? shapeOf(quad, photo) : (far(corners[0]!, corners[1]!) + far(corners[3]!, corners[2]!)) / (far(corners[0]!, corners[3]!) + far(corners[1]!, corners[2]!)), tall = (share: number): number => share * shape * logo.height / logo.width, size = how.size && SIZES[how.size], wide = (far(corners[0]!, corners[1]!) + far(corners[3]!, corners[2]!)) / 2, { at, share } = isWhole ? WHOLE : fitted(how.width ?? (size ? Math.max(size.face, READABLE * Math.max(photo.width, photo.height) / wide) : 0.5), tall, how.at === 'spot' ? shareOf(back, spot) : how.at ?? [0.5, 0.5], false, how.width === undefined ? size?.tall : undefined), down = isWhole ? 1 : tall(share);
  const point = (u: number, v: number): Corner => { const { x, y } = applyHomography(to, { x: at[0] + (u - 0.5) * share, y: at[1] + (v - 0.5) * down })!; return [x, y]; };
  return {
    share, shape, point, corners, outline: EDGES.map(([u, v]) => point(u, v)), span: Math.min(far(corners[0]!, corners[1]!), far(corners[0]!, corners[3]!)),
    width: far(point(0, 0.5), point(1, 0.5)), height: far(point(0.5, 0), point(0.5, 1)),
    // The way back is only known up to its sign.
    onLogo: (x, y) => { const w = back[6] * x + back[7] * y + back[8]; return [((back[0] * x + back[1] * y + back[2]) / w - at[0]) / share + 0.5, ((back[3] * x + back[4] * y + back[5]) / w - at[1]) / down + 0.5]; },
  };
}

/** How far the front edge of a round body bows out between its two ends: looked for near the point that was read off. */
function bowOf(photo: Picture, from: Corner, to: Corner, middle: Corner, reach: number): number {
  const half: Corner = [(to[0] - from[0]) / 2, (to[1] - from[1]) / 2], radius = Math.hypot(...half), x = (from[0] + to[0]) / 2, y = (from[1] + to[1]) / 2, down: Corner = [-half[1] / radius, half[0] / radius];
  const said = (middle[0] - x) * down[0] + (middle[1] - y) * down[1], at = (px: number, py: number, c: number): number => photo.data[(held(Math.round(py), 0, photo.height - 1) * photo.width + held(Math.round(px), 0, photo.width - 1)) * 4 + c]!;
  let best = 0, bow = said;
  const gap = Math.max(2, radius * 0.02);
  for (let off = -reach; off <= reach; off += Math.max(1, reach / 8)) for (let more = -reach; more <= reach; more += Math.max(1, reach / 12)) {
    const now = said + more;
    if (Math.abs(now) > radius * 0.75) continue;
    let sum = 0;
    for (let n = -12; n <= 12; n += 1) {
      const turn = n / 12 * 1.1, along = Math.sin(turn), out = Math.cos(turn) * now + off, px = x + half[0] * along + down[0] * out, py = y + half[1] * along + down[1] * out;
      let step = 0;
      for (let c = 0; c < 3; c += 1) step = Math.max(step, Math.abs(at(px + down[0] * gap, py + down[1] * gap, c) - at(px - down[0] * gap, py - down[1] * gap, c)));
      sum += Math.min(40, step) / 25;
    }
    sum *= 1 - 0.25 * (Math.abs(more) + Math.abs(off)) / reach / 2;
    if (sum > best) { best = sum; bow = now; }
  }
  return best > 10 ? bow : said;
}

function onRound(photo: Picture, given: readonly Corner[], logo: Picture, how: PrintOptions, isWhole = false): Laid {
  const [topLeft, topMiddle, topRight, footRight, footMiddle, footLeft] = given as [Corner, Corner, Corner, Corner, Corner, Corner], reach = Math.max(6, Math.round(Math.max(photo.width, photo.height) * 0.018)), edges = edgesOf(photo);
  const wide = (far(topLeft, topRight) + far(footLeft, footRight)) / 2;
  const side = Math.min(reachOf(photo), wide * 0.25), left = edgeLine(edges, topLeft, footLeft, side), right = edgeLine(edges, topRight, footRight, side);
  if (!isWhole && !left && !right) throw new Error(`${CALL}: the sides of this body are not where you say. Look at the small picture again and give ${ROUND}. If they cannot be seen, answer with did: 'ask'.`);
  const [a, d] = left ?? [topLeft, footLeft], [b, c] = right ?? [topRight, footRight], top = bowOf(edges.photo, a, b, topMiddle, reach), foot = bowOf(edges.photo, d, c, footMiddle, reach);
  const long = far(between(a, b, 0.5), between(d, c, 0.5));
  if (wide < 8 || long < 8 || Math.max(Math.abs(top), Math.abs(foot)) > wide * 0.45) throw new Error(`${CALL} on: 'round' needs ${ROUND}.`);
  const radiusAt = (v: number): number => far(between(a, d, v), between(b, c, v)) / 2, bowAt = (v: number): number => top + (foot - top) * v;
  const middle = how.at === 'spot' || !how.at ? [0.5, 0.5] as const : how.at, turned = Math.asin(held(2 * middle[0] - 1, -0.7, 0.7)), radius = radiusAt(middle[1]);
  // Seen from above, a body looks shorter by as much as its rim looks round; and its front is as long as its sides and what the foot bows out more than the rim.
  const front = Math.max(long * 0.5, long + foot - top);
  const seen = Math.sqrt(1 - Math.min(0.75, (bowAt(middle[1]) / radius) ** 2)), tall = (share: number): number => 2 * Math.asin(share) * radius * logo.height / logo.width * seen / front;
  const size = how.size && SIZES[how.size], { at, share } = isWhole ? { at: WHOLE.at, share: ROLLED } : fitted(how.width ?? size?.round ?? 0.5, tall, middle, true, how.width === undefined ? size?.tall : undefined), down = isWhole ? 1 : tall(share);
  // What is printed keeps its size where a bowl or a tapered cup narrows: it takes more of the turn there.
  const arcAt = (v: number): number => isWhole ? 2 * Math.asin(share) : Math.min(2.6, 2 * Math.asin(share) * held(radius / Math.max(1, radiusAt(v)), 0.6, 1.8));
  // On a body that narrows downward a flat print runs straighter than the rim does.
  const flatter = isWhole ? 1 : 1 - held((far(a, b) - far(d, c)) / 2 / long * 0.8, 0, 0.65), curve = (cos: number): number => 1 + (cos - 1) * flatter;
  const point = (u: number, v: number): Corner => {
    const t = at[1] + (v - 0.5) * down, turn = turned + (u - 0.5) * arcAt(t), one = between(a, d, t), other = between(b, c, t), half: Corner = [(other[0] - one[0]) / 2, (other[1] - one[1]) / 2], r = Math.hypot(...half), bow = bowAt(t) * curve(Math.cos(turn));
    return [(one[0] + other[0]) / 2 + half[0] * Math.sin(turn) - half[1] / r * bow, (one[1] + other[1]) / 2 + half[1] * Math.sin(turn) + half[0] / r * bow];
  };
  const axis: Corner = [((d[0] + c[0]) - (a[0] + b[0])) / 2 / long, ((d[1] + c[1]) - (a[1] + b[1])) / 2 / long];
  return {
    share, shape: 2 * Math.asin(share) * radius * seen / front, point, corners: [a, b, c, d], outline: EDGES.map(([u, v]) => point(u, v)), span: Math.min(radius * 2, long), width: far(point(0, 0.5), point(0.5, 0.5)) + far(point(0.5, 0.5), point(1, 0.5)), height: far(point(0.5, 0), point(0.5, 1)),
    onLogo: (x, y) => {
      let t = 0.5, sine = 0;
      for (let round = 0; round < 6; round += 1) {
        const one = between(a, d, t), other = between(b, c, t), half: Corner = [(other[0] - one[0]) / 2, (other[1] - one[1]) / 2], r = Math.hypot(...half), dx = x - (one[0] + other[0]) / 2, dy = y - (one[1] + other[1]) / 2;
        sine = (dx * half[0] + dy * half[1]) / r / r;
        if (Math.abs(sine) >= 0.995) return null;
        const off = -dx * half[1] / r + dy * half[0] / r - bowAt(t) * curve(Math.sqrt(1 - sine * sine)), slant = -axis[0] * half[1] / r + axis[1] * half[0] / r;
        t += off / slant / long;
        if (Math.abs(off) < 0.02) break;
      }
      return [(Math.asin(sine) - turned) / arcAt(t) + 0.5, (t - at[1]) / down + 0.5];
    },
  };
}

/** The whole of a face, or of what a round body shows without its last sliver at both sides. */
const WHOLE = { at: [0.5, 0.5], share: 1 } as const, ROLLED = 0.95;
export interface Face { readonly point: Laid['point']; readonly shareAt: OnLogo; readonly shape: number }
/** `corners` as printOn takes them, in pixels of the photo from its own upper left corner; `anyway`, too. */
export function faceOf(photo: Picture, corners: readonly Corner[], on: 'flat' | 'round' | 'asGiven', anyway = false): Face {
  const { onLogo, point, shape } = on === 'round' ? onRound(photo, corners, photo, { on }, true) : onFlat(photo, corners, photo, { on: on === 'flat' ? on : 'cloth', anyway }, true);
  return { point, shape, shareAt: onLogo };
}
export const cornersIn = (photo: Picture, corners: unknown, on: 'flat' | 'round' | 'asGiven', called: string): Corner[] => {
  if (!Array.isArray(corners) || corners.length !== (on === 'round' ? 6 : 4) || corners.some((one) => !Array.isArray(one) || one.length !== 2 || !one.every((part) => typeof part === 'number' && Number.isFinite(part)))) throw new Error(`${called} needs ${on === 'round' ? ROUND : FLAT}, as seen(photo, [[x, y], …]).`);
  return (corners as [number, number][]).map(([x, y]): Corner => [x - (photo.left || 0), y - (photo.top || 0)]);
};

const blurred = (field: Float32Array, width: number, height: number, sigma: number): Float32Array => { const radius = Math.max(1, Math.round(sigma)); return boxBlurExtrapolated(boxBlurExtrapolated(field, width, height, radius), width, height, radius); };
const lightOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Corners that are a little off lay a logo askew, and then an edge crosses it at a slant. */
const LEANS = [0, 0.08, -0.08, 0.16, -0.16, 0.24, -0.24, 0.32, -0.32, 0.4, -0.4];
/** A straight step of light that runs all across the logo, from where to where: the lip of a lid, the corner of a box. */
function creaseOf({ point }: Laid, lightAt: (x: number, y: number) => number): Segment | null {
  const step = (one: Corner, other: Corner): number => Math.log((lightAt(...other) + 0.01) / (lightAt(...one) + 0.01)), all = shares(30), GAP = 0.06, STEP = 0.14;
  let most = 0, where: Segment | null = null;
  for (const t of all.filter((one) => one > 0.1 && one < 0.9)) for (const lean of LEANS) for (const place of [(u: number, off: number): Corner => point(u, t + lean * (u - 0.5) + off), (v: number, off: number): Corner => point(t + lean * (v - 0.5) + off, v)]) {
    const found = all.map((one) => step(place(one, -GAP), place(one, GAP))).sort((a, b) => a - b), usual = Math.abs(found[15]!), isSteady = Math.min(Math.abs(found[3]!), Math.abs(found[27]!)) > STEP * 0.6 && found[3]! * found[27]! > 0;
    if (isSteady && usual > STEP && usual > most) { most = usual; where = [place(0, 0), place(1, 0)]; }
  }
  return where;
}

/** Lays what stands in front of the place, as cutOut gave it, over it again. */
export function keptInFront(of: Picture, out: Picture, keep: PrintOptions['keep']): void {
  for (const thing of keep === undefined ? [] : [keep].flat() as Picture[]) {
    const { data, height, left: tx, top: ty, width } = checkedPicture(thing), sx = tx - (of.left || 0), sy = ty - (of.top || 0);
    for (let y = Math.max(0, sy); y < Math.min(of.height, sy + height); y += 1) for (let x = Math.max(0, sx); x < Math.min(of.width, sx + width); x += 1) {
      const a = data[((y - sy) * width + x - sx) * 4 + 3]! / 255, to = (y * of.width + x) * 4;
      if (a) for (let c = 0; c < 3; c += 1) out.data[to + c] = Math.round(out.data[to + c]! + (of.data[to + c]! - out.data[to + c]!) * a);
    }
  }
}

/** `warn` says what its writer has to look at; its first sentence is read by the person, too. */
export function printOn(photo: Picture, logo: Picture, corners: readonly Corner[], given: PrintOptions, warn: (words: string) => void, /** How its writer counts places; `true` is 'own'. */ counted: CountedAs | boolean = 3, /** The logo was given another form already, so that it is seen. */ isShown = false): Picture {
  // Without a word on it a print is of medium size, as its guide says.
  const how: PrintOptions = given && given.size === undefined && given.width === undefined ? { ...given, size: 'medium' } : given;
  const of = checkedPicture(photo), place = `\`${CALL}\`: `, { on } = how ?? {};
  if (on !== 'flat' && on !== 'round' && on !== 'cloth') throw new Error(`${CALL}: on is 'flat' (box, card, book), 'round' (mug, bottle, candle) or 'cloth' (bag, shirt, cushion).`);
  const count = on === 'round' ? 6 : 4;
  if (!Array.isArray(corners) || corners.length !== count || corners.some((one) => !Array.isArray(one) || one.length !== 2)) throw new Error(`${CALL} on: '${on}' needs ${on === 'round' ? ROUND : on === 'flat' ? `${FLAT} of the face itself` : `${FLAT} of the piece of cloth, leaning as it leans`}, as seen(photo, [[x, y], …]).`);
  if (how.width !== undefined) inRange(how.width, 0.03, 1, `${place}width`, 'It is a share of the width of the face or body.');
  if (how.size !== undefined && !Object.hasOwn(SIZES, how.size)) throw new Error(`${CALL}: size is 'small', 'medium' or 'large'.`);
  if (how.at !== undefined && how.at !== 'spot' && (!Array.isArray(how.at) || how.at.length !== 2)) throw new Error(`${CALL}: at is the middle of the logo in shares of the face, like [0.5, 0.4], or 'spot'.`);
  if (Array.isArray(how.at)) (how.at as readonly number[]).forEach((one) => inRange(one, 0, 1, `${place}at`, 'It is a share of the face, from its top left.'));
  if (how.ground !== undefined && !['gone', 'outside', 'stays'].includes(how.ground)) throw new Error(`${CALL}: ground is 'stays' (a label with its ground), 'outside' (white inside the logo stays) or 'gone'.`);
  const doubts: string[] = [], doubt = (words: string): void => { doubts.push(words); }, told: string[] = [], tell = (words: string): void => { told.push(words); };
  const points = corners.map(([x, y]): Corner => [inRange(x, -30_000, 30_000, `${place}x`) - (of.left || 0), inRange(y, -30_000, 30_000, `${place}y`) - (of.top || 0)]);

  const free = freeLogo(checkedPicture(logo), how.ground), box = inkBox(free);
  if (!box) throw new Error(`${CALL}: this logo is empty.`);
  const own = cut(free, box), laid = on === 'round' ? onRound(of, points, own, how) : onFlat(of, points, own, how);
  const x0 = Math.max(0, Math.floor(Math.min(...laid.outline.map(([x]) => x))) - 2), y0 = Math.max(0, Math.floor(Math.min(...laid.outline.map(([, y]) => y))) - 2);
  const w = Math.min(of.width, Math.ceil(Math.max(...laid.outline.map(([x]) => x))) + 3) - x0, h = Math.min(of.height, Math.ceil(Math.max(...laid.outline.map(([, y]) => y))) + 3) - y0;
  if (w < 4 || h < 4) throw new Error(`${CALL}: that place lies outside of the photo.`);
  if (laid.width > own.width * 1.5) tell(`the logo is only ${own.width.toString()} pixels wide and was enlarged to ${Math.round(laid.width).toString()}: it looks soft. Lay it smaller, or say so.`);
  if (laid.width < 80 && laid.width < own.width * 0.5) tell(`the logo is only ${Math.round(laid.width).toString()} pixels wide in this photo: fine lines and small lettering in it cannot be read. Give it more width if there is room, and tell the person.`);

  // Light is read with some room around, so that a fold at the edge of the logo is known, and goes on under what is clear.
  const near = edgeCarried(of), room = Math.ceil(laid.span * 0.12), left = Math.max(0, x0 - room), top = Math.max(0, y0 - room), across = Math.min(of.width, x0 + w + room) - left, down = Math.min(of.height, y0 + h + room) - top, light = new Float32Array(across * down);
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) { const p = ((y + top) * of.width + x + left) * 4; light[y * across + x] = lightOf(LINEAR[near.data[p]!]!, LINEAR[near.data[p + 1]!]!, LINEAR[near.data[p + 2]!]!); }
  const soft = blurred(light, across, down, laid.span * (on === 'cloth' ? 0.008 : 0.02)), bend = on === 'cloth' ? blurred(light, across, down, laid.span * 0.03) : null;

  // As large as it will lie, so that nothing is sampled out of four pixels of many.
  const ink = resize(own, { width: Math.max(1, Math.round(laid.width * 1.5)), height: Math.max(1, Math.round(laid.height * 1.5)), fit: 'stretch' }), cover = new Float32Array(w * h), color = new Float32Array(w * h * 3), under: number[] = [];
  const add = (u: number, v: number, p: number): void => {
    const fx = u * ink.width - 0.5, fy = v * ink.height - 0.5, ix = Math.floor(fx), iy = Math.floor(fy);
    for (let dy = 0; dy <= 1; dy += 1) for (let dx = 0; dx <= 1; dx += 1) {
      const qx = ix + dx, qy = iy + dy;
      if (qx < 0 || qy < 0 || qx >= ink.width || qy >= ink.height) continue;
      const q = (qy * ink.width + qx) * 4, share = ink.data[q + 3]! / 255 * (dx ? fx - ix : 1 - fx + ix) * (dy ? fy - iy : 1 - fy + iy) / 4;
      if (!share) continue;
      cover[p]! += share;
      for (let c = 0; c < 3; c += 1) color[p * 3 + c]! += LINEAR[ink.data[q + c]!]! * share;
    }
  };
  const lightAt = (x: number, y: number): number => (y0 + y - top) * across + x0 + x - left;
  const typical = Math.max(0.01, median(Array.from({ length: 4000 }, (_, n) => soft[lightAt(Math.floor(w * (n % 63 + 0.5) / 63), Math.floor(h * (Math.floor(n / 63) + 0.5) / 64))]!)));
  const pull = laid.span * 0.015;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let bentX = 0, bentY = 0;
    if (bend) {
      // Cloth that turns from light to dark leans away: what is printed on it moves along.
      const p = lightAt(x, y), gap = Math.max(1, Math.round(laid.span * 0.01)), px = p % across, py = (p - px) / across, x1 = Math.max(0, px - gap), x2 = Math.min(across - 1, px + gap), y1 = Math.max(0, py - gap), y2 = Math.min(down - 1, py + gap);
      bentX = held((bend[py * across + x2]! - bend[py * across + x1]!) / typical, -0.5, 0.5) * pull; bentY = held((bend[y2 * across + px]! - bend[y1 * across + px]!) / typical, -0.5, 0.5) * pull;
    }
    for (const oy of [0.25, 0.75]) for (const ox of [0.25, 0.75]) { const on = laid.onLogo(x0 + x + ox + bentX, y0 + y + oy + bentY); if (on && on[0] > -0.02 && on[0] < 1.02 && on[1] > -0.02 && on[1] < 1.02) add(on[0], on[1], y * w + x); }
    if (cover[y * w + x]! > 0.5) under.push(y * w + x);
  }
  if (!under.length) throw new Error(`${CALL}: the logo would be too small to see there. Give it more width.`);

  // Ink takes its full color where the thing is well lit, and no white is whiter than the photo's own.
  const lit = under.map((p) => soft[lightAt(p % w, Math.floor(p / w))]!).sort((a, b) => a - b), usual = Math.max(0.004, lit[Math.floor(lit.length * 0.7)]!), whites = Array.from({ length: 5000 }, (_, n) => { const p = Math.floor((n + 0.5) / 5000 * of.width * of.height) * 4; return lightOf(LINEAR[near.data[p]!]!, LINEAR[near.data[p + 1]!]!, LINEAR[near.data[p + 2]!]!); }).sort((a, b) => a - b)[4900]!;
  // Paint follows a coarse weave down into its gaps. With less of them it would lie over it like a clear film.
  const rough = held((median(under.filter((_, n) => n % 7 === 0).map((p) => { const q = lightAt(p % w, Math.floor(p / w)); return Math.abs(Math.log((light[q]! + 0.004) / (soft[q]! + 0.004))); })) - 0.12) / 0.15, 0, 1), depth = on === 'cloth' ? 0.9 : 0.5 + 0.35 * rough;
  const level = 0.95 * held(Math.sqrt(whites / 0.7), 0.75, 1), floor = usual * 0.15 + 0.004, out = { ...of, data: of.data.slice() };
  for (let p = 0; p < cover.length; p += 1) {
    const much = Math.min(1, cover[p]!);
    if (much < 0.002) continue;
    const q = lightAt(p % w, Math.floor(p / w)), to = ((y0 + Math.floor(p / w)) * of.width + x0 + p % w) * 4, wide = held((soft[q]! + floor) / (usual + floor), 0.2, 1.12), grain = held((light[q]! + floor) / (soft[q]! + floor), 0.6 - 0.25 * rough, 1.4);
    const shade = wide * (1 + (grain - 1) * depth), shine = on === 'round' ? Math.max(0, light[q]! - usual * 1.7 - 0.06) * 0.4 : 0;
    for (let c = 0; c < 3; c += 1) {
      const base = LINEAR[near.data[to + c]!]!, print = Math.min(1, color[p * 3 + c]! / cover[p]! * shade * level + shine * base / Math.max(0.01, light[q]!));
      out.data[to + c] = encodeLinear(base + (print - base) * much);
    }
  }
  keptInFront(of, out, how.keep);

  // What was under it, and whether it can be seen on it.
  const sample = under.filter((_, n) => n % Math.ceil(under.length / 4000) === 0), at = (p: number): number => ((y0 + Math.floor(p / w)) * of.width + x0 + p % w) * 4, lab = (from: Uint8ClampedArray, p: number): ReturnType<typeof srgb8ToLab> => srgb8ToLab(from[at(p)]!, from[at(p) + 1]!, from[at(p) + 2]!);
  const before = sample.map((p) => lab(near.data, p)), usualA = median(before.map(({ a }) => a)), usualB = median(before.map(({ b }) => b)), other = before.filter(({ a, b, l }) => Math.hypot(a - usualA, b - usualB) > 14 + l * 0.08).length / before.length;
  // Its color as it is where it covers fully: a stroke thinner than a pixel is faint, but its color is not the reason.
  const full = (p: number, c: number): number => { const base = LINEAR[near.data[at(p) + c]!]!; return encodeLinear(held(base + (LINEAR[out.data[at(p) + c]!]! - base) / Math.min(1, cover[p]!), 0, 1)); }, steps = sample.map((p, n) => deltaE2000Lab(before[n]!, srgb8ToLab(full(p, 0), full(p, 1), full(p, 2))));
  const rim = Array.from({ length: own.width }, (_, x) => [own.data[x * 4 + 3]!, own.data[((own.height - 1) * own.width + x) * 4 + 3]!]).flat(), isLabel = rim.filter((one) => one > 250).length > rim.length * 0.85;
  // Lettering carries a sign that is itself near the color of the thing, and more so a label with its paper.
  const isFaint = steps.filter((one) => one < 14).length > steps.length * 0.5 && steps.filter((one) => one > 25).length < steps.length * (isLabel ? 0.02 : 0.1);
  if (isFaint && !how.anyway && !isShown) {
    const { how: form, logo: shown } = shownLogo(own, median(before.map(({ l }) => l))), made = printOn(photo, shown, corners, { ...how, ground: 'stays' }, warn, counted, true);
    warn(`the logo has nearly the color of what it lies on, so it was printed ${form}. In its own colors it could hardly be seen there; with anyway: true it is printed so all the same.`);
    return made;
  }
  if (isFaint && isShown) tell('the logo can hardly be seen on what it lies on, also in a light or dark form. A free place of another color on the same thing shows it better.');
  if (other > 0.03) doubt('something else lies where the logo was laid: lettering, a strap, a handle, another thing. Take a free place on the same thing, or `keep` what lies in front');
  if (bend) {
    // Folds are broad and mild. A narrow, deep line is a zip, a seam or a strap.
    const rough = under.filter((p) => { const q = lightAt(p % w, Math.floor(p / w)); return Math.abs(Math.log((soft[q]! + 0.01) / (bend[q]! + 0.01))) > 0.35; }).length / under.length;
    if (rough > 0.03) doubt('a zip, a seam, a strap or a deep fold runs under the logo. Give a free piece of the cloth beside it, or a smaller width');
  }
  const crease = on === 'flat' && !how.just ? creaseOf(laid, (x, y) => soft[held(Math.round(y) - top, 0, down - 1) * across + held(Math.round(x) - left, 0, across - 1)]!) : null;
  if (crease) {
    const way: CountedAs = counted === true ? 'own' : counted || 3, face = (all: readonly Corner[]): string => `[${all.map((corner) => toldPlace(corner, of, way)).join(', ')}]`, [tl, tr, br, bl] = laid.corners as [Corner, Corner, Corner, Corner], isLevel = Math.abs(crease[1][0] - crease[0][0]) > Math.abs(crease[1][1] - crease[0][1]);
    const [one, other] = isLevel ? [meet(crease, [tl, bl]), meet(crease, [tr, br])] : [meet(crease, [tl, tr]), meet(crease, [bl, br])];
    // Beside the face the edge says nothing about where the two faces meet.
    const isWithin = (at: Corner, a: Corner, b: Corner): boolean => Math.abs(far(at, a) + far(at, b) - far(a, b)) < far(a, b) * 0.05, cutsIt = isLevel ? isWithin(one, tl, bl) && isWithin(other, tr, br) : isWithin(one, tl, tr) && isWithin(other, bl, br);
    doubt(`an edge runs across the logo, so it lies on two faces, like a box and its lid. ${!cutsIt ? 'Give the corners of the one that is meant' : `${way === 'own' ? 'In the photo' : 'On the small picture'} they are ${isLevel ? `the upper one ${face([tl, tr, other, one])} and the lower one ${face([one, other, br, bl])}` : `the left one ${face([tl, one, other, bl])} and the right one ${face([one, tr, br, other])}`}. Take the one that is meant`}`);
  }
  if (!how.size && laid.share < (how.width ?? 0.5) * 0.8) tell(`there is only room for ${laid.share.toFixed(2)} of the width, not ${(how.width ?? 0.5).toFixed(2)}.`);
  told.forEach((words) => { warn(words); });
  if (doubts.length && !how.anyway) throw new Error(`${CALL}: ${doubts.join('. Also, ')}. If all is right as it is, say anyway: true.`);
  return out;
}
