/**
 * Spots that come and go are redder than the skin round them, small and round: those are marked by themselves. What is only
 * darker may be a mole or a freckle and belongs to the person, so it waits for a click.
 */
import { SMOOTH_SKIN_LEAST_YELLOW } from '@/engine/ops/smoothSkin';
import { bloodIndex } from '@/ui/canvas/smooth-skin-lazy/skinArea';
import { oklabOf } from '@/lib/color/oklab';
import type { SpeckMask } from '@/lib/specks/speckPatches';
import type { Point } from '@/model/types';

import { skinMean, type LookPlace, type SkinLook } from './portraitTones';

export interface Spot {
  readonly id: string;
  /** Its middle and how far it reaches, in the photo's pixels. */
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/** How each pixel of the look differs from the skin round it. */
export interface SkinMarks {
  readonly look: SkinLook;
  readonly light: Float32Array;
  readonly red: Float32Array;
  readonly redder: Float32Array;
  readonly darker: Float32Array;
}
/** What of it tells which spot a person points at. */
export type SpotMarks = Pick<SkinMarks, 'darker' | 'redder'> & { readonly look: LookPlace };

const MOST_SPOTS = 12;
/** As shares of a face's width: pores are finer than the first, and a spot is compared with the skin within the second. */
const FINE = 0.0025, ROUND_IT = 0.036;
/** The radius of a spot, at least and at most, and of one that a person marks where nothing stands out. */
const SMALLEST = 0.006, LARGEST = 0.025, USUAL = 0.014;
/** Nothing within this share of a face's width is redder than the middle of a spot. */
const APART = 0.018;
/** Added to a lightness that is divided by, so that dark skin counts the same as light skin. */
const DARKEST = 0.14;
/**
 * A spot is at least this much redder per unit of `(light + DARKEST)` than the ring of skin round it (scaling with
 * lightness just as `darker` does, because Oklab chroma scales with lightness on dark skin), and by this many times
 * what that ring differs in itself.
 */
const REDDER_PER_LIGHT = 0.019, CLEAR_SPOT_REDDER = 0.0155, TIMES_UNEVEN = 2.2;
/** Longer for its width than this, on skin less even or darker than these, it is a fold, a shadow or a nostril. */
const LONGEST = 2.5, UNEVEN = 0.08, DARK = 0.21;
/** From here on a mark is so red that light falling off evenly over a round forehead or chin need not make one doubt it. */
const PLAINLY_RED = 0.024;
/** Skin darker than this share of what the skin has on average lies in shadow, under a chin or in a neck, and color is no guide there. */
const IN_SHADOW = 0.6;

export function readMarks(look: SkinLook): SkinMarks {
  const { face, skin, tone } = look, size = skin.length;
  const lightness = new Float32Array(size), redness = new Float32Array(size), weight = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    if (skin[i]! < 0.15) continue;
    const [l, a, b] = oklabOf(tone[0][i]!, tone[1][i]!, tone[2][i]!);
    lightness[i] = l;
    // Red beyond yellow, as Smooth Skin measures it: brown pigment moves both alike.
    redness[i] = a - Math.max(b, SMOOTH_SKIN_LEAST_YELLOW * l);
    weight[i] = skin[i]!;
  }
  const [light, red] = skinMean(look, [lightness, redness], weight, Math.max(1, face * FINE)) as [Float32Array, Float32Array];
  const [lightRound, redRound] = skinMean(look, [lightness, redness], weight, Math.max(6, face * ROUND_IT)) as [Float32Array, Float32Array];
  return {
    look, light, red,
    redder: red.map((value, i) => weight[i] ? (value - redRound[i]!) / (lightRound[i]! + DARKEST) : 0),
    darker: light.map((value, i) => weight[i] ? (lightRound[i]! - value) / (lightRound[i]! + DARKEST) : 0),
  };
}

