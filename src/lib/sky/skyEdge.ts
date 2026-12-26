/**
 * Clean edges against the sky, down to a twig or a hair.
 *
 * Close to the border every pixel shows the sky, or what stands in front of it, or a mix of both. The color of either
 * is known from close by, so the share of sky in a mixed pixel follows from its own color, at the full size of the
 * photo. That finds the gaps between leaves, and leaves no light seam around a dark tree.
 */
import { boxBlur, distanceFromMask, ramp } from './skyGuidedFilter';
import type { PersonBorder } from './skyPerson';

type Channels = readonly [Float32Array, Float32Array, Float32Array];

export interface SkyEdge {
  /** Red, green and blue of the sky close by. */
  readonly sky: Channels;
  /** Red, green and blue of what stands in front of it. */
  readonly front: Channels;
  /** How much the sky varies close by. */
  readonly spread: Float32Array;
  /** From 0, where the two colors are too much alike or the border is far away, to 1. */
  readonly trust: Float32Array;
  /** -1 well inside the sky, 0 at the border, 1 well inside what stands in front. */
  readonly side: Float32Array;
  /** The greatest share of sky a pixel may have: 1 in the sky and in a tree, 0 deep inside a wall. */
  readonly limit: Float32Array;
  /** From 0 to 1: how much this is a tree or a bush with the sky behind it. */
  readonly tree: Float32Array;
}

interface SkyEdgeInput {
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  /** 1 where the sky was found. */
  readonly inside: Uint8Array;
  /** 1 where the sky goes on behind what stands in front (`skyBehind`). */
  readonly behind: Uint8Array;
  /** Where the model sees a person (`followPersonBorder`). Light hair before dark hair looks like the sky in a tree. */
  readonly person: PersonBorder | null;
  /** How many pixels deep in a person, 0 outside. */
  readonly inPerson: Float32Array | null;
  /** The last row of each column that may be sky. */
  readonly lowestRow: Int32Array;
  readonly w: number;
  readonly h: number;
  /** 0 as a rule, up to 1 to take less and down to -0.8 to take more. */
  readonly strictDelta: number;
}

const apart = (i: number, one: Channels, other: Channels): number => (
  Math.hypot(one[0][i]! - other[0][i]!, one[1][i]! - other[1][i]!, one[2][i]! - other[2][i]!)
);

/** The mean color of the pixels that `weight` names: from close by, and where there are none, that of `otherwise`. */
function colorAround(channels: Channels, weight: Float32Array, w: number, h: number, radius: number, otherwise?: Channels): Channels {
  const sum = boxBlur(weight, w, h, radius);
  let greatest = 0;
  for (const value of sum) greatest = Math.max(greatest, value);
  const enough = Math.max(1e-6, otherwise ? greatest * 0.02 : 0);
  const mean = (c: 0 | 1 | 2): Float32Array => {
    const out = boxBlur(channels[c].map((value, i) => value * weight[i]!), w, h, radius);
    // A running mean of nothing can end a hair below zero.
    for (let i = 0; i < out.length; i += 1) out[i] = (out[i]! + (otherwise?.[c][i] ?? 0) * enough) / (Math.max(0, sum[i]!) + enough);
    return out;
  };
  return [mean(0), mean(1), mean(2)];
}

/** The mean color of the sky in each row, for the gaps deep in a tree that have no open sky close by. */
function atSameHeight(channels: Channels, sure: Float32Array, w: number, h: number): Channels {
  const [r, g, b] = channels.map((channel) => {
    const out = new Float32Array(w * h);
    let known = 0;
    for (let y = 0; y < h; y += 1) {
      let sum = 0, weight = 0;
      for (let i = y * w; i < (y + 1) * w; i += 1) { sum += channel[i]! * sure[i]!; weight += sure[i]!; }
      if (weight > 0) known = sum / weight;
      out.fill(known, y * w, (y + 1) * w);
    }
    return out;
  });
  return [r!, g!, b!];
}

