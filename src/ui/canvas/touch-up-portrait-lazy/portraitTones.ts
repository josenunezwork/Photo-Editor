/**
 * Shine and tired eyes, each as one small smooth picture that is laid over the photo: a multiply takes light away, a divide
 * gives light. Both are far smoother than a pore or a fold, so all that is fine in the skin stays as it is.
 */
import { linearLuma709, linearToSrgbChannel } from '@/lib/color/color';
import { oklabOf } from '@/lib/color/oklab';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Point } from '@/model/types';
import { SRGB_TO_LINEAR_U8, boxBlur, enlarge, weightedMean } from '@/ui/canvas/smooth-skin-lazy/skinArea';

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
      r += SRGB_TO_LINEAR_U8[photo.data[at]!]!; g += SRGB_TO_LINEAR_U8[photo.data[at + 1]!]!; b += SRGB_TO_LINEAR_U8[photo.data[at + 2]!]!;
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
  return weightedMean(planes, weight, width, height, radius * 0.7);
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

/** A patch of shine this many face widths away from anything but skin lies openly on it. */
const OPEN_SKIN = 0.07;
/** This much of a sheen that belongs to the shape of the face still goes. The middle of the slider (`opacityOf` in touchUpLayers.ts) makes it about 0.08, leaving clean nose-tip highlights natural. */
const SHEEN_GOES = 0.10;
/** A wet spot may lie on a sheen that reaches the hair. Above the higher shares of the light it stands by itself; there it has to shine as strongly and be as wide, in face widths, as only a wet spot does, or it is the top of the sheen. */
const HEIGHTS = [0.05, 0.28] as const, STRONG = [0.37, 0.42] as const, WIDE = [0.065, 0.08] as const;
/** At most this share of the skin this many face widths away may be lighter than a wet spot: a patch at the foot of the sunlit side of a forehead is none. */
const FARTHER = 0.12, LIGHTER_ROUND = [0.12, 0.25] as const;
/** Of a spot weaker than this share of the light only the core stands out, and its rim is looked for; if it throws back enough light at all, which is as much on dark skin as on fair skin. */
const WEAK = [0.26, 0.32] as const, THROWN = [0.10, 0.14] as const;
/** The skin under a wet spot is read from the skin within this share of a face's width, and stays lighter than that by this. */
const UNDER = 0.1, UNDER_WEAK = 0.14, WET_STAYS_LIGHTER = 1.03;
/** How far the faint outskirts of a glare are looked for, as a share of a face's width. */
const GLARE_SPREADS = 0.03, RIM_SPREADS = 0.05;

/**
 * Oily glare lies openly on a forehead or a cheek, with skin on every side. The sheen that a cheekbone, the bridge of a nose
 * or the side toward a window has by nature runs along an eye, a nostril, the hair or the edge of the face: it is what gives
 * the face its shape, and most of it stays. Returns where wet spots lie, 0 to 1, with their faint outskirts: left behind
 * those would be a pale ring.
 */
