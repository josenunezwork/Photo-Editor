import { lightWitnesses } from './lightWitnesses';
import { autoColorLevelsForPixels, type AutoColorLevels } from './photoLightFaults';

/**
 * What a gray thing in this photo looks like: `[red, green, blue]` of its encoded color with green at 1, so `[1, 1, 1]`
 * means the light is already neutral.
 */
export type PhotoNeutral = readonly [number, number, number];

export const UNCAST: PhotoNeutral = [1, 1, 1];

/** Log-chroma plane: red/green across, blue/green down, a cell every 0.04, no color at the center. */
const CELL = 0.04;
const CENTER = 25;
const SIDE = 2 * CENTER + 1;
/** Light varies along warm to cool far more than along green to magenta. */
const WARM_SPREAD = 0.6;
const GREEN_SPREAD = 0.25;
/** Beyond this it is a colored thing, not colored light. */
const FARTHEST = 0.9;
const CLUSTER_RADIUS = 0.05;
/** A smaller share of the photo than this is no evidence. */
const SMALLEST_SHARE = 0.1;

/** From this far off, a found gray needs more to be believed than being the largest group. */
const PLAIN_CAST = 0.12;
/** Colored light draws every color its way; with more than this on the other side of gray, it is sand under a blue sky. */
const OPPOSITE_SHARE = 0.1;
/** Candle light makes a gray no redder than this, and always takes about as much blue away as it adds red. Skin is redder. */
const REDDEST_LIGHT = 0.2;
const RED_PER_BLUE = 1.1;
/** A lamp takes at least twice as much blue from a white thing as it adds red. */
const LAMP_RED_PER_BLUE = 0.52;
/** A paler group at least this strong beside the strongest is the gray: the plate, not the wooden table under it. */
const PALER_RIVAL = 0.5;
const TRUE_GRAY_RADIUS = 0.05;
/** Colored light leaves no gray as it is; more of the photo than this means the found gray is beige paint in white light. */
const TRUE_GRAY_SHARE = 0.002;

/** Whether a lamp could have given a white thing this color: the logarithms of red and of blue over green. */
export function lampCouldGive(warmth: number, coolness: number): boolean {
  return warmth > 0 && warmth <= LAMP_RED_PER_BLUE * -coolness && Math.hypot(warmth, coolness) <= FARTHEST;
}

/**
 * Finds the grays by looking for the densest group of like colors that light could have given a gray thing. The plain
 * average of all colors does not do: an orange table would count as orange light, and the correction would turn grays blue.
 */
export function photoNeutral(pixels: ArrayLike<number>, weights: Uint8Array | null = null): PhotoNeutral {
  const plane = new Float64Array(SIDE * SIDE);
  let total = 0, trueGray = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3]! < 128 || (weights && !weights[index / 4])) continue;
    const red = pixels[index]!, green = pixels[index + 1]!, blue = pixels[index + 2]!;
    const light = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    if (light < 20 || Math.min(red, green, blue) < 4) continue;
    // With some channels clipped the color is no longer the thing's own; with all three it is plain white.
    const clipped = Number(red > 252) + Number(green > 252) + Number(blue > 252);
    if (clipped === 1 || clipped === 2) continue;
    // Squared: a pale wall says more about the light than a dark blue door does.
    const weight = light * light;
    total += weight;
    const warmth = Math.log(red / green), coolness = Math.log(blue / green);
    if (Math.hypot(warmth, coolness) < TRUE_GRAY_RADIUS) trueGray += weight;
    const x = warmth / CELL + CENTER, y = coolness / CELL + CENTER;
    if (x < 0 || y < 0 || x >= SIDE - 1 || y >= SIDE - 1) continue;
    // Shared between the four nearest cells, which keeps the average color of a group exact.
    const column = Math.floor(x), row = Math.floor(y), right = x - column, down = y - row, at = row * SIDE + column;
    plane[at]! += weight * (1 - right) * (1 - down);
    plane[at + 1]! += weight * right * (1 - down);
    plane[at + SIDE]! += weight * (1 - right) * down;
    plane[at + SIDE + 1]! += weight * right * down;
  }

  const scores = new Float64Array(SIDE * SIDE);
  let best = 0, bestU = 0, bestV = 0;
  for (let row = 1; row < SIDE - 1; row += 1) for (let column = 1; column < SIDE - 1; column += 1) {
    const u = (column - CENTER) * CELL, v = (row - CENTER) * CELL;
    if (Math.hypot(u, v) > FARTHEST) continue;
    let near = 0;
    for (let down = -1; down <= 1; down += 1) for (let right = -1; right <= 1; right += 1) {
      near += plane[(row + down) * SIDE + column + right]! / (1 + Math.abs(right)) / (1 + Math.abs(down));
    }
    const score = near * Math.exp(-(((u - v) / WARM_SPREAD) ** 2 + ((u + v) / GREEN_SPREAD) ** 2) / 2);
    scores[row * SIDE + column] = score;
    if (score > best) { best = score; bestU = u; bestV = v; }
  }
  const strongU = bestU, strongV = bestV;
  let nearest = Math.hypot(bestU, bestV);
  if (nearest > PLAIN_CAST) for (let row = 1; row < SIDE - 1; row += 1) for (let column = 1; column < SIDE - 1; column += 1) {
    const at = row * SIDE + column, score = scores[at]!;
    const u = (column - CENTER) * CELL, v = (row - CENTER) * CELL, far = Math.hypot(u, v);
    // On the other side of gray it is no paler view of the same light but a sky over sand.
    if (score < PALER_RIVAL * best || far >= nearest || u * strongU + v * strongV < 0) continue;
    if (score < Math.max(scores[at - 1]!, scores[at + 1]!, scores[at - SIDE]!, scores[at + SIDE]!)) continue;
    nearest = far; bestU = u; bestV = v;
  }

  let share = 0;
  for (let pass = 0; pass < 4 && best > 0; pass += 1) {
    let sum = 0, sumU = 0, sumV = 0;
    for (let row = 0; row < SIDE; row += 1) for (let column = 0; column < SIDE; column += 1) {
      const amount = plane[row * SIDE + column]!;
      const u = (column - CENTER) * CELL, v = (row - CENTER) * CELL;
      if (!amount || (u - bestU) ** 2 + (v - bestV) ** 2 > CLUSTER_RADIUS ** 2) continue;
      sum += amount; sumU += amount * u; sumV += amount * v;
    }
    if (!sum) break;
    bestU = sumU / sum; bestV = sumV / sum; share = sum / total;
  }
  let opposite = 0;
  for (let row = 0; row < SIDE; row += 1) for (let column = 0; column < SIDE; column += 1) {
    if ((column - CENTER) * bestU + (row - CENTER) * bestV < 0) opposite += plane[row * SIDE + column]!;
  }
  if (Math.hypot(bestU, bestV) > PLAIN_CAST && (trueGray > TRUE_GRAY_SHARE * total || opposite > OPPOSITE_SHARE * total
    || (bestU > Math.min(REDDEST_LIGHT, 0.04 + RED_PER_BLUE * Math.max(0, -bestV)) && !lampCouldGive(bestU, bestV)))) return UNCAST;
  if (share < SMALLEST_SHARE) return UNCAST;
  // What is redder than the reddest light is the cream of the wall itself, and stays.
  const part = REDDEST_LIGHT / Math.max(REDDEST_LIGHT, bestU);
  return [Math.exp(bestU * part), 1, Math.exp(bestV * part)];
}