/** How far a mark reaches and how long it is for its width, read where `plane` keeps about half of what it has in the middle. */
function shapeOf(plane: Float32Array, { face, height, width }: LookPlace, { x, y }: Point) {
  const reach = Math.ceil(face * LARGEST * 1.2), least = plane[y * width + x]! * 0.45;
  let sum = 0, count = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let dy = -reach; dy <= reach; dy += 1) for (let dx = -reach; dx <= reach; dx += 1) {
    if (dx * dx + dy * dy > reach * reach || y + dy < 0 || y + dy >= height || x + dx < 0 || x + dx >= width) continue;
    const value = plane[(y + dy) * width + x + dx]!;
    if (value < least || value <= 0) continue;
    count += 1; sum += value; sx += dx * value; sy += dy * value; sxx += dx * dx * value; syy += dy * dy * value; sxy += dx * dy * value;
  }
  if (count < 3) return null;
  const mx = sx / sum, my = sy / sum, cxx = Math.max(0.25, sxx / sum - mx * mx), cyy = Math.max(0.25, syy / sum - my * my), cxy = sxy / sum - mx * my;
  const turn = Math.sqrt((cxx - cyy) ** 2 + 4 * cxy * cxy), long = (cxx + cyy + turn) / 2, short = Math.max(0.25, (cxx + cyy - turn) / 2);
  return { radius: Math.sqrt(count / Math.PI) * 1.35, length: Math.sqrt(long / short) };
}

/** The ring of skin round a mark: its skin coverage overall and per quadrant, its lightness and redness, and each quadrant's redness. */
function ringRound({ light, look: { height, skin, width }, red }: SkinMarks, { x, y }: Point, radius: number) {
  const inner = Math.max(radius + 2, radius * 1.4), outer = Math.max(inner + 3, radius * 2.2), reach = Math.ceil(outer);
  let count = 0, onSkin = 0, collar = 0, collarSkin = 0, l = 0, ll = 0, r = 0, rr = 0, across = 0, down = 0, xx = 0, yy = 0;
  const qRed = [0, 0, 0, 0], qCount = [0, 0, 0, 0], qSkin = [0, 0, 0, 0], qAll = [0, 0, 0, 0];
  for (let dy = -reach; dy <= reach; dy += 1) for (let dx = -reach; dx <= reach; dx += 1) {
    const far = dx * dx + dy * dy, u = x + dx, v = y + dy, i = v * width + u;
    if (far > outer * outer) continue;
    const sk = u < 0 || v < 0 || u >= width || v >= height ? 0 : skin[i]!;
    const q = (dx >= 0 ? 1 : 0) + (dy >= 0 ? 2 : 0);
    if (far >= radius * radius) {
      qSkin[q]! += sk; qAll[q]! += 1;
      if (far < inner * inner) { collar += 1; if (sk >= 0.65) collarSkin += 1; }
    }
    if (far < inner * inner) continue;
    count += 1;
    if (sk < 0.55) continue;
    onSkin += 1; l += light[i]!; ll += light[i]! ** 2; r += red[i]!; rr += red[i]! ** 2;
    across += dx * light[i]!; down += dy * light[i]!; xx += dx * dx; yy += dy * dy;
    qRed[q]! += red[i]!; qCount[q]! += 1;
  }
  const n = Math.max(1, onSkin), slope = (across * across / Math.max(1, xx) + down * down / Math.max(1, yy)) / n;
  let maxQuadRed = r / n, minQuadSkin = 1;
  for (let q = 0; q < 4; q += 1) {
    if (qCount[q]! > 0) maxQuadRed = Math.max(maxQuadRed, qRed[q]! / qCount[q]!);
    if (qAll[q]! > 0) minQuadSkin = Math.min(minQuadSkin, qSkin[q]! / qAll[q]!);
  }
  return {
    skin: onSkin / Math.max(1, count), minQuadSkin, collarSkin: collarSkin / Math.max(1, collar),
    light: l / n, red: r / n, maxQuadRed,
    uneven: Math.sqrt(Math.max(0, ll / n - (l / n) ** 2)), unevenOnSlope: Math.sqrt(Math.max(0, ll / n - (l / n) ** 2 - slope)), unevenRed: Math.sqrt(Math.max(0, rr / n - (r / n) ** 2)),
  };
}