function wetSpots({ face, height, skin, width }: SkinLook, shine: Float32Array, light: (i: number) => number): { readonly wet: Float32Array; /** The same for spots whose rim is still to be found. */ readonly core: Float32Array } {
  const core = new Float32Array(shine.length), afar = Math.max(1, Math.round(face * FARTHER)) / Math.max(1, Math.round(face * OPEN_SKIN));
  const size = shine.length, reach = Math.max(1, Math.round(face * OPEN_SKIN)), wet = new Float32Array(size), part = shine.map((value, i) => (value > 0 ? value / light(i) : 0));
  const ways = Array.from({ length: 16 }, (_, k) => [Math.round(Math.cos(k * Math.PI / 8) * reach), Math.round(Math.sin(k * Math.PI / 8) * reach)] as const);
  for (const least of HEIGHTS) {
    const { components, labels } = labelComponents(Uint8Array.from(part, (value) => value > least ? 1 : 0), width, height, 8), count = components.length + 1;
    const on = new Float64Array(count), all = new Float64Array(count), most = new Float64Array(count), area = new Float64Array(count), looked = new Float64Array(count), lighter = new Float64Array(count), thrown = new Float64Array(count), seen = new Int32Array(size);
    for (let i = 0; i < size; i += 1) {
      const patch = labels[i]!;
      if (!patch) continue;
      const x = i % width, y = Math.floor(i / width);
      most[patch] = Math.max(most[patch]!, part[i]!); thrown[patch] = Math.max(thrown[patch]!, shine[i]!); area[patch]! += 1;
      for (const [dx, dy] of ways) {
        const u = x + dx, v = y + dy, at = v * width + u, fu = x + Math.round(dx * afar), fv = y + Math.round(dy * afar), there = fv * width + fu;
        if (fu >= 0 && fv >= 0 && fu < width && fv < height && skin[there]! > 0.7) { looked[patch]! += 1; if (light(there) > light(i)) lighter[patch]! += 1; }
        if (u < 0 || v < 0 || u >= width || v >= height) { all[patch]! += 1; continue; }
        if (labels[at] === patch || seen[at] === patch) continue;
        seen[at] = patch;
        all[patch]! += 1;
        if (skin[at]! > 0.7) on[patch]! += 1;
      }
    }
    const isWet = Float32Array.from(on, (skinRound, patch) => ramp(0.96, 0.99, skinRound / Math.max(1, all[patch]!)) * (1 - ramp(LIGHTER_ROUND[0], LIGHTER_ROUND[1], lighter[patch]! / Math.max(1, looked[patch]!)))
      * (least === HEIGHTS[0] ? 1 : ramp(STRONG[0], STRONG[1], most[patch]!) * ramp(WIDE[0], WIDE[1], Math.sqrt(area[patch]!) / face)));
    for (let i = 0; i < size; i += 1) {
      const patch = labels[i]!;
      wet[i] = Math.max(wet[i]!, isWet[patch]!);
      if (least === HEIGHTS[0]) core[i] = isWet[patch]! * (1 - ramp(WEAK[0], WEAK[1], most[patch]!)) * ramp(THROWN[0], THROWN[1], thrown[patch]!);
    }
  }
  // As far as the wet spots reach, and a little further, falling off evenly.
  for (let twice = 0; twice < 2; twice += 1) boxBlur(wet, width, height, Math.max(1, face * GLARE_SPREADS));
  return { core, wet };
}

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
      const goes = Math.max(0, Math.min(pale * SHINE_GOES, light - lightAround * STAYS_LIGHTER));
      shine[i] = gate * goes;
    }
    if (round === 0) weight = skin.map((value, i) => shine[i] ? value * (1 - 0.96 * ramp(0.01, 0.10, shine[i]! / linearLuma709(patch[0][i]!, patch[1][i]!, patch[2][i]!))) : value);
  }
  const lightAt = (tone: Tone, i: number) => linearLuma709(tone[0][i]!, tone[1][i]!, tone[2][i]!), { core: near, wet } = wetSpots(look, shine, (i) => lightAt(patch, i));
  // Its rim is as far as it is lighter than the skin round it, and is no guide to that skin: found anew each time that skin is.
  const rim = wet.map((value) => ramp(0.04, 0.2, value));
  for (let twice = 0; twice < 2; twice += 1) boxBlur(near, width, height, Math.max(1, face * RIM_SPREADS));
  const readUnder = (radius: number) => broadTone(look, skin.map((value, i) => value * (1 - rim[i]!) + 1e-4 * value), face * radius), under = readUnder(UNDER);
  for (let round = 0; round < 4 && near.some((value) => value > 0.01); round += 1) {
    const wide = readUnder(UNDER_WEAK);
    for (let i = 0; i < size; i += 1) for (let c = 0; c < 3; c += 1) under[c]![i] = mix(under[c]![i]!, wide[c]![i]!, ramp(0.01, 0.06, near[i]!));
    for (let i = 0; i < size; i += 1) if (near[i]! > 0.01) rim[i] = Math.max(rim[i]!, ramp(0.01, 0.06, near[i]!) * ramp(1.03, 1.10, lightAt(patch, i) / Math.max(1e-4, lightAt(under, i))));
  }
  for (let i = 0; i < size; i += 1) {
    const own = shine[i]! * SHEEN_GOES, isIn = Math.max(ramp(0.08, 0.45, wet[i]!), rim[i]!) * ramp(0.72, 0.90, broadSkin[i]!);
    shine[i] = isIn ? mix(own, Math.max(0, lightAt(patch, i) - lightAt(under, i) * WET_STAYS_LIGHTER), isIn) : own;
    if (isIn) for (let c = 0; c < 3; c += 1) around[c]![i] = mix(around[c]![i]!, under[c]![i]!, isIn);
  }
  const share: Tone = [new Float32Array(size).fill(1), new Float32Array(size).fill(1), new Float32Array(size).fill(1)];
  let most = 0;
  for (let i = 0; i < size; i += 1) {
    if (shine[i]! <= 0) continue;
    const light = linearLuma709(patch[0][i]!, patch[1][i]!, patch[2][i]!), lightAround = linearLuma709(around[0][i]!, around[1][i]!, around[2][i]!);
    const left = (light - shine[i]!) / light;
    // The light may be blue or yellow, so what is left takes on the color of the skin round it to avoid turning gray.
    // Inside a burnt-out wet glare core (`wet > 0.3`), allow deeper channel damping so dark skin does not leave a gray core.
    const isCore = ramp(0.25, 0.55, wet[i]!);
    const own = Math.min(0.95, 3.8 * shine[i]! / light), cover = Math.min(1, skin[i]! / 0.6), floor = mix(0.2, 0.1, isCore);
    most = Math.max(most, (1 - left) * cover);
    for (let c = 0; c < 3; c += 1) {
      const was = patch[c]![i]!;
      const plain = Math.max(0, was - shine[i]!), like = around[c]![i]! / lightAround * light * left;
      share[c]![i] = mix(1, Math.min(1, Math.max(floor, mix(plain, like, own) / was)), cover);
    }
  }
  return { picture: pictureOf(look, share), most };
}

