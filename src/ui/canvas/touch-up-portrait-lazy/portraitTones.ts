/**
 * Shine and tired eyes, each as one small smooth picture that is laid over the photo: a multiply takes light away, a divide
 * gives light. Both are far smoother than a pore or a fold, so all that is fine in the skin stays as it is.
 */
import { linearLuma709, linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { oklabOf } from '@/lib/color/oklab';
import type { Point } from '@/model/types';
import { boxBlur, enlarge } from '@/ui/canvas/smooth-skin-lazy/skinArea';

export interface PhotoPixels { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
/** What `findSkin` found on a smaller copy of the photo, optionally paired with the active selection mask. */
export interface FoundSkin {
  readonly width: number;
  readonly height: number;
  readonly coverage: Float32Array;
  readonly face: number;
  readonly selected?: Float32Array;
}

type Tone = readonly [Float32Array, Float32Array, Float32Array];

/** The skin at the size its tones are read at. */
export interface SkinLook {
  /** Its corner on the photo, and how many of the photo's pixels one of its own spans each way. */
  readonly x: number;
  readonly y: number;
  readonly step: number;
  readonly width: number;
  readonly height: number;
  /** Red, green and blue in linear light. */
  readonly tone: Tone;
  /** How much of each pixel is skin, 0 to 1 (excluding enclosed eye/hair openings and transparent pixels). */
  readonly skin: Float32Array;
  /** Skin coverage before `closedIn`, strictly 0 where the photo is not opaque. */
  readonly rawSkin: Float32Array;
  /** 1 where all sampled photo pixels are fully opaque (alpha === 255), 0 on cut-out edges. */
  readonly opaque: Uint8Array;
  /** Active selection weight 0..1 when a selection was active, else null. */
  readonly selected: Float32Array | null;
  /** How wide a face is here. */
  readonly face: number;
}

/** Where the look lies on the photo, without its pixels. */
export type LookPlace = Omit<SkinLook, 'opaque' | 'rawSkin' | 'selected' | 'skin' | 'tone'>;

/** A picture and where it lies on the photo. */
export interface TonePicture { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly columns: number; readonly rows: number; readonly data: Uint8Array }

/** A face is read this wide: pores are gone, spots are not. People far away in a large photo never make more pixels than the second. */
const FACE_WIDTH = 420, MOST_PIXELS = 1_500_000;
/** At most this many pixels each way stand for one of the look's own. */
const SAMPLES = 3;
/** As a share of a face's width: about as far as the white of an eye goes from the iris to its corner. */
const CLOSE_BY = 0.06;

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const mix = (from: number, to: number, share: number): number => from + (to - from) * share;
const ramp = (from: number, to: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Null when there is no skin to speak of. */
export function lookAtSkin(photo: PhotoPixels, { coverage, face, height: rows, selected: foundSelected, width: columns }: FoundSkin): SkinLook | null {
  let left = columns, top = rows, right = -1, bottom = -1;
  for (let y = 0, i = 0; y < rows; y += 1) for (let x = 0; x < columns; x += 1, i += 1) {
    if (coverage[i]! < 0.02) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = y;
  }
  if (right < left) return null;
  const across = photo.width / columns, down = photo.height / rows, pad = Math.ceil(face * 0.12);
  left = Math.max(0, left - pad); top = Math.max(0, top - pad); right = Math.min(columns, right + pad); bottom = Math.min(rows, bottom + pad);
  const x = Math.floor(left * across), y = Math.floor(top * down);
  const wide = Math.min(photo.width, Math.ceil(right * across)) - x, high = Math.min(photo.height, Math.ceil(bottom * down)) - y;
  const step = Math.max(1, Math.round(face * across / FACE_WIDTH), Math.ceil(Math.sqrt(wide * high / MOST_PIXELS)));
  const width = Math.floor(wide / step), height = Math.floor(high / step), size = width * height;
  if (size === 0) return null;
  // The skin was found on a smaller copy; here it is laid over this part at this size.
  const wholeWidth = Math.round(photo.width / step), wholeHeight = Math.round(photo.height / step), fromX = Math.round(x / step), fromY = Math.round(y / step);
  const whole = enlarge(coverage, columns, rows, wholeWidth, wholeHeight);
  const wholeSelected = foundSelected ? enlarge(foundSelected, columns, rows, wholeWidth, wholeHeight) : null;
  const rawSkin = new Float32Array(size), opaque = new Uint8Array(size), selected = wholeSelected ? new Float32Array(size) : null;
  const tone: Tone = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
  const taken = Math.min(step, SAMPLES), within = Array.from({ length: taken }, (_, n) => Math.floor(n * step / taken));
  for (let v = 0, i = 0; v < height; v += 1) for (let u = 0; u < width; u += 1, i += 1) {
    let r = 0, g = 0, b = 0, alphaMin = 255;
    for (const dy of within) for (const dx of within) {
      const at = ((y + v * step + dy) * photo.width + x + u * step + dx) * 4;
      r += LINEAR[photo.data[at]!]!; g += LINEAR[photo.data[at + 1]!]!; b += LINEAR[photo.data[at + 2]!]!;
      alphaMin = Math.min(alphaMin, photo.data[at + 3]!);
    }
    tone[0][i] = r / taken ** 2; tone[1][i] = g / taken ** 2; tone[2][i] = b / taken ** 2;
    if (alphaMin === 255) {
      const atWhole = Math.min(wholeHeight - 1, fromY + v) * wholeWidth + Math.min(wholeWidth - 1, fromX + u);
      opaque[i] = 1;
      rawSkin[i] = whole[atWhole]!;
      if (selected && wholeSelected) selected[i] = wholeSelected[atWhole]!;
    }
  }
  const faceHere = face * across / step, closed = closedIn(rawSkin, width, height, faceHere), skin = new Float32Array(size);
  for (let i = 0; i < size; i += 1) skin[i] = rawSkin[i]! * (1 - closed[i]!);
  return { face: faceHere, height, opaque, rawSkin, selected, skin, step, tone, width, x, y };
}

/** 1 where most sides end in lashes, an iris or hair close by: that is the white of an eye or a gap in the hair, however much it looks like skin. */
function closedIn(skin: Float32Array, width: number, height: number, face: number): Float32Array {
  const size = skin.length, reach = face * CLOSE_BY, away = new Float32Array(size), sides = new Uint8Array(size);
  for (const [dx, dy] of [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const) {
    const long = Math.hypot(dx, dy), isForward = dy > 0 || (dy === 0 && dx > 0);
    for (let n = 0; n < size; n += 1) {
      const i = isForward ? n : size - 1 - n, x = i % width - dx, y = Math.floor(i / width) - dy;
      away[i] = skin[i]! < 0.5 ? 0 : x < 0 || y < 0 || x >= width || y >= height ? reach : away[y * width + x]! + long;
      if (away[i]! < reach) sides[i]! += 1;
    }
  }
  const closed = Float32Array.from(sides, (count) => count >= 5 ? 1 : 0);
  for (let twice = 0; twice < 2; twice += 1) boxBlur(closed, width, height, face * 0.006);
  return closed;
}

/** What the skin within `radius` has on average, counting only where `weight` says so; softened twice, so that it falls off evenly. 0 where there is no skin. */
export function skinMean({ height, width }: SkinLook, planes: readonly Float32Array[], weight: Float32Array, radius: number): Float32Array[] {
  const soften = (plane: Float32Array): Float32Array => {
    for (let twice = 0; twice < 2; twice += 1) boxBlur(plane, width, height, radius * 0.7);
    return plane;
  };
  const under = soften(weight.slice());
  return planes.map((plane) => soften(plane.map((value, i) => value * weight[i]!)).map((value, i) => under[i]! > 1e-4 ? value / under[i]! : 0));
}
const broadTone = (look: SkinLook, weight: Float32Array, radius: number): Tone => skinMean(look, look.tone, weight, radius) as unknown as Tone;

/** The picture of `share`, how much of each tone stays (1 all of it), with a grain below one step of 8 bits so that no edge shows between two steps. */
function pictureOf({ height, step, width, x, y }: SkinLook, share: Tone): TonePicture {
  const data = new Uint8Array(width * height * 4);
  let seed = 1;
  for (let i = 0; i < width * height; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      seed = Math.imul(seed, 1103515245) + 12345 >>> 0;
      const value = share[c]![i]!;
      data[i * 4 + c] = value >= 0.9995 ? 255 : Math.round(linearToSrgbChannel(value) * 255 + seed / 4294967296 - 0.5);
    }
    // Clear where nothing changes, or a cut-out person would get a white ground.
    data[i * 4 + 3] = Math.min(share[0][i]!, share[1][i]!, share[2][i]!) >= 0.9995 ? 0 : 255;
  }
  return { x, y, width: width * step, height: height * step, columns: width, rows: height, data };
}

/** Shine is looked for in patches of this share of a face's width, and against the skin within the other. */
const PATCH = 0.016, AROUND = 0.16;
/** Of the light that shines, this much goes at full slider; and the place stays slightly lighter than the skin round it so the face keeps depth. */
const SHINE_GOES = 0.90, STAYS_LIGHTER = 1.06;

/**
 * Shine is light that the skin throws back as it came, on top of the light that takes on the skin's color. So a shining
 * place is paler and less saturated relative to its surrounding skin as well as lighter — a strictly lightness-invariant
 * criterion that works on both fair and dark skin while leaving warm directional cheek modeling untouched.
 */
export function shineOf(look: SkinLook): { readonly picture: TonePicture; readonly most: number } {
  const { face, height, skin, width } = look, size = skin.length;
  // Interior skin weight smoothly suppresses neck/collar/hairline boundary transitions.
  const broadSkin = skin.slice();
  for (let twice = 0; twice < 2; twice += 1) boxBlur(broadSkin, width, height, Math.max(2, face * 0.045));
  const patch = broadTone(look, skin, Math.max(1, face * PATCH));
  let weight = skin, around = patch;
  const shine = new Float32Array(size);
  // The second time without what shone in the first, so that a wide shine is not taken for the skin itself.
  for (let round = 0; round < 2; round += 1) {
    around = broadTone(look, weight, face * AROUND);
    const [r, g, b] = patch, [ar, ag, ab] = around;
    for (let i = 0; i < size; i += 1) {
      shine[i] = 0;
      if (skin[i]! < 0.01 || broadSkin[i]! < 0.72 || !(ar[i]! > 0) || !(r[i]! > 0)) continue;
      const light = linearLuma709(r[i]!, g[i]!, b[i]!), lightAround = linearLuma709(ar[i]!, ag[i]!, ab[i]!);
      const blue = ab[i]! / ar[i]!, green = ag[i]! / ar[i]!;
      if (blue >= 0.97 || green >= 0.99 || !(light > lightAround * STAYS_LIGHTER)) continue;
      const pale = Math.min((b[i]! - blue * r[i]!) / (1 - blue), (g[i]! - green * r[i]!) / (1 - green));
      if (!(pale > 0)) continue;
      const [ol, oa, ob] = oklabOf(r[i]!, g[i]!, b[i]!), [al, aa, abb] = oklabOf(ar[i]!, ag[i]!, ab[i]!);
      const satRatio = (Math.hypot(oa, ob) / Math.max(0.03, ol)) / Math.max(0.015, Math.hypot(aa, abb) / Math.max(0.03, al));
      const interior = ramp(0.72, 0.90, broadSkin[i]!);
      const gate = interior * ramp(0.10, 0.24, pale / light) * ramp(1.10, 1.28, light / lightAround) * ramp(0.88, 0.68, satRatio);
      shine[i] = gate * Math.max(0, Math.min(pale * SHINE_GOES, light - lightAround * STAYS_LIGHTER));
    }
    if (round === 0) weight = skin.map((value, i) => shine[i] ? value * (1 - 0.96 * ramp(0.01, 0.10, shine[i]! / linearLuma709(patch[0][i]!, patch[1][i]!, patch[2][i]!))) : value);
  }
  const share: Tone = [new Float32Array(size).fill(1), new Float32Array(size).fill(1), new Float32Array(size).fill(1)];
  let most = 0;
  for (let i = 0; i < size; i += 1) {
    if (shine[i]! <= 0) continue;
    const light = linearLuma709(patch[0][i]!, patch[1][i]!, patch[2][i]!), lightAround = linearLuma709(around[0][i]!, around[1][i]!, around[2][i]!);
    const left = (light - shine[i]!) / light;
    // The light may be blue or yellow, so what is left takes on the color of the skin round it to avoid turning gray.
    const own = Math.min(0.95, 3.8 * shine[i]! / light), cover = Math.min(1, skin[i]! / 0.6);
    most = Math.max(most, (1 - left) * cover);
    for (let c = 0; c < 3; c += 1) {
      const was = patch[c]![i]!;
      const plain = Math.max(0, was - shine[i]!), like = around[c]![i]! / lightAround * light * left;
      share[c]![i] = mix(1, Math.min(1, Math.max(0.2, mix(plain, like, own) / was)), cover);
    }
  }
  return { picture: pictureOf(look, share), most };
}

/** Half the width of what one line covers, as a share of a face's width. */
export const LINE_REACH = 0.042;
/** At 100 % the shade reaches close to the cheek right below it without losing pores; the 50 % default keeps natural depth. */
const TOWARD_CHEEK = 0.92, MOST_LIGHTER = 2.6;

/** How far each pixel is from the nearest of the lines, in this look's pixels; far away it is Infinity. */
function awayFrom({ height, step, width, x, y }: SkinLook, line: readonly Point[], reach: number): Float32Array {
  const away = new Float32Array(width * height).fill(Infinity);
  const points = line.map((point) => ({ x: (point.x - x) / step - 0.5, y: (point.y - y) / step - 0.5 }));
  points.forEach((to, index) => {
    const from = points[Math.max(0, index - 1)]!, dx = to.x - from.x, dy = to.y - from.y, long = dx * dx + dy * dy;
    const x0 = Math.max(0, Math.floor(Math.min(from.x, to.x) - reach)), x1 = Math.min(width - 1, Math.ceil(Math.max(from.x, to.x) + reach));
    const y0 = Math.max(0, Math.floor(Math.min(from.y, to.y) - reach)), y1 = Math.min(height - 1, Math.ceil(Math.max(from.y, to.y) + reach));
    for (let v = y0; v <= y1; v += 1) for (let u = x0; u <= x1; u += 1) {
      const along = long ? Math.min(1, Math.max(0, ((u - from.x) * dx + (v - from.y) * dy) / long)) : 0;
      const far = Math.hypot(u - from.x - along * dx, v - from.y - along * dy), i = v * width + u;
      if (far < away[i]!) away[i] = far;
    }
  });
  return away;
}

/**
 * Recovers narrow warm dark-ring dips that `refineSkin`'s dark-line filter dropped along the drawn under-eye band.
 * Strictly refuses non-opaque cut-out pixels, unselected areas, black lashes/pupils, white sclera, and detached
 * non-skin features (such as a brown iris above the line) by seeding BFS only along the drawn centerline itself and
 * requiring intact skin coverage both above and below the narrow dip.
 */
function underEyeCover(look: SkinLook, away: Float32Array, reach: number, fallbackLight: number): Float32Array {
  const { face, height, opaque, rawSkin, selected, skin, tone: rawTone, width } = look, size = skin.length;
  const maxSpan = Math.max(3, Math.ceil(face * 0.045));
  const minLuma = Math.max(0.004, fallbackLight * 0.05);
  const fullLuma = Math.max(0.012, fallbackLight * 0.14);
  const skinAt = (i: number): number => (selected ? (selected[i]! > 0.01 ? Math.min(1, rawSkin[i]! / selected[i]!) : 0) : rawSkin[i]!);
  const isWarmRing = (i: number): boolean => {
    if (!opaque[i] || (selected && !(selected[i]! > 0.01))) return false;
    const r = rawTone[0][i]!, g = rawTone[1][i]!, b = rawTone[2][i]!;
    const luma = linearLuma709(r, g, b);
    return r >= g * 0.95 && b / Math.max(1e-4, r) < 0.78 && luma > minLuma && luma < fallbackLight * 0.95;
  };
  const isBracketed = (u: number, v: number): boolean => {
    let above = false, below = false;
    for (let d = 1; d <= maxSpan && !above; d += 1) if (v - d >= 0 && skinAt((v - d) * width + u) > 0.6) above = true;
    if (!above) return false;
    for (let d = 1; d <= maxSpan && !below; d += 1) if (v + d < height && skinAt((v + d) * width + u) > 0.6) below = true;
    return below;
  };
  // Seed BFS strictly on the user's drawn centerline where underlying skin dipped below 0.65.
  const seedBand = Math.max(2, reach * 0.35), maxBand = reach * 0.95;
  const visited = new Uint8Array(size), queue: number[] = [];
  for (let i = 0; i < size; i += 1) {
    if (away[i]! > seedBand || skinAt(i) >= 0.65 || !isWarmRing(i)) continue;
    const u = i % width, v = (i / width) | 0;
    if (!isBracketed(u, v)) continue;
    visited[i] = 1;
    queue.push(i);
  }
  if (!queue.length) return skin;
  for (let head = 0; head < queue.length; head += 1) {
    const cur = queue[head]!, u = cur % width, v = (cur / width) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nu = u + dx, nv = v + dy;
      if (nu < 0 || nv < 0 || nu >= width || nv >= height) continue;
      const ni = nv * width + nu;
      if (visited[ni] || away[ni]! > maxBand || skinAt(ni) >= 0.65 || !isWarmRing(ni) || !isBracketed(nu, nv)) continue;
      visited[ni] = 1;
      queue.push(ni);
    }
  }
  const delta = new Float32Array(size), combined = new Float32Array(size);
  for (let i = 0; i < size; i += 1) combined[i] = skinAt(i);
  for (const i of queue) {
    const weight = ramp(minLuma, fullLuma, linearLuma709(rawTone[0][i]!, rawTone[1][i]!, rawTone[2][i]!));
    if (weight > combined[i]!) {
      delta[i] = weight - combined[i]!;
      combined[i] = weight;
    }
  }
  const closed = closedIn(combined, width, height, face);
  // Feather only the recovered dip so surrounding skin edges stay crisp and closed eye interiors stay strictly zero.
  boxBlur(delta, width, height, Math.max(1, face * 0.004));
  const eyeSkin = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    if (!opaque[i]) continue;
    const sel = selected ? selected[i]! : 1;
    const add = visited[i] || rawSkin[i]! > 0 ? delta[i]! * sel : 0;
    eyeSkin[i] = Math.min(sel, (rawSkin[i]! + add) * (1 - closed[i]!));
  }
  return eyeSkin;
}

/** Under each line the shade gets lighter, toward the cheek directly below it. Never darker. Null when no line lies on skin. */
export function tiredEyes(look: SkinLook, lines: readonly (readonly Point[])[]): TonePicture | null {
  const { face, height, skin, width } = look, size = skin.length, reach = face * LINE_REACH;
  const share: Tone = [new Float32Array(size).fill(1), new Float32Array(size).fill(1), new Float32Array(size).fill(1)];
  const cheekTone = broadTone(look, skin, Math.max(1, face * 0.015));
  let touched = false;
  for (const line of lines) {
    const away = awayFrom(look, line, reach * 3.0);
    const middle = line.reduce((sum, point) => sum + (point.y - look.y) / look.step, 0) / Math.max(1, line.length);
    const near: number[] = [];
    for (let i = 0; i < size; i += 1) if (skin[i]! > 0.8 && away[i]! > reach * 1.15 && away[i]! < reach * 2.7 && Math.floor(i / width) > middle) near.push(i);
    if (near.length < 12) continue;
    const cheekLightAt = (i: number) => linearLuma709(cheekTone[0][i]!, cheekTone[1][i]!, cheekTone[2][i]!);
    near.sort((a, b) => cheekLightAt(a) - cheekLightAt(b));
    const cheekPixels = near.slice(Math.floor(near.length * 0.4), Math.ceil(near.length * 0.8));
    const colTone = [new Float32Array(width), new Float32Array(width), new Float32Array(width)] as const;
    const colWeight = new Float32Array(width);
    const sigma = Math.max(4, reach * 2.0);
    for (const i of cheekPixels) {
      const cx = i % width;
      const u0 = Math.max(0, Math.floor(cx - sigma * 2.5)), u1 = Math.min(width - 1, Math.ceil(cx + sigma * 2.5));
      for (let u = u0; u <= u1; u += 1) {
        const w = Math.exp(-(((u - cx) / sigma) ** 2));
        colWeight[u]! += w;
        colTone[0][u]! += w * cheekTone[0][i]!;
        colTone[1][u]! += w * cheekTone[1][i]!;
        colTone[2][u]! += w * cheekTone[2][i]!;
      }
    }
    const fallback = cheekTone.map((plane) => cheekPixels.reduce((sum, i) => sum + plane[i]!, 0) / cheekPixels.length) as [number, number, number];
    const fallbackLight = linearLuma709(...fallback);
    const eyeSkin = underEyeCover(look, away, reach, fallbackLight);
    const localTone = broadTone(look, eyeSkin, Math.max(1, face * 0.007));
    const cheek = [0, 0, 0];
    for (let i = 0; i < size; i += 1) {
      const cover = eyeSkin[i]! * (1 - ramp(reach * 0.50, reach * 1.15, away[i]!));
      if (!(cover > 0) || !(localTone[0][i]! > 0)) continue;
      const u = i % width, cw = colWeight[u]!;
      cheek[0] = cw > 1e-3 ? colTone[0][u]! / cw : fallback[0];
      cheek[1] = cw > 1e-3 ? colTone[1][u]! / cw : fallback[1];
      cheek[2] = cw > 1e-3 ? colTone[2][u]! / cw : fallback[2];
      const cheekLight = linearLuma709(cheek[0]!, cheek[1]!, cheek[2]!);
      const hereLight = linearLuma709(localTone[0][i]!, localTone[1][i]!, localTone[2][i]!);
      const lighter = Math.min(MOST_LIGHTER, Math.max(1, cheekLight / Math.max(1e-4, hereLight)));
      if (!(lighter > 1.02)) continue;
      for (let c = 0; c < 3; c += 1) {
        const tint = Math.min(1.28, Math.max(0.78, cheek[c]! / Math.max(1e-4, localTone[c]![i]!) / (cheekLight / Math.max(1e-4, hereLight))));
        const gain = Math.max(1, mix(1, lighter * tint, TOWARD_CHEEK * ramp(1.01, 1.07, lighter)));
        share[c]![i] = Math.min(share[c]![i]!, 1 / mix(1, gain, cover));
      }
      touched = true;
    }
  }
  return touched && height > 0 ? pictureOf(look, share) : null;
}
