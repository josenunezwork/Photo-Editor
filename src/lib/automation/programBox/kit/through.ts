/**
 * Work on a photo in another form of it, where the work is easy: a face at a slant seen from the front, a round body rolled out. Only what the work
 * changed comes back. Every other pixel is the photo's own, to the byte, for nothing is ever read from the form where it was not changed.
 */
import { checkedPicture, type Picture } from './pictures';
import { cornersIn, faceOf, keptInFront, type PrintOptions } from './printOn';
import type { Corner } from './straight';

/** Plain numbers, so that a stage can write it down and open the same form again. */
export type Form = { readonly flat: readonly Corner[] } | { readonly round: readonly Corner[] } | { /** These corners to the pixel, no edge looked for: for the kit's own use. `bow`: how much of its height the lines of it lie lower at both ends than in their middle. */ readonly asGiven: readonly Corner[]; readonly bow?: number };
type Place = readonly number[] | readonly (readonly number[])[];
export interface Opened {
  readonly picture: Picture;
  /** A point, a box or an outline of the photo, in the working picture; and back. */
  readonly at: (place: Place) => number[] | number[][];
  readonly from: (place: Place) => number[] | number[][];
  /** The photo with what is different in `edited`. */
  readonly back: (edited: Picture, keep?: PrintOptions['keep']) => Picture;
}

const CALL = 'through(photo, {flat: corners}, (front, at) => …)';
/** The form has more pixels than its place in the photo, so that the way there and back costs little sharpness. */
const FINER = 1.4, LONGEST = 3200;
const held = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Catmull-Rom through four by four pixels, of one channel in a band of values. */
function sampler({ height, width }: { readonly width: number; readonly height: number }, data: ArrayLike<number>, step: number): (x: number, y: number, c: number) => number {
  const weight = (t: number): readonly [number, number, number, number] => [((-0.5 * t + 1) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1, ((-1.5 * t + 2) * t + 0.5) * t, (0.5 * t - 0.5) * t * t];
  return (x, y, c) => {
    const fx = x - 0.5, fy = y - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), across = weight(fx - ix), down = weight(fy - iy);
    let sum = 0;
    for (let j = 0; j < 4; j += 1) { const row = held(iy + j - 1, 0, height - 1) * width; let line = 0; for (let i = 0; i < 4; i += 1) line += across[i]! * data[(row + held(ix + i - 1, 0, width - 1)) * step + c]!; sum += line * down[j]!; }
    return sum;
  };
}

/** How much of the fine detail of `before` is still in `after`, 1 for all of it: a new color or light leaves it, lettering that was taken off does not. */
function detailKept(before: Picture, after: Picture): Float32Array {
  const { height, width } = before, count = width * height, light = ({ data }: Picture): Float32Array => Float32Array.from({ length: count }, (_, p) => 0.3 * data[p * 4]! + 0.59 * data[p * 4 + 1]! + 0.11 * data[p * 4 + 2]!);
  const mean = (field: Float32Array, radius: number): Float32Array => {
    let now = field;
    for (const stride of [1, width]) {
      const out = new Float32Array(count), long = stride === 1 ? width : height, lines = stride === 1 ? height : width;
      for (let line = 0; line < lines; line += 1) { const start = line * (stride === 1 ? width : 1); let sum = 0, many = 0; for (let i = 0; i < Math.min(radius, long); i += 1) { sum += now[start + i * stride]!; many += 1; } for (let i = 0; i < long; i += 1) { if (i + radius < long) { sum += now[start + (i + radius) * stride]!; many += 1; } if (i - radius - 1 >= 0) { sum -= now[start + (i - radius - 1) * stride]!; many -= 1; } out[start + i * stride] = sum / many; } }
      now = out;
    }
    return now;
  };
  const a = light(before), b = light(after), meanA = mean(a, 3), meanB = mean(b, 3), fineA = a.map((one, p) => one - meanA[p]!), fineB = b.map((one, p) => one - meanB[p]!), both = mean(fineA.map((one, p) => one * fineB[p]!), 3), own = mean(fineA.map((one) => one * one), 3);
  return both.map((one, p) => held((one + 0.5) / (own[p]! + 0.5), 0, 1.3));
}