/** Half the width of what one line covers, as a share of a face's width. */
export const LINE_REACH = 0.042;
/** At 100 % the shade reaches close to the cheek right below it without losing pores; the 50 % default keeps natural depth. */
const TOWARD_CHEEK = 0.92, MOST_LIGHTER = 2.6;
/** The lid close to the lashes is not part of the ring: above the line the light fades out between these shares of its reach, below it between the others. */
const LID = [0.42, 1.0] as const, BELOW = [0.60, 1.25] as const;
/** By this much more blue for its red than the cheek a place is a ring, and takes on the color of the cheek. */
const BLUER = 0.16;
/** A place this much warmer than the cheek is a lid or the side of a nose in its own light: lit up like a ring it would glow, so it keeps most of its shade. */
const WARMER = [0.12, 0.40] as const, WARM_LIFT = 0.12;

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

/** How high the line runs over each column of the look; past its ends as high as they are. */
function heightOf({ step, x, y }: SkinLook, line: readonly Point[]): (u: number) => number {
  const points = line.map((point) => ({ x: (point.x - x) / step - 0.5, y: (point.y - y) / step - 0.5 })).sort((a, b) => a.x - b.x);
  return (u) => {
    const next = points.findIndex((point) => point.x >= u), to = points[next < 0 ? points.length - 1 : next]!, from = points[Math.max(0, (next < 0 ? points.length : next) - 1)]!;
    return to.x > from.x && u > from.x ? mix(from.y, to.y, Math.min(1, (u - from.x) / (to.x - from.x))) : to.y;
  };
}

/**
 * The skin under an eye as far as a drawn line reaches. A dark ring differs so much from the cheek that it was left out of
 * the skin as if it were a brow; the line says that it is skin after all. So from the line outward everything counts that
 * goes on without a step: no lash, no pupil and no white of the eye, nothing clear and nothing that is not selected.
 */