const onPhoto = ({ step, x, y }: LookPlace, at: Point): Point => ({ x: x + (at.x + 0.5) * step, y: y + (at.y + 0.5) * step });

/** Minimum blood-index jump over the surrounding ring for a red spot, excluding shiny pores and warm nose modeling. */
const SPOT_BLOOD_JUMP = 0.34, CLEAR_BLOOD_JUMP = 0.45, CLEAR_DARKER = 0.04;

/** Blood-index contrast between the pore-smoothed center at `(x, y)` and the clean skin ring around it, invariant to melanin and lighting. */
function bloodJumpOf(look: SkinLook, { x, y }: Point, radius: number): number {
  const { face, height, skin, tone, width } = look;
  const centerR = Math.max(1, Math.min(2, Math.round(face * FINE)));
  let cr = 0, cg = 0, cb = 0, cw = 0;
  for (let dy = -centerR; dy <= centerR; dy += 1) for (let dx = -centerR; dx <= centerR; dx += 1) {
    if (dx * dx + dy * dy > centerR * centerR + 0.5) continue;
    const u = x + dx, v = y + dy;
    if (u < 0 || v < 0 || u >= width || v >= height) continue;
    const i = v * width + u, w = skin[i]!;
    if (w < 0.5) continue;
    cr += tone[0][i]! * w; cg += tone[1][i]! * w; cb += tone[2][i]! * w; cw += w;
  }
  if (cw <= 0) return 0;
  const centerBlood = bloodIndex(cr / cw, cg / cw, cb / cw);
  const inner = Math.max(radius + 2, radius * 1.4), outer = Math.max(inner + 3, radius * 2.2), reach = Math.ceil(outer);
  let sum = 0, count = 0;
  for (let dy = -reach; dy <= reach; dy += 2) for (let dx = -reach; dx <= reach; dx += 2) {
    const far = dx * dx + dy * dy;
    if (far < inner * inner || far > outer * outer) continue;
    const u = x + dx, v = y + dy;
    if (u < 0 || v < 0 || u >= width || v >= height) continue;
    const i = v * width + u;
    if (skin[i]! < 0.65) continue;
    sum += bloodIndex(tone[0][i]!, tone[1][i]!, tone[2][i]!);
    count += 1;
  }
  return count >= 6 ? centerBlood - sum / count : 0;
}

