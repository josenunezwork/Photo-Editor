import type { ContrastParams, FadedColorParams, RestoreImage, YellowingParams } from './restoreTypes';

/** What the years did to the light and the colors of a photo, as the smallest change that undoes it. */
export interface Fading {
  readonly isMonochrome: boolean;
  /** False when only the damage on the print speaks for it, not the colors themselves. */
  readonly isSure: boolean;
  readonly contrast: ContrastParams | null;
  readonly faded: FadedColorParams | null;
  readonly yellowing: YellowingParams | null;
}

/** Long edge of the picture all measuring is done on; its pixels are means, so grain does not count. */
const SMALL_EDGE = 530;
const GREEN = 1;
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/**
 * What good photos show, as [middle, half width] of red and of blue beside green, in logarithms. Dyes that fade and paper
 * that yellows push a print out of these ranges; measured on 45 photos, clean and faded.
 */
const LIGHTS = [[0.03, 0.05], [-0.04, 0.05]] as const;
const MIDTONES = [[0.18, 0.2], [-0.2, 0.13]] as const;
/** How much a channel changes from place to place where green changes by one. */
const SWING = [[0.87, 0.12], [1.24, 0.14]] as const;
/** The paper of a print has no color of its own, or hardly any. */
const PAPER = [0, 0.03] as const;

/** Black in a good print is about this dark; what lies over it in a faded one is veil. */
const BLACK = 10;
const MOST_VEIL = 40;
const WHITE = 236;
const MOST_BRIGHTER = 36;

/** No clean photo of the 45 has blue this far under green in its lights, or its black lifted and its white dulled like this. */
const YELLOW_LIGHTS = -0.21;
/** Fresh paper may be a warm white, but not this warm. */
const YELLOW_PAPER = -0.07;
const VEILED = { black: 24, blackest: 110, white: 226 } as const;
/** Many old prints keep a light paper. Then blacks this gray under lights this yellow (blue under green) tell of the years; no clean photo has both. */
const PALE = { black: 30, lights: -0.055 } as const;
/** A gray print strays from its one tint at most this far where it yellowed unevenly, and a photo of beige things further. */
const ONE_TINT = 0.004;
const TINTED = 0.012;
const DYES_GONE = { red: 0.68, blue: 0.9, black: 20, blackest: 130 } as const;

interface Small { readonly width: number; readonly height: number; readonly channels: readonly [Float32Array, Float32Array, Float32Array] }

const isPlain = (small: Small, index: number): boolean => {
  const [r, g, b] = small.channels, low = Math.min(r[index]!, g[index]!, b[index]!), high = Math.max(r[index]!, g[index]!, b[index]!);
  return low >= 250 || high <= 5;
};

/** Block means, without the plain white or black strips a scanner leaves around a print. */
function smaller(image: RestoreImage): Small {
  const by = Math.max(1, Math.round(Math.max(image.width, image.height) / SMALL_EDGE));
  const width = Math.max(1, Math.floor(image.width / by)), height = Math.max(1, Math.floor(image.height / by));
  const channels = [0, 1, 2].map(() => new Float32Array(width * height)) as [Float32Array, Float32Array, Float32Array];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (let down = 0; down < by; down += 1) for (let right = 0; right < by; right += 1) {
      sum += image.data[((y * by + down) * image.width + x * by + right) * 4 + c]!;
    }
    channels[c]![y * width + x] = sum / by / by;
  }
  const whole: Small = { width, height, channels };
  const rowIsPlain = (y: number): boolean => { let plain = 0; for (let x = 0; x < width; x += 1) plain += Number(isPlain(whole, y * width + x)); return plain > 0.98 * width; };
  const columnIsPlain = (x: number): boolean => { let plain = 0; for (let y = 0; y < height; y += 1) plain += Number(isPlain(whole, y * width + x)); return plain > 0.98 * height; };
  let top = 0, bottom = height, left = 0, right = width;
  while (top < height / 3 && rowIsPlain(top)) top += 1;
  while (bottom > (2 * height) / 3 && rowIsPlain(bottom - 1)) bottom -= 1;
  while (left < width / 3 && columnIsPlain(left)) left += 1;
  while (right > (2 * width) / 3 && columnIsPlain(right - 1)) right -= 1;
  return !top && !left && bottom === height && right === width ? whole : partOf(whole, left, top, right, bottom);
}

function partOf({ width, channels }: Small, left: number, top: number, right: number, bottom: number): Small {
  const w = right - left, h = bottom - top;
  return {
    width: w, height: h,
    channels: channels.map((channel) => Float32Array.from({ length: w * h }, (_, i) => channel[(top + Math.floor(i / w)) * width + left + (i % w)]!)) as unknown as Small['channels'],
  };
}