/** Less than this is no cast for either witness, and only two that point the same way are believed. */
const SEEN_CAST = 0.1;
const SAME_WAY = 0.8;

function withAutoColor(neutral: PhotoNeutral, autoColor: AutoColorLevels | null | undefined): PhotoNeutral {
  if (autoColor === undefined) return neutral;
  // Clone so the shared `UNCAST` singleton is never mutated; keep non-enumerable so tuple equality and JSON stay untouched.
  const copy: PhotoNeutral = [neutral[0], neutral[1], neutral[2]];
  Object.defineProperty(copy, 'autoColor', { value: autoColor, enumerable: false });
  return copy;
}

/**
 * `photoNeutral` with the light's own witnesses beside it, for a photo `width` pixels wide. Nobody has said there is a cast here,
 * so they only confirm one: where the found gray is too weak it takes the paler of the two, and where none was found (blue shade
 * in a room) they stand in for it. Warm light alone is not enough then, for that is what skin and candles look like.
 * Also attaches Auto Color's stricter fault-driven `LevelsMap` without altering the neutral tuple read by Auto White Balance and Auto Levels.
 */
export function photoLightNeutral(pixels: ArrayLike<number>, width: number, weights: Uint8Array | null = null): PhotoNeutral {
  const autoColor = autoColorLevelsForPixels(pixels, width, weights);
  const gray = photoNeutral(pixels, weights), seen = lightWitnesses(pixels, width, weights);
  if (!seen) return withAutoColor(gray, autoColor);
  const [found, edges, brightest] = ([[gray[0], gray[2]], seen.edges, seen.brightest] as const).map(([red, blue]) => [Math.log(red), Math.log(blue)] as const) as [LogColor, LogColor, LogColor];
  const size = (color: LogColor) => Math.hypot(...color);
  const agree = (a: LogColor, b: LogColor) => a[0] * b[0] + a[1] * b[1] > SAME_WAY * size(a) * size(b);
  if (size(edges) <= SEEN_CAST || size(brightest) <= SEEN_CAST || !agree(edges, brightest)) return withAutoColor(gray, autoColor);
  const confirmed = gray === UNCAST ? !(edges[0] > 0 && edges[1] < 0) : agree(found, edges) && size(found) < size(edges);
  if (!confirmed) return withAutoColor(gray, autoColor);
  const light = size(edges) < size(brightest) ? edges : brightest;
  return withAutoColor([Math.exp(light[0]), 1, Math.exp(light[1])], autoColor);
}
type LogColor = readonly [red: number, blue: number];