const isPoints = (place: Place): place is readonly (readonly number[])[] => Array.isArray(place[0]), isNothing = (place: Place | null | undefined): place is null | undefined => place === null || typeof place !== 'object' || !('length' in place);
function carried(place: Place | null | undefined, move: (one: Corner) => Corner | null): number[] | number[][] {
  const one = ([x, y]: readonly number[]): Corner => { const found = move([x!, y!]); if (!found) throw new Error(`${CALL}: this place lies beside the form.`); return found; };
  if (isNothing(place) || (isPoints(place) ? !place.every((each) => each.length === 2) : place.length !== 2 && place.length !== 4)) throw new Error(`${CALL}: at takes a point, a box or an outline, as seen(photo, …) gives them.`);
  if (isPoints(place)) return place.map((each) => one(each).map(Math.round));
  if (place.length === 2) return one(place).map(Math.round);
  const [l, t, r, b] = place as readonly [number, number, number, number], all = [[l, t], [(l + r) / 2, t], [r, t], [r, (t + b) / 2], [r, b], [(l + r) / 2, b], [l, b], [l, (t + b) / 2]].map(one), xs = all.map(([x]) => x), ys = all.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round);
}

export function openForm(photo: Picture, form: Form): Opened {
  const of = checkedPicture(photo), kinds = Object.keys(form ?? {}).filter((kind) => kind !== 'bow'), on = kinds[0] as 'flat' | 'round' | 'asGiven';
  if (kinds.length !== 1 || !['flat', 'round', 'asGiven'].includes(on)) throw new Error(`${CALL}: a form is {flat: the 4 corners of a face} or {round: 6 points on the outline of a body}.`);
  const face = faceOf(of, cornersIn(of, (form as Record<string, readonly Corner[]>)[on], on, `through(photo, {${on}: …})`), on);
  const bow = 'bow' in form && form.bow || 0, bent = (u: number): number => bow * (2 * u - 1) ** 2, { shape } = face;
  const point = (u: number, v: number): Corner => face.point(u, v + bent(u)), shareAt = (x: number, y: number): Corner | null => { const share = face.shareAt(x, y); return share && [share[0], share[1] - bent(share[0])]; };
  const long = (all: readonly Corner[]): number => all.slice(1).reduce((sum, [x, y], n) => sum + Math.hypot(x - all[n]![0], y - all[n]![1]), 0), steps = [0, 0.25, 0.5, 0.75, 1];
  const wide = Math.max(...[0, 0.5, 1].map((v) => long(steps.map((u) => point(u, v))))), high = Math.max(...[0, 0.5, 1].map((u) => long(steps.map((v) => point(u, v)))));
  // As it is seen from the front: neither side has fewer pixels than in the photo.
  const scale = Math.min(FINER, LONGEST / Math.max(wide, high * shape, high, wide / shape)), width = Math.max(8, Math.round(Math.max(wide, high * shape) * scale)), height = Math.max(8, Math.round(width / shape));
  const picture: Picture = { width, height, left: 0, top: 0, data: new Uint8ClampedArray(width * height * 4) }, read = sampler(of, of.data, 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const [px, py] = point((x + 0.5) / width, (y + 0.5) / height), to = (y * width + x) * 4; for (let c = 0; c < 3; c += 1) picture.data[to + c] = read(px, py, c); picture.data[to + 3] = 255; }
  const given = picture.data.slice(), left = of.left || 0, top = of.top || 0;

  const back = (edited: Picture, keep?: PrintOptions['keep']): Picture => {
    const { data } = checkedPicture(edited), out = { ...of, data: of.data.slice() };
    if (edited.width !== width || edited.height !== height) throw new Error(`${CALL}: the work must give the whole working picture back, ${width.toString()} by ${height.toString()} as it was, not ${edited.width.toString()} by ${edited.height.toString()}.`);
    // What was made clear shows what was there.
    const now = data.slice(), isChanged = new Uint8Array(width * height);
    let l = width, r = -1, t = height, b = -1;
    for (let p = 0; p < isChanged.length; p += 1) {
      const a = data[p * 4 + 3]! / 255;
      let is = false;
      for (let c = 0; c < 3; c += 1) { if (a < 1) now[p * 4 + c] = given[p * 4 + c]! + (data[p * 4 + c]! - given[p * 4 + c]!) * a; if (now[p * 4 + c] !== given[p * 4 + c]) is = true; }
      if (is) { const x = p % width, y = (p - x) / width; isChanged[p] = 1; l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
    }
    if (r < 0) throw new Error(`${CALL}: nothing is different in the picture that the work gave back.`);
    const was = { ...picture, data: given }, kept = detailKept(was, { ...picture, data: now }), before = sampler(picture, given, 4), after = sampler(picture, now, 4);
    const rim = [...steps, 0.125, 0.375, 0.625, 0.875].flatMap((n) => [point((l + (r + 1 - l) * n) / width, t / height), point((l + (r + 1 - l) * n) / width, (b + 1) / height), point(l / width, (t + (b + 1 - t) * n) / height), point((r + 1) / width, (t + (b + 1 - t) * n) / height)]), pad = 4;
    const x0 = Math.max(0, Math.floor(Math.min(...rim.map(([x]) => x))) - pad), x1 = Math.min(of.width, Math.ceil(Math.max(...rim.map(([x]) => x))) + pad), y0 = Math.max(0, Math.floor(Math.min(...rim.map(([, y]) => y))) - pad), y1 = Math.min(of.height, Math.ceil(Math.max(...rim.map(([, y]) => y))) + pad);
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      const share = shareAt(x + 0.5, y + 0.5);
      if (!share || share[0] < 0 || share[1] < 0 || share[0] >= 1 || share[1] >= 1) continue;
      const fx = share[0] * width, fy = share[1] * height, ix = Math.floor(fx - 0.5), iy = Math.floor(fy - 0.5);
      let is = 0;
      for (let j = -1; j < 3; j += 1) for (let i = -1; i < 3; i += 1) is |= isChanged[held(iy + j, 0, height - 1) * width + held(ix + i, 0, width - 1)]!;
      if (!is) continue;
      // The detail the way there and back would lose is laid on again, as far as the edit left it in.
      const much = kept[held(Math.floor(fy), 0, height - 1) * width + held(Math.floor(fx), 0, width - 1)]!, to = (y * of.width + x) * 4;
      for (let c = 0; c < 3; c += 1) out.data[to + c] = after(fx, fy, c) + much * (of.data[to + c]! - before(fx, fy, c));
    }
    keptInFront(of, out, keep);
    return out;
  };
  return {
    picture, back,
    at: (place) => carried(place, ([x, y]) => { const share = shareAt(x - left, y - top); return share && [held(share[0], 0, 1) * width, held(share[1], 0, 1) * height]; }),
    from: (place) => carried(place, ([x, y]) => { const [px, py] = point(x / width, y / height); return [px + left, py + top]; }),
  };
}

/** What `work` gives is the whole working picture, edited, and comes back into the photo; or places in it, which come back as places in the photo. */
export async function through(photo: Picture, form: Form, work: (front: Picture, at: Opened['at']) => unknown, { keep }: { readonly keep?: PrintOptions['keep'] } = {}): Promise<unknown> {
  if (typeof work !== 'function') throw new Error(`${CALL}: the third is a function that gets the working picture and gives it back, edited.`);
  const opened = openForm(photo, form), made = await work(opened.picture, opened.at);
  if (Array.isArray(made)) return opened.from(made as Place);
  if (typeof made !== 'object' || made === null || !('data' in made)) throw new Error(`${CALL}: the work must give the working picture back, edited: write return in front of the last picture.`);
  return opened.back(made as Picture, keep);
}