const quantile = (values: ArrayLike<number>, part: number): number => {
  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))] ?? 0;
};

/**
 * The picture of a print with a white border, and the color of that border. It is the paper itself, all one light tone, and on
 * all four sides the picture begins behind a straight edge. Null for a photo that fills its frame.
 */
function insideBorder(small: Small): { readonly picture: Small; readonly paper: readonly number[] } | null {
  const { width, height, channels } = small, AWAY = 14, WIDEST = 0.25, PAPER_LIGHT = 150, rest = Math.round(0.02 * Math.max(width, height));
  const inset = Math.min(2, Math.max(1, Math.floor(Math.min(width, height) / 16)));
  const rim: number[] = [];
  for (let x = inset; x < width - inset; x += 1) rim.push(inset * width + x, (height - 1 - inset) * width + x);
  for (let y = inset; y < height - inset; y += 1) rim.push(y * width + inset, y * width + width - 1 - inset);
  const paper = channels.map((channel) => quantile(rim.map((index) => channel[index]!), 0.5));
  if (paper.reduce((sum, value, c) => sum + LUMA[c]! * value, 0) < PAPER_LIGHT) return null;
  const share = (from: number, step: number, count: number): number => {
    let same = 0;
    for (let k = 0; k < count; k += 1) same += Number(channels.every((channel, c) => Math.abs(channel[from + k * step]! - paper[c]!) < AWAY));
    return same / count;
  };
  /** How far the paper reaches in from one edge, tolerating a torn corner or a narrow outer sliver. */
  const depth = (shareAt: (k: number) => number, size: number, least: number): number => {
    const limit = WIDEST * size;
    let k = 1;
    while (k <= 3 && k < limit && shareAt(k) <= least) k += 1;
    const start = k;
    while (k < limit && shareAt(k) > least) k += 1;
    return k > start && k < limit && k + rest < size && shareAt(k + rest) < 0.72 ? k + rest : 0;
  };
  const sides = [
    [(k: number) => share(k * width, 1, width), height],
    [(k: number) => share(width - 1 - k, width, height), width],
    [(k: number) => share((height - 1 - k) * width, 1, width), height],
    [(k: number) => share(k, width, height), width],
  ] as const;
  const strict = sides.map(([shareAt, size]) => depth(shareAt, size, 0.9));
  const relaxed = sides.map(([shareAt, size], i) => strict[i]! || depth(shareAt, size, 0.78));
  if (Math.min(...relaxed) === 0) return null;
  // A single torn corner lowers the paper share on at most two adjacent sides; keep strict 0.90 on the rest.
  const soft = [0, 1, 2, 3].filter((i) => strict[i] === 0);
  if (soft.length > 2 || (soft.length === 2 && soft[1]! - soft[0]! !== 1 && !(soft[0] === 0 && soft[1] === 3))) return null;
  const [top, right, bottom, left] = relaxed as [number, number, number, number];
  return { picture: partOf(small, left, top, width - right, height - bottom), paper };
}
const logOf = (value: number): number => Math.log(Math.max(1.5, value) / 255);

/** Robust slope through zero: how much `one` changes where `other` changes by one. */
function slope(one: readonly number[], other: readonly number[]): number {
  let at = 1;
  for (let round = 0; round < 12; round += 1) {
    let xx = 0, yy = 0;
    for (let i = 0; i < one.length; i += 1) {
      const a = one[i]!, b = other[i]!;
      if (a * b <= 0) continue;
      const off = (a - at * b) / Math.hypot(1, at) / (0.25 * Math.hypot(a, b) + 0.01), weight = 1 / (1 + off * off) ** 2;
      xx += weight * b * b; yy += weight * a * a;
    }
    if (!xx || !yy) return at;
    at = Math.sqrt(yy / xx);
  }
  return at;
}

interface Signs {
  readonly light: readonly number[]; readonly middle: readonly number[]; readonly swing: readonly [number, number];
  /** The border of the print, where it has one. */
  readonly paper: readonly number[] | null;
}

function readSigns(small: Small, paper: readonly number[] | null): Signs {
  const logs = small.channels.map((channel) => Float32Array.from(channel, (value) => Math.log(Math.max(4, value) / 255)));
  const steps: number[][] = [[], [], []];
  const { width, height, channels } = small, step = 2;
  for (const [dx, dy] of [[step, 0], [0, step]] as const) for (let y = 0; y < height - dy; y += 1) for (let x = 0; x < width - dx; x += 1) {
    const a = y * width + x, b = a + dy * width + dx;
    if (Math.abs(logs[GREEN]![a]! - logs[GREEN]![b]!) < 0.03) continue;
    if (channels.some((channel) => Math.min(channel[a]!, channel[b]!) < 8 || Math.max(channel[a]!, channel[b]!) > 250)) continue;
    logs.forEach((channel, c) => steps[c]!.push(channel[a]! - channel[b]!));
  }
  const enough = steps[0]!.length > 400;
  return {
    light: channels.map((channel) => logOf(quantile(channel, 0.995))),
    middle: logs.map((channel) => channel.reduce((sum, value) => sum + value, 0) / channel.length),
    swing: enough ? [slope(steps[0]!, steps[GREEN]!), slope(steps[2]!, steps[GREEN]!)] : [SWING[0][0], SWING[1][0]],
    paper: paper && paper.map(logOf),
  };
}