function underEyeCover(look: SkinLook, away: Float32Array, reach: number, cheekLight: number): Float32Array {
  const { face, height, opaque, selected, skin, tone: [red, green, blue], width } = look, size = skin.length;
  const lightAt = (i: number): number => linearLuma709(red[i]!, green[i]!, blue[i]!), isOpen = (i: number): boolean => opaque[i] === 1 && (!selected || selected[i]! > 0.01);
  const onLine: number[] = [];
  for (let i = 0; i < size; i += 1) if (away[i]! < Math.max(1, reach * 0.3) && isOpen(i)) onLine.push(lightAt(i));
  if (!onLine.length) return skin;
  const middle = onLine.sort((a, b) => a - b)[onLine.length >> 1]!, least = middle * 0.24 * Math.min(1, middle / 0.2), most = Math.max(cheekLight * 1.05, middle * 1.4);
  const isUnderEye = (i: number): boolean => {
    const light = lightAt(i);
    return isOpen(i) && light > least && light < most && red[i]! >= green[i]! * 0.95 && red[i]! >= blue[i]! * 0.82;
  };
  // Upward from the cheek: a line that runs on beyond the skin that was found takes nothing with it.
  const overCheek = new Uint8Array(size), high = Math.ceil(reach * 2.2), since = new Uint16Array(width).fill(high + 1);
  for (let i = size - 1; i >= 0; i -= 1) { const u = i % width; since[u] = skin[i]! > (selected ? 0.6 * Math.max(0.02, selected[i]!) : 0.6) ? 0 : Math.min(high + 1, since[u]! + 1); if (since[u]! <= high) overCheek[i] = 1; }
  const found = new Uint8Array(size), queue: number[] = [];
  for (let i = 0; i < size; i += 1) if (away[i]! < reach * 0.3 && overCheek[i] && isUnderEye(i)) { found[i] = 1; queue.push(i); }
  for (let head = 0; head < queue.length; head += 1) {
    const from = queue[head]!, u = from % width, light = lightAt(from);
    for (const to of [u > 0 ? from - 1 : -1, u < width - 1 ? from + 1 : -1, from - width, from + width]) {
      if (to < 0 || to >= size || found[to] || away[to]! > reach * 1.2 || !isUnderEye(to) || lightAt(to) < light * 0.6) continue;
      found[to] = 1;
      queue.push(to);
    }
  }
  // Its small gaps, a crease or a glint, belong to it, and its rim is soft.
  const near = Float32Array.from(found);
  boxBlur(near, width, height, Math.max(1, face * 0.007));
  const cover = new Float32Array(size);
  for (let i = 0; i < size; i += 1) if (isOpen(i)) cover[i] = Math.max(skin[i]!, overCheek[i]! * ramp(0.3, 0.75, near[i]!) * ramp(least * 0.6, least, lightAt(i)) * (selected ? selected[i]! : 1));
  return cover;
}

/**
 * Under each line the shade gets lighter, toward the cheek directly below it. Never darker. Null when no line lies on skin.
 *
 * The light rises for red, green and blue alike, so a warm lid stays warm. The color moves only where a place is bluer than
 * the cheek, on the straight way to the color of the cheek and no further: so nothing under an eye gets greener, yellower
 * or grayer than both it and the cheek are.
 */