/** The least share of sky met on the way in from the border, before each pixel of `order`, which starts at the border. */
function leastBefore(order: readonly number[], away: Uint16Array, inside: Uint8Array, w: number, share: (i: number) => number): Float32Array {
  const before = Float32Array.from(inside), least = Float32Array.from(inside);
  for (const i of order) {
    const x = i % w, distance = away[i]!;
    let sum = 0, count = 0;
    if (x > 0 && away[i - 1]! < distance) { sum += least[i - 1]!; count += 1; }
    if (x + 1 < w && away[i + 1]! < distance) { sum += least[i + 1]!; count += 1; }
    if (i >= w && away[i - w]! < distance) { sum += least[i - w]!; count += 1; }
    if (i + w < away.length && away[i + w]! < distance) { sum += least[i + w]!; count += 1; }
    before[i] = count > 0 ? sum / count : 0;
    least[i] = Math.min(before[i]!, share(i));
  }
  return before;
}

export function readSkyEdge({ r, g, b, inside, behind, person, inPerson, lowestRow, w, h, strictDelta }: SkyEdgeInput): SkyEdge {
  const n = w * h;
  const part = (share: number, least: number): number => Math.max(least, Math.round(Math.max(w, h) * share));
  const reach = part(0.012, 4), farReach = part(0.028, 8), near = part(0.006, 2);
  const photo: Channels = [r, g, b];

  const without = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) without[i] = inside[i] ? 0 : 1;
  const depth = distanceFromMask(without, w, h, farReach);
  const away = distanceFromMask(inside, w, h, farReach);

  // The last pixels before the border are mixed already, more of them where the photo is out of focus.
  const sure = new Float32Array(n);
  for (let i = 0; i < n; i += 1) if (inside[i] && depth[i]! >= 3) sure[i] = Math.min(1, (depth[i]! - 2) / 6);
  const sky = colorAround(photo, sure, w, h, part(0.01, 3), colorAround(photo, sure, w, h, part(0.04, 10), atSameHeight(photo, sure, w, h)));
  const varied = sure.map((value, i) => (value > 0 ? value * Math.min(0.3, apart(i, photo, sky)) ** 2 : 0));
  const nearVaried = boxBlur(varied, w, h, reach), nearSure = boxBlur(sure, w, h, reach);
  const spread = nearVaried.map((value, i) => Math.sqrt(Math.max(0, value) / Math.max(0.02, nearSure[i]!)));

  // What differs most from the sky says best what stands in front of it in a tree, where most pixels are mixed. A white
  // wall before a white sky has nothing that differs: there every pixel keeps its own color, and the color decides nothing.
  const other = new Float32Array(n);
  for (let i = 0; i < n; i += 1) if (!inside[i] && away[i]! <= farReach) other[i] = Math.max(0, apart(i, photo, sky) - 0.06) ** 2;
  const usual = colorAround(photo, other, w, h, part(0.008, 3), colorAround(photo, other, w, h, part(0.032, 8), photo));
  const farthest = other.map((value, i) => (value > 0 && apart(i, photo, sky) >= apart(i, usual, sky) ? value : 0));
  const darkest = colorAround(photo, farthest, w, h, part(0.008, 3), usual);

  const layers: number[][] = Array.from({ length: farReach + 1 }, () => []);
  for (let i = 0; i < n; i += 1) if (!inside[i] && away[i]! <= farReach) layers[away[i]!]!.push(i);
  const wayIn = layers.flat();

  // Behind the twigs of a tree the sky comes back, in many small places. In rock or fur it does not, and where land goes
  // on behind the tree a light spot is snow.
  const goesOn = boxBlur(Float32Array.from(behind), w, h, 2);
  const roughShare = new Float32Array(n), light = new Float32Array(n), comesBack = new Float32Array(n);
  for (const i of wayIn) {
    const { along, beside } = placeBetween(
      r[i]!, g[i]!, b[i]!, sky[0][i]!, sky[1][i]!, sky[2][i]!, darkest[0][i]!, darkest[1][i]!, darkest[2][i]!,
    );
    roughShare[i] = 1 - Math.max(0, along) - Math.max(0, beside - 0.12) / 0.1;
    if (roughShare[i]! >= 0.35) light[i] = 1;
  }
  const before = leastBefore(wayIn, away, inside, w, (i) => roughShare[i]!);
  for (const i of wayIn) if (roughShare[i]! >= 0.7 && roughShare[i]! > before[i]! + 0.1) comesBack[i] = 1;
  const open = boxBlur(comesBack, w, h, near);

  // A broad, smooth, light place that is not the sky is a wall, snow or skin. Leaves and twigs are never smooth, but fine
  // hair before the sky is.
  const wide = part(0.003, 2);
  const isWide = new Uint8Array(n);
  const plain: Channels = [boxBlur(r, w, h, wide), boxBlur(g, w, h, wide), boxBlur(b, w, h, wide)];
  const squares = boxBlur(r.map((value, i) => value ** 2 + g[i]! ** 2 + b[i]! ** 2), w, h, wide);
  boxBlur(light, w, h, wide).forEach((share, i) => {
    const uneven = squares[i]! - plain[0][i]! ** 2 - plain[1][i]! ** 2 - plain[2][i]! ** 2;
    if (share > 0.85 && uneven < 0.07 ** 2 && !person?.nearHair[i] && apart(i, plain, sky) > 0.05 + 1.5 * spread[i]!) isWide[i] = 1;
  });
  const fromWide = distanceFromMask(isWide, w, h, wide * 2);

  // Along the edge of a wall or a rock, its own color right behind the border counts, not that of a dark window in it.
  const behindBorder = (from: number, to: number): Float32Array => (
    Float32Array.from(away, (distance, i) => (!inside[i] && distance >= from && distance <= to ? 1 : 0))
  );
  const wall = colorAround(photo, behindBorder(2, 5), w, h, part(0.004, 3), darkest);
  const core = colorAround(photo, behindBorder(6, 10), w, h, part(0.008, 3), darkest);
  // The border of a person is known, and so is the color of skin and clothes behind it.
  const clothes = person && inPerson
    ? colorAround(photo, Float32Array.from(inPerson, (deep, i) => (deep >= 2 && deep <= 5 && !person.nearHair[i] ? 1 : 0)), w, h, part(0.004, 3), wall)
    : wall;

  // In focus the color changes at once along the border, out of focus over many pixels. One looks a little farther along
  // the border for it, because a shoulder in the sun or a rounded stone also changes slowly. A faint border says little.
  const steps = new Float32Array(n), sharp = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const contrast = apart(i, core, sky);
    if ((inside[i] ? depth[i]! : away[i]!) > 4 || contrast < 0.05) continue;
    const x = i % w, left = x > 0 ? i - 1 : i, right = x + 1 < w ? i + 1 : i, up = i >= w ? i - w : i, down = i + w < n ? i + w : i;
    let sum = 0;
    for (const channel of photo) sum += (channel[right]! - channel[left]!) ** 2 + (channel[down]! - channel[up]!) ** 2;
    steps[i] = Math.min(contrast, Math.sqrt(sum));
    sharp[i] = steps[i]! ** 2 / contrast;
  }
  const along = part(0.02, 5);
  const stepsAround = boxBlur(steps, w, h, along), sharpAround = boxBlur(sharp, w, h, along);

  const front: Channels = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const trust = new Float32Array(n), side = new Float32Array(n), limit = new Float32Array(n), tree = new Float32Array(n);
  const mixing = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (inside[i]) limit[i] = 1;
    const distance = inside[i] ? depth[i]! : away[i]!;
    if (distance > farReach) continue;
    const isHair = person?.nearHair[i] === 1, isClothes = person?.near[i] === 1 && !isHair;
    const isPlain = fromWide[i]! <= wide * 2;
    const blurred = isPlain || isHair ? 0 : 1 - ramp(0.42, 0.62, (sharpAround[i]! + 0.002) / (stepsAround[i]! + 0.002));
    let through = 0;
    if (isHair) {
      // The color of fine hair before the sky lies between the two.
      const veil = placeBetween(
        wall[0][i]!, wall[1][i]!, wall[2][i]!, sky[0][i]!, sky[1][i]!, sky[2][i]!, darkest[0][i]!, darkest[1][i]!, darkest[2][i]!,
      );
      through = (1 - ramp(0.05, 0.1, veil.beside)) * (1 - ramp(0.5, 0.7, veil.along)) * (1 - ramp(2, 5, inPerson?.[i] ?? 0));
    } else if (!isPlain && !isClothes) {
      // A tree is dark all over, a rock with snow on it is not.
      const dark = apart(i, usual, sky);
      const isTree = Math.max(ramp(0.7, 0.9, dark), ramp(0.6, 0.75, dark / Math.hypot(sky[0][i]!, sky[1][i]!, sky[2][i]!, 1e-3)));
      through = ramp(0.003, 0.02, open[i]!) * isTree * ramp(0.3, 0.8, goesOn[i]!);
    }
    tree[i] = through;
    for (const c of [0, 1, 2] as const) {
      const soft = isClothes ? clothes[c][i]! : wall[c][i]! + (usual[c][i]! - wall[c][i]!) * blurred;
      front[c][i] = soft + (darkest[c][i]! - soft) * through;
    }
    side[i] = inside[i] ? -Math.min(1, (distance - 1) / 2) : Math.min(1, Math.max(0, (distance - 2 - 4 * blurred) / (3 + 5 * blurred)));
    if (Math.floor(i / w) > lowestRow[i % w]!) continue;
    const contrast = apart(i, front, sky);
    trust[i] = ramp(0.1, 0.22, contrast) * (1 - ramp(0.3, 0.55, spread[i]! / contrast));
    if (inside[i]) { trust[i]! *= 1 - ramp(farReach * 0.65, farReach, distance); continue; }
    limit[i] = through * (1 - ramp(farReach * 0.5, farReach, distance));
    mixing[i] = 1 - ramp(2 + 5 * blurred, 4 + 10 * blurred, distance);
    if (person && inPerson) {
      const loose = isHair ? 1 : blurred;
      mixing[i]! *= 1 - ramp(0.5 + 1.5 * loose, 2 + 3 * loose, inPerson[i]!);
    }
  }

  // Where the sky does not come back, its share only gets smaller on the way in: light fur behind darker hair is no sky.
  const greatest = leastBefore(wayIn, away, inside, w, (i) => 0.02 + shareOfSky(
    r[i]!, g[i]!, b[i]!, sky[0][i]!, sky[1][i]!, sky[2][i]!, front[0][i]!, front[1][i]!, front[2][i]!,
    spread[i]!, side[i]!, tree[i]!, strictDelta,
  ));
  for (const i of wayIn) limit[i] = Math.max(limit[i]!, greatest[i]! * mixing[i]!);
  return { sky, front, spread, trust, side, limit, tree };
}

