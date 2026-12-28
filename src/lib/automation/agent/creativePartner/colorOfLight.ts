import type { PhotoStatistics } from './photoStatistics';

/** Logarithms of red and blue against green, as encoded: a neutral light is 0, 0. */
type Light = readonly [red: number, blue: number];
export type LightCast = 'yellow' | 'blue' | 'green';

interface Witnesses { readonly lightest: readonly [number | null, number | null]; readonly bright: Light; readonly edges: Light }
function witnessesOf({ lightColor, brightColor, lightestColor: lightest }: PhotoStatistics): Witnesses | null {
  if (!lightColor || !brightColor || !lightest) return null;
  const log = (value: number | null) => value === null ? null : Math.log(value), bright = brightColor.map(Math.log) as unknown as Light;
  // `lightColor` is the mean of the edges and the brightest things.
  return { lightest: [log(lightest[0]), log(lightest[1])], bright, edges: [2 * Math.log(lightColor[0]) - bright[0], 2 * Math.log(lightColor[1]) - bright[1]] };
}

/** No lamp takes more than this from the blue of a white thing; a yellower one is painted, or skin. */
const YELLOWEST_LAMP = 0.4;
/** Lamps, shade and tubes each change red and blue in a fixed proportion. What a photo tells beside it comes from its things, not from its light. */
const LINE: Readonly<Record<LightCast, Light>> = { yellow: [0.36, -1], blue: [-0.95, 1], green: [-0.75, -1] };
/** Most things are warm and hide a part of the shade they stand in, so who sees blue sees at least this much of it. */
const LEAST_BLUE = 0.06;
/** How much more than the things the haze is heard; and about how light is encoded. */
const HAZE_HEARD = 0.9, GAMMA = 2.3;
/** The lightest things say what color the light has, for they are seldom painted; the edges are heard where those may be. */
const LIGHTEST_HEARD = 0.75, LIGHTEST_HEARD_GREEN = 0.9;

/** The color of the light that made a photo look yellow, blue or green; 1 is neutral. Null for a part of a photo. */
export function colorOfLight(stats: PhotoStatistics, cast: LightCast): readonly [red: number, blue: number] | null {
  const read = lightOfThings(stats, cast), veil = stats.coloredVeil;
  if (!read) return null;
  if (!veil) return withCutOffWhite(read, cast, stats.faultEvidence?.paperShare ?? 0);
  // The haze hangs in the same light, and nothing in it is painted.
  const [r, b] = LINE[cast], length = r * r + b * b, things = (Math.log(read[0]) * r + Math.log(read[1]) * b) / length;
  const haze = Math.max(0, (odds(veil[0]) - odds(veil[1])) * r + (odds(veil[2]) - odds(veil[1])) * b) / length / GAMMA, much = things * (1 - HAZE_HEARD) + haze * HAZE_HEARD;
  return [Math.exp(r * much), Math.exp(b * much)];
}
/**
 * White paper in blue light has its blue cut off: it is less blue than the light, and all of the correction would turn it yellow.
 * The more of a photo is such paper, the less of that channel goes, down to half. In a lamp's light the same is true of red.
 */
function withCutOffWhite([red, blue]: Light, cast: LightCast, paper: number): Light {
  const part = 1 - 0.5 * Math.min(1, paper / 0.3);
  return cast === 'blue' ? [red, blue ** part] : cast === 'yellow' ? [red ** part, blue] : [red, blue];
}
/** Each channel is stretched once its own veil is off, the more the more it loses. */
const odds = (veil: number) => Math.log(veil / (1 - veil));
function lightOfThings(stats: PhotoStatistics, cast: LightCast): readonly [red: number, blue: number] | null {
  const seen = witnessesOf(stats);
  if (!seen) return null;
  let [red, blue] = seen.lightest;
  if (cast === 'yellow') {
    const yellow = 0.926 * Math.min(YELLOWEST_LAMP, Math.max(0, -Math.max(seen.bright[1], blue ?? seen.bright[1])));
    return [Math.exp(LINE.yellow[0] * yellow), Math.exp(-yellow)];
  }
  if (cast === 'blue') {
    // Shade and an overcast sky take from the red about what they add to the blue, so either tells of the other.
    if (red === null && blue === null) [red, blue] = seen.bright;
    const half = ((blue ?? -red!) - (red ?? -blue!)) / 2;
    [red, blue] = [-half, half];
  } else { red ??= seen.bright[0]; blue ??= seen.bright[1]; }
  const heard = cast === 'green' ? LIGHTEST_HEARD_GREEN : LIGHTEST_HEARD, mean = (lightest: number, edges: number) => lightest * heard + edges * (1 - heard);
  const [r, b] = LINE[cast], along = (mean(red, seen.edges[0]) * r + mean(blue, seen.edges[1]) * b) / (r * r + b * b), much = cast === 'blue' ? Math.max(LEAST_BLUE, along) : along;
  return [Math.exp(r * much), Math.exp(b * much)];
}

/** More gray than this between the darks and the lights, and the light cannot have a color. In shade warm things turn gray; under green tubes nothing does, but beside a green wall some white is left. */
const GRAY_LEFT = 0.0672, GRAY_IN_SHADE = 0.1, GRAY_UNDER_TUBES = 0.005, GRAY_UNDER_LAMP = 0.012;
/** A lamp leaves at least this share of the yellow of the lightest things on the edges; with less, a jar of honey is yellow and not the light. */
const LAMP_ON_EDGES = 1 / 3;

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
  // A lamp takes blue from the edges too, plainly so where something gray is left. Otherwise only the brightest things are yellow: a hand, wood, paper.
  if (seen.edges[1] < Math.min(stats.faultEvidence.grayShare < GRAY_UNDER_LAMP ? 0 : -0.06, blue * LAMP_ON_EDGES) && colder < -0.12 && (both < -0.248 && redder < 0.53 || both < -0.9)) return 'yellow';
  if (stats.faultEvidence.grayShare < GRAY_UNDER_TUBES && lessGreen < -0.125 && edgesLessGreen < -0.07 && both < 0.4) return 'green';
  return blueish && both > 0.25 ? 'blue' : null;
}

/** True where the light leans to a color, but too little to be sure: then a cut-off place may be the lamp's doing and not too much light. */
export function leansToAColor(stats: PhotoStatistics): boolean {
  const seen = witnessesOf(stats);
  return !!seen && !!stats.faultEvidence && stats.faultEvidence.grayShare < GRAY_LEFT
    && Math.abs(seen.bright[1] - seen.bright[0] + seen.edges[1] - seen.edges[0] + 0.03) >= 0.377;
}
/** True where only the brightest things are strongly colored: nothing white tells how much light is missing. */
export function brightestIsPainted(stats: PhotoStatistics): boolean {
  const seen = witnessesOf(stats);
  return !!seen && Math.max(Math.abs(seen.bright[0] - seen.edges[0]), Math.abs(seen.bright[1] - seen.edges[1])) > 0.3 && Math.hypot(...seen.edges) < 0.1;
}