/**
 * A small power and factor for red or blue after which light, middle tones and swing lie well in the range of good photos:
 * halfway between its edge and its middle. A value inside its range pulls only a little, so a warm room stays warm.
 */
function smallestChange(signs: Signs, side: 0 | 1): { readonly power: number; readonly factor: number } {
  const c = side === 0 ? 0 : 2, light = signs.light[c]!, middle = signs.middle[c]!, swing = signs.swing[side];
  let power = 1, factor = 0;
  for (let round = 0; round < 30; round += 1) {
    // Least squares in two unknowns: the sums of the normal equations.
    let pp = 0, pf = 0, ff = 0, p = 0, f = 0;
    const want = (byPower: number, byFactor: number, base: number, [center, half]: readonly [number, number], spread: number) => {
      const now = byPower * power + byFactor * factor - base, edge = Math.max(center - half, Math.min(center + half, now));
      const inside = edge === now, weight = (inside ? 0.25 : 1) / spread, goal = (inside ? center : (edge + center) / 2) + base;
      pp += (byPower * weight) ** 2; pf += byPower * byFactor * weight ** 2; ff += (byFactor * weight) ** 2;
      p += byPower * goal * weight ** 2; f += byFactor * goal * weight ** 2;
    };
    want(light, 1, signs.light[GREEN]!, LIGHTS[side], 0.06);
    if (signs.paper) want(signs.paper[c]!, 1, signs.paper[GREEN]!, PAPER, 0.06);
    want(middle, 1, signs.middle[GREEN]!, MIDTONES[side], 0.3);
    want(swing, 0, 0, SWING[side], 0.12);
    want(1, 0, 0, [1, 0], 0.3);
    want(0, 1, 0, [0, 0], 0.25);
    const determinant = pp * ff - pf * pf;
    power = (power + (p * ff - f * pf) / determinant) / 2;
    factor = (factor + (f * pp - p * pf) / determinant) / 2;
  }
  return { power, factor };
}