/** Where a color lies on the way from the sky (0) to what stands in front (1), and how far beside that way. */
function placeBetween(
  r: number, g: number, b: number, skyR: number, skyG: number, skyB: number, frontR: number, frontG: number, frontB: number,
): { readonly along: number; readonly beside: number } {
  const wayR = frontR - skyR, wayG = frontG - skyG, wayB = frontB - skyB;
  const offR = r - skyR, offG = g - skyG, offB = b - skyB;
  const along = (offR * wayR + offG * wayG + offB * wayB) / Math.max(0.0025, wayR * wayR + wayG * wayG + wayB * wayB);
  // A camera draws a light seam along a dark edge: a little beyond the sky is still sky.
  const straight = Math.max(-0.3, along);
  return { along, beside: Math.hypot(offR - straight * wayR, offG - straight * wayG, offB - straight * wayB) };
}

/**
 * How much of the light in one pixel comes from the sky, from its color, the two colors close by, the variation of the
 * sky and the side of the border. Counting light and not area matters at a dark tree: nearly all the light in a mixed
 * pixel is sky, and what were left out of it would shine as a seam once the sky turns darker.
 */
export function shareOfSky(
  r: number, g: number, b: number,
  skyR: number, skyG: number, skyB: number,
  frontR: number, frontG: number, frontB: number,
  spread: number, side: number, tree: number, strictDelta: number,
): number {
  const contrast = Math.hypot(frontR - skyR, frontG - skyG, frontB - skyB);
  if (contrast < 1e-3) return 1;
  const { along, beside } = placeBetween(r, g, b, skyR, skyG, skyB, frontR, frontG, frontB);
  const least = Math.max(0.05, Math.min(0.3, 1.6 * spread / contrast));
  // At the border a pixel may be any mix. Farther in, what is not nearly sky is a lighter stone or a lit leaf.
  const most = (0.95 - Math.max(0, side) * (0.55 - 0.35 * ramp(0.4, 0.7, contrast))) * (1 - 0.3 * strictDelta);
  const mixed = (along - least) / Math.max(0.05, most - least);
  // A color that is no mix of the two belongs to something else in front, like snow on a ridge. Between leaves the light
  // of the sky turns a little warmer, though.
  const strange = (beside - 0.035 - 0.1 * tree - 1.5 * spread) / 0.11 * Math.min(1, 1 + side);
  const area = Math.max(0, 1 - Math.max(0, mixed)) * Math.max(0, 1 - Math.max(0, strange));
  const light = area * (skyR + skyG + skyB + 0.05);
  return light / (light + (1 - area) * (frontR + frontG + frontB + 0.05));
}
