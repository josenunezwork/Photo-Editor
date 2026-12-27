import type { PhotoStatistics } from './photoStatistics';

/** Logarithms of red and blue against green, as encoded: a neutral light is 0, 0. */
type Light = readonly [red: number, blue: number];
export type LightCast = 'yellow' | 'blue' | 'green';

/** Above this a channel may be cut off, and its share of the light can no longer be read. */
const CUT_OFF = 252;
/** The lightest things of a photo, by their green, are this share of it. */
const LIGHTEST = 0.02;

/**
 * Red and blue against green in the lightest things. A channel that is cut off is left out of its own ratio only: a white wall
 * under a lamp has lost its red, but its blue still tells the lamp's color. Null for a channel cut off in most of them.
 */
export function lightestColor(rgba: ArrayLike<number>): readonly [red: number | null, blue: number | null] | null {
  const greens = new Uint32Array(256);
  let seen = 0;
  for (let at = 0; at < rgba.length; at += 4) if (rgba[at + 3] !== 0 && rgba[at + 1]! > 40 && rgba[at + 1]! <= CUT_OFF) { greens[rgba[at + 1]!]!++; seen++; }
  if (seen < 256) return null;
  let floor = CUT_OFF;
  for (let count = greens[floor]!; floor > 40 && count < seen * LIGHTEST; count += greens[floor]!) floor--;
  const own = [0, 0], green = [0, 0], open = [0, 0];
  let all = 0;
  for (let at = 0; at < rgba.length; at += 4) {
    const g = rgba[at + 1]!;
    if (rgba[at + 3] === 0 || g < floor || g > CUT_OFF) continue;
    all++;
    for (const side of [0, 1] as const) {
      const value = rgba[at + side * 2]!;
      if (value <= CUT_OFF) { own[side]! += value; green[side]! += g; open[side]!++; }
    }
  }
  const ratio = (side: 0 | 1) => open[side]! > all * 0.3 && own[side]! > 0 ? own[side]! / green[side]! : null;
  return Object.freeze([ratio(0), ratio(1)] as const);
}

interface Witnesses { readonly lightest: readonly [number | null, number | null]; readonly bright: Light; readonly edges: Light }
function witnessesOf({ lightColor, brightColor, lightestColor: lightest }: PhotoStatistics): Witnesses | null {
  if (!lightColor || !brightColor || !lightest) return null;
  const log = (value: number | null) => value === null ? null : Math.log(value), bright = brightColor.map(Math.log) as unknown as Light;
  // `lightColor` is the mean of the edges and the brightest things.
  return { lightest: [log(lightest[0]), log(lightest[1])], bright, edges: [2 * Math.log(lightColor[0]) - bright[0], 2 * Math.log(lightColor[1]) - bright[1]] };
}

/** No lamp takes more than this from the blue of a white thing; a yellower one is painted, or skin. How much of it a lamp adds to the red. */
const YELLOWEST_LAMP = 0.4, LAMP_RED = [0.3, 0.45] as const;
/** The lightest things say what color the light has, for they are seldom painted; the edges are heard where those may be. */
const LIGHTEST_HEARD = 0.75;

/** The color of the light that made a photo look yellow, blue or green; 1 is neutral. Null for a part of a photo. */
export function colorOfLight(stats: PhotoStatistics, cast: LightCast): readonly [red: number, blue: number] | null {
  const seen = witnessesOf(stats);
  if (!seen) return null;
  let [red, blue] = seen.lightest;
  if (cast === 'yellow') {
    const yellow = 0.97 * Math.min(YELLOWEST_LAMP, Math.max(0, -Math.max(seen.bright[1], blue ?? seen.bright[1])));
    return [Math.exp(Math.max(LAMP_RED[0] * yellow, Math.min(LAMP_RED[1] * yellow, seen.bright[0]))), Math.exp(-yellow)];
  }
  if (cast === 'blue') {
    // Shade and an overcast sky take from the red about what they add to the blue, so either tells of the other.
    if (red === null && blue === null) [red, blue] = seen.bright;
    const half = ((blue ?? -red!) - (red ?? -blue!)) / 2;
    [red, blue] = [-half, half];
  } else { red ??= seen.bright[0]; blue ??= seen.bright[1]; }
  const mean = (lightest: number, edges: number) => Math.exp(lightest * LIGHTEST_HEARD + edges * (1 - LIGHTEST_HEARD));
  return [mean(red, seen.edges[0]), mean(blue, seen.edges[1])];
}

/** More gray than this between the darks and the lights, and the light cannot have a color. In shade warm things turn gray; under green tubes nothing does, but beside a green wall some white is left. */
const GRAY_LEFT = 0.03, GRAY_IN_SHADE = 0.1, GRAY_UNDER_TUBES = 0.005;

/**
 * Whether the light itself has a color, though nobody said so. A colored wall, wood or a sunset leaves something gray, or
 * colors only the lightest things or only the edges; a lamp colors all of them alike.
 */
export function castNobodyNamed(stats: PhotoStatistics): LightCast | null {
  const seen = witnessesOf(stats);
  if (!seen || !stats.faultEvidence || stats.faultEvidence.grayShare >= GRAY_IN_SHADE) return null;
  const [r, b] = seen.lightest, red = r ?? (b === null ? seen.bright[0] : -0.4 * b), blue = b ?? (r === null ? seen.bright[1] : -red);
  const colder = blue - red, edgesColder = seen.edges[1] - seen.edges[0], both = colder + edgesColder;
  const lessGreen = (red + blue) / 2, edgesLessGreen = (seen.edges[0] + seen.edges[1]) / 2;
  const blueish = colder > 0.1 && edgesColder > 0.05 && edgesLessGreen > -0.13;
  if (stats.faultEvidence.grayShare >= GRAY_LEFT) return blueish && both > 0.4 ? 'blue' : null;
  // Skin, wood and an evening sky are redder for their yellow than any lamp, unless a lamp shines on them too.
  const redder = seen.bright[0] / Math.max(0.01, -seen.bright[1]);
  if (colder < -0.12 && (both < -0.38 && redder < 0.53 || both < -0.9)) return 'yellow';
  if (stats.faultEvidence.grayShare < GRAY_UNDER_TUBES && lessGreen < -0.125 && edgesLessGreen < -0.07 && both < 0.4) return 'green';
  return blueish && both > 0.25 ? 'blue' : null;
}

/** True where the light leans to a color, but too little to be sure: then a cut-off place may be the lamp's doing and not too much light. */
export function leansToAColor(stats: PhotoStatistics): boolean {
  const seen = witnessesOf(stats);
  return !!seen && !!stats.faultEvidence && stats.faultEvidence.grayShare < GRAY_LEFT
    && Math.abs(seen.bright[1] - seen.bright[0] + seen.edges[1] - seen.edges[0] + 0.03) >= 0.27;
}
/** True where only the brightest things are strongly colored: nothing white tells how much light is missing. */
export function brightestIsPainted(stats: PhotoStatistics): boolean {
  const seen = witnessesOf(stats);
  return !!seen && Math.max(Math.abs(seen.bright[0] - seen.edges[0]), Math.abs(seen.bright[1] - seen.edges[1])) > 0.3 && Math.hypot(...seen.edges) < 0.1;
}