/** Oklab a and b: how red and how yellow a color is, whatever its light. */
function tint(red: number, green: number, blue: number): readonly [number, number, number] {
  const [r, g, b] = [red, green, blue].map((value) => { const v = value / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/**
 * Whether the photo is black and white, and how yellow its paper is. Such a print has one tint for each tone; where it
 * yellowed unevenly or got a brown spot, it strays only the way paper yellows. Colored things stray every way.
 */
function readPaper(small: Small, lights: number): { readonly isMonochrome: boolean; readonly isYellow: boolean } {
  const TONES = 12, YELLOWING = [0.25, 0.968] as const;
  const tones: [number, number][][] = Array.from({ length: TONES }, () => []);
  const [r, g, b] = small.channels;
  for (let i = 0; i < r.length; i += 2) {
    const [light, red, yellow] = tint(r[i]!, g[i]!, b[i]!);
    tones[Math.min(TONES - 1, Math.max(0, Math.floor(light * TONES)))]!.push([red, yellow]);
  }
  const across: number[] = [], along: number[] = [], yellows: number[] = [];
  for (const tone of tones) {
    if (tone.length < 8) continue;
    const red = quantile(tone.map((at) => at[0]), 0.5), yellow = quantile(tone.map((at) => at[1]), 0.5);
    for (const at of tone) {
      across.push(Math.abs((at[0] - red) * YELLOWING[1] - (at[1] - yellow) * YELLOWING[0]));
      along.push((at[0] - red) * YELLOWING[0] + (at[1] - yellow) * YELLOWING[1]);
      yellows.push(at[1]);
    }
  }
  const yellow = quantile(yellows, 0.5);
  const spread = quantile(along, 0.99) - quantile(along, 0.01);
  const strays = quantile(across, 0.98), isGray = strays < ONE_TINT && spread < 0.05;
  // Yellow paper leaves no white; a cream candle in a beige room does. A gray print has no tint of its own.
  return { isMonochrome: isGray || (strays < 0.0065 && spread < 0.012), isYellow: isGray ? yellow > TINTED : yellow > 0.02 && lights < -0.08 };
}

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
const rounded = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * Measures how a photo faded. `isDamaged` says that dust, scratches or stains were found: then a print shows its age
 * already, and colors just outside the usual range count as faded too.
 */
export function findFading(image: RestoreImage, isDamaged = false): Fading {
  const whole = smaller(image), border = insideBorder(whole), small = border?.picture ?? whole;
  const luma = small.channels[0].map((red, i) => LUMA[0] * red + LUMA[1] * small.channels[1][i]! + LUMA[2] * small.channels[2][i]!);
  const dark = small.channels.map((channel) => quantile(channel, 0.005)), black = Math.min(...dark), blackest = Math.max(...dark);
  const white = quantile(luma, 0.995);
  const light = small.channels.map((channel) => logOf(quantile(channel, 0.995))), lights = light[2]! - light[GREEN]!;
  const paper = readPaper(small, lights), { isMonochrome } = paper;
  const isPale = isMonochrome ? (paper.isYellow || (black >= PALE.black && (border !== null || isDamaged))) : black >= PALE.black && lights <= PALE.lights;
  const isVeiled = black >= VEILED.black && blackest <= VEILED.blackest && (white <= VEILED.white || isPale);

  let contrast: ContrastParams | null = null;
  if (isVeiled) {
    const low = clamp(black - BLACK, 0, MOST_VEIL) / 255, bright = Math.min(WHITE, white + MOST_BRIGHTER) / 255;
    contrast = { lowInput: rounded(low), highInput: rounded(Math.min(1, low + (white / 255 - low) / bright)), gamma: 1 };
  }
  if (isMonochrome) {
    const isMonoSure = !contrast || paper.isYellow || white <= VEILED.white || border !== null;
    return { isMonochrome, isSure: isMonoSure, contrast, faded: null, yellowing: paper.isYellow ? { monochrome: true, gains: [...LUMA] } : null };
  }

  const low = contrast?.lowInput ?? 0, high = contrast?.highInput ?? 1;
  const stretched = (value: number, from: number, to: number): number => 255 * clamp((value / 255 - from) / (to - from), 0, 1);
  const evened: Small = { ...small, channels: small.channels.map((channel) => channel.map((value) => stretched(value, low, high))) as unknown as Small['channels'] };
  const raw = readSigns(small, null);
  const isYellow = lights <= YELLOW_LIGHTS || (border !== null && logOf(border.paper[2]!) - logOf(border.paper[GREEN]!) <= YELLOW_PAPER);
  const dyesGone = black >= DYES_GONE.black && blackest <= DYES_GONE.blackest && (raw.swing[0] <= DYES_GONE.red || raw.swing[1] <= DYES_GONE.blue);
  const isSure = isVeiled || isYellow || dyesGone;
  if (!isSure && !isDamaged) return { isMonochrome, isSure: true, contrast, faded: null, yellowing: null };

  // What is left of the veil after the contrast has its color; black in a good print has none.
  const floors = evened.channels.map((channel) => quantile(channel, 0.005)), floor = Math.min(...floors);
  const takesVeil = isVeiled || dyesGone;
  const lows = floors.map((value) => (takesVeil ? clamp((value - floor) * 0.7 + Math.max(0, floor - BLACK), 0, 50) / 255 : 0));
  const cleared: Small = { ...evened, channels: evened.channels.map((channel, c) => channel.map((value) => stretched(value, lows[c]!, 1))) as unknown as Small['channels'] };
  const signs = readSigns(cleared, border && border.paper.map((value, c) => stretched(stretched(value, low, high), lows[c]!, 1)));
  const red = smallestChange(signs, 0), blue = smallestChange(signs, 1);
  const powers = [red.power, 1, blue.power], factors = [red.factor, 0, blue.factor];

  // Both changes keep the light of the middle tones.
  const lightOf = (logs: readonly number[]): number => Math.log(logs.reduce((sum, value, c) => sum + LUMA[c]! * Math.exp(value), 0));
  const middle = lightOf(signs.middle), bent = lightOf(signs.middle.map((value, c) => value * powers[c]!));
  const evenPower = clamp(middle / bent, 0.6, 1.6);
  const factorLight = lightOf(signs.middle.map((value, c) => value * powers[c]! * evenPower + factors[c]!)) - middle;
  const gains = factors.map((factor) => rounded(Math.exp(factor - factorLight))) as [number, number, number];
  const channel = (c: number): readonly [number, number, number] => [rounded(lows[c]!), 1, rounded(1 / (powers[c]! * evenPower))];
  const bends = powers.some((power) => Math.abs(power - 1) > 0.05) || lows.some((value) => value > 0.012);
  const shifts = factors.some((factor) => Math.abs(factor) > 0.03);
  return {
    isMonochrome,
    isSure,
    contrast,
    faded: bends ? { red: channel(0), green: channel(1), blue: channel(2) } : null,
    yellowing: shifts ? { monochrome: false, gains } : null,
  };
}