/** The spots the app marks by itself, the plainest first. */
export function findSpots(marks: SkinMarks): Spot[] {
  const { light, look, red, redder } = marks, { face, height, skin, step, width } = look, apart = Math.max(4, Math.round(face * APART));
  const spots: (Spot & { readonly by: number })[] = [];
  let lightAll = 0, skinAll = 0;
  for (let i = 0; i < skin.length; i += 1) if (skin[i]! >= 0.72) { lightAll += light[i]!; skinAll += 1; }
  const least = IN_SHADOW * lightAll / Math.max(1, skinAll);
  for (let y = apart; y < height - apart; y += 1) for (let x = apart; x < width - apart; x += 1) {
    const i = y * width + x, own = redder[i]!;
    // Beside an eye, a lip or the hair everything differs from the skin round it.
    if (own < REDDER_PER_LIGHT / 2 || skin[i]! < 0.72) continue;
    let isMost = true;
    for (let v = -apart; v <= apart && isMost; v += 1) for (let u = -apart; u <= apart; u += 1) if (redder[i + v * width + u]! > own) { isMost = false; break; }
    const shape = isMost ? shapeOf(redder, look, { x, y }) : null;
    if (!shape || shape.length > LONGEST || shape.radius < face * SMALLEST * 0.7 || shape.radius > face * LARGEST) continue;
    const ring = ringRound(marks, { x, y }, shape.radius), scale = ring.light + DARKEST;
    const by = (red[i]! - ring.red) / scale, allSides = (red[i]! - ring.maxQuadRed) / scale;
    const darker = (ring.light - light[i]!) / scale;
    const isEven = ring.skin > 0.92 && ring.minQuadSkin >= 0.84 && ring.collarSkin >= 0.90 && ring.light > least && (by > PLAINLY_RED && darker > -0.02 ? ring.unevenOnSlope : ring.uneven) / scale < UNEVEN && darker < DARK;
    if (!isEven) continue;
    const isStandard = allSides > REDDER_PER_LIGHT * 0.4 && by > Math.max(REDDER_PER_LIGHT, (ring.unevenRed / scale) * TIMES_UNEVEN);
    const isClear = !isStandard && by > CLEAR_SPOT_REDDER && allSides > CLEAR_SPOT_REDDER * 0.78 && darker > CLEAR_DARKER
      && ring.unevenRed / scale < 0.004 && ring.unevenOnSlope / scale < 0.045;
    if (!isStandard && !isClear) continue;
    if (bloodJumpOf(look, { x, y }, shape.radius) <= (isClear ? CLEAR_BLOOD_JUMP : SPOT_BLOOD_JUMP)) continue;
    spots.push({ ...onPhoto(look, { x, y }), by, id: `${x}-${y}`, radius: Math.min(face * LARGEST * 1.50, Math.max(face * SMALLEST, shape.radius) * 1.45) * step });
  }
  const chosen: Spot[] = [];
  for (const { by: _, ...spot } of spots.sort((a, b) => b.by - a.by)) {
    if (chosen.length < MOST_SPOTS && chosen.every((one) => Math.hypot(one.x - spot.x, one.y - spot.y) > (one.radius + spot.radius) * 1.35)) chosen.push(spot);
  }
  return chosen;
}

/** The spot a person points at: what stands out most close by, or a usual one right there. */
export function spotAt({ darker, look, redder }: SpotMarks, point: Point): Spot {
  const { face, height, step, width } = look, reach = Math.max(3, Math.round(face * USUAL)), id = crypto.randomUUID();
  const x = Math.round((point.x - look.x) / step - 0.5), y = Math.round((point.y - look.y) / step - 0.5);
  let most = 0.06, at: Point | null = null;
  for (let v = Math.max(0, y - reach); v <= Math.min(height - 1, y + reach); v += 1) for (let u = Math.max(0, x - reach); u <= Math.min(width - 1, x + reach); u += 1) {
    const i = v * width + u, own = Math.max(redder[i]! * 8.5, darker[i]! * 2.2) * (1 - Math.hypot(u - x, v - y) / reach / 2);
    if (own > most) { most = own; at = { x: u, y: v }; }
  }
  const i = at ? at.y * width + at.x : 0, shape = at && shapeOf(redder[i]! * 8.5 > darker[i]! * 2.2 ? redder : darker, look, at);
  if (!at || !shape) return { id, radius: Math.max(3, face * USUAL * step), x: point.x, y: point.y };
  return { ...onPhoto(look, at), id, radius: Math.max(face * SMALLEST, Math.min(face * LARGEST, shape.radius)) * 1.25 * step };
}

/** The round piece of the photo that is put in place of a spot. */
export function maskOfSpot({ radius, x, y }: Spot, width: number, height: number): SpeckMask {
  const left = Math.max(0, Math.floor(x - radius)), top = Math.max(0, Math.floor(y - radius));
  const right = Math.min(width, Math.ceil(x + radius)), bottom = Math.min(height, Math.ceil(y + radius));
  const mask = new Uint8Array((right - left) * (bottom - top));
  for (let v = top, i = 0; v < bottom; v += 1) for (let u = left; u < right; u += 1, i += 1) mask[i] = Math.hypot(u + 0.5 - x, v + 0.5 - y) <= radius ? 1 : 0;
  return { left, top, width: right - left, height: bottom - top, mask };
}