export function tiredEyes(look: SkinLook, lines: readonly (readonly Point[])[]): TonePicture | null {
  const { face, height, skin, width } = look, size = skin.length, reach = face * LINE_REACH;
  const share: Tone = [new Float32Array(size).fill(1), new Float32Array(size).fill(1), new Float32Array(size).fill(1)];
  const cheekTone = broadTone(look, skin, Math.max(1, face * 0.015));
  const cheekLightAt = (i: number) => linearLuma709(cheekTone[0][i]!, cheekTone[1][i]!, cheekTone[2][i]!);
  let touched = false;
  for (const line of lines) {
    const away = awayFrom(look, line, reach * 3.0), heightAt = heightOf(look, line);
    const middle = line.reduce((sum, point) => sum + (point.y - look.y) / look.step, 0) / Math.max(1, line.length);
    // In each column the lightest skin right below the line: further down a cheek may turn into shade.
    const columns: number[][] = Array.from({ length: width }, () => []);
    let near = 0;
    for (let i = 0; i < size; i += 1) if (skin[i]! > 0.8 && away[i]! > reach * 0.8 && away[i]! < reach * 2.7 && Math.floor(i / width) > middle) { columns[i % width]!.push(i); near += 1; }
    if (near < 12) continue;
    const colLight = new Float32Array(width), colTint = [new Float32Array(width), new Float32Array(width), new Float32Array(width)] as const;
    const colWeight = new Float32Array(width), colColor = new Float32Array(width), sigma = Math.max(3, reach * 1.2);
    const all = [0, 0, 0, 0, 0, 0];
    columns.forEach((column, cx) => {
      if (!column.length) return;
      column.sort((a, b) => cheekLightAt(b) - cheekLightAt(a));
      const light = cheekLightAt(column[Math.floor(column.length * 0.06)]!), tint = [0, 0, 0];
      let color = 0;
      // Shine is pale, while deep nose-side shadows are overly orange: measure skin color on lit cheek pixels and normalize each column before blending.
      for (const i of column) {
        const own = Math.max(1e-4, cheekLightAt(i));
        if (own < light * 0.5) continue;
        const sat = Math.max(0.02, 1 - cheekTone[2][i]! / Math.max(1e-4, cheekTone[0][i]!));
        const strong = Math.min(0.65, sat) ** 2;
        color += strong;
        for (let c = 0; c < 3; c += 1) tint[c]! += strong * cheekTone[c]![i]! / own;
      }
      if (color > 0) {
        for (let c = 0; c < 3; c += 1) tint[c]! /= color;
        color = 1;
      }
      all[0]! += light; all[1]! += 1; all[2]! += color;
      for (let c = 0; c < 3; c += 1) all[3 + c]! += tint[c]!;
      for (let u = Math.max(0, Math.floor(cx - sigma * 2.5)); u <= Math.min(width - 1, Math.ceil(cx + sigma * 2.5)); u += 1) {
        const w = Math.exp(-(((u - cx) / sigma) ** 2));
        colWeight[u]! += w; colLight[u]! += w * light; colColor[u]! += w * color;
        for (let c = 0; c < 3; c += 1) colTint[c]![u]! += w * tint[c]!;
      }
    });
    const fallbackLight = all[0]! / all[1]!;
    const eyeSkin = underEyeCover(look, away, reach, fallbackLight);
    const localTone = broadTone(look, eyeSkin, Math.max(1, face * 0.007));
    for (let i = 0; i < size; i += 1) {
      const u = i % width, [near, far] = Math.floor(i / width) < heightAt(u) ? LID : BELOW;
      const cover = eyeSkin[i]! * (1 - ramp(reach * near, reach * far, away[i]!));
      if (!(cover > 0) || !(localTone[0][i]! > 0)) continue;
      const isKnown = colWeight[u]! > 1e-3, cheekLight = isKnown ? colLight[u]! / colWeight[u]! : fallbackLight;
      const hereLight = Math.max(1e-4, linearLuma709(localTone[0][i]!, localTone[1][i]!, localTone[2][i]!));
      const lighter = Math.min(MOST_LIGHTER, Math.max(1, cheekLight / hereLight));
      if (!(lighter > 1.02)) continue;
      const cheek = [0, 1, 2].map((c) => (isKnown ? colTint[c]![u]! / colColor[u]! : all[3 + c]! / all[2]!));
      const tint = cheek.map((color, c) => color * hereLight / Math.max(1e-4, localTone[c]![i]!)), bluer = Math.log(tint[0]! / Math.max(1e-4, tint[2]!));
      const light = mix(1, lighter, TOWARD_CHEEK * ramp(1.01, 1.07, lighter) * mix(1, WARM_LIFT, ramp(WARMER[0], WARMER[1], -bluer)));
      // A divide cannot take light away: where the light rises little, the color moves only as far as no channel falls.
      const least = Math.min(...tint), toward = Math.min(ramp(0, BLUER, bluer), least < 1 ? (1 - 1 / light) / (1 - least) : 1);
      for (let c = 0; c < 3; c += 1) share[c]![i] = Math.min(share[c]![i]!, 1 / mix(1, light * mix(1, tint[c]!, toward), cover));
      touched = true;
    }
  }
  return touched && height > 0 ? pictureOf(look, share) : null;
}
