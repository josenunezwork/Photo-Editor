import { defaultCurveMap, EVEN_GRAIN_PARAM } from '@/engine/ops/registry';
import type { OpPresetNode } from '@/engine/ops/presets';
import { clamp01, clampNumber } from '@/lib/mathUtils';
import type {
  BuiltLookFromSamples,
  LookSampleProfile,
  MeasuredLookSample,
  SampleWeightReport,
} from './lookSampleTypes';

/**
 * What ordinary, ungraded photos show in each measure and how far they differ among themselves
 * (36 film photos: people, rooms, streets, goods on white). Only what the samples show beyond that
 * is their look. The rest is what happened to be in the pictures. `looks` is how far looks go.
 */
const ORDINARY = {
  warm: { zones: [0.026, 0.028, 0.016], spread: 0.03, splitSpread: 0.02, looks: 0.04 },
  green: { zones: [0.001, 0.003, 0.002], spread: 0.009, splitSpread: 0.006, looks: 0.012 },
  warmth: 0.042,
  contrast: { value: Math.log(0.165), spread: 0.33 },
  middle: { value: 0.6, spread: 0.18 },
  color: { value: Math.log(21), spread: 0.42 },
  /** The darkest and the lightest point among `n` photos: the more there are, the closer they come to black and white. */
  blackOf: (n: number) => ({ value: 0.2 / n ** 0.85, spread: 0.11 / n ** 0.86 }),
  whiteOf: (n: number) => ({ value: 0.98 - 0.08 / n, spread: 0.05 / n ** 0.7 }),
} as const;

/** The furthest a zone may be tinted. One picture may say half of it, five may say all. */
const FURTHEST_TINT = { warm: 0.13, green: 0.035 } as const;

/** `colorBalanceFragmentShader` applies this share of a parameter. */
const COLOR_BALANCE_SHARE = 0.7;

/** Median `ln(5 + strongColor)` of ordinary film photos, used only for positive lifts so muted sets stay untouched. */
const POSITIVE_COLOR_ORDINARY = Math.log(24);

/** `vibranceFragmentShader` lifts ordinary photos' mean Lab chroma by about 0.82 times `vibrance`. */
const VIBRANCE_CHROMA_GAIN = 0.82;

/** A perceptual tone curve of slope `s > 1` lifts ordinary photos' mean Lab chroma by about 0.42 times `s - 1`. */
const CURVE_CHROMA_GAIN = 0.42;

/** Maximum mean Lab chroma growth from Vibrance; one sample may say a third, three two thirds, five all. */
const FURTHEST_CHROMA_GROWTH = 0.45;

/** Below 10 % beyond ordinary, no color-strength adjustment is added. */
const MIN_COLOR_CHANGE = 0.1;

const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const round4 = (v: number): number => Math.round(v * 10000) / 10000;
const sumOf = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0);
const meanOf = (values: readonly number[]): number => sumOf(values) / values.length;

function medianOf(values: readonly number[]): number {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A sample with how much it counts: 1, or less when it is out of line with the others. */
interface WeighedSample {
  readonly profile: LookSampleProfile;
  readonly weight: number;
}

interface Say {
  readonly value: number;
  readonly vote: number;
}

interface Agreement {
  readonly value: number;
  readonly votes: number;
  /** How far the samples differ among themselves. */
  readonly spread: number;
}

/** What the samples say together. One that is far from the middle one counts less. */
function agree(says: readonly Say[], ordinarySpread: number): Agreement {
  const heard = says.filter((say) => say.vote > 0);
  if (heard.length === 0) return { value: 0, votes: 0, spread: 0 };
  const middle = medianOf(heard.map((say) => say.value));
  const weights = heard.map((say) => say.vote / (1 + ((say.value - middle) / (1.6 * ordinarySpread)) ** 2));
  const votes = sumOf(weights);
  const value = sumOf(heard.map((say, i) => say.value * weights[i]!)) / votes;
  return { value, votes, spread: Math.sqrt(sumOf(heard.map((say, i) => (say.value - value) ** 2 * weights[i]!)) / votes) };
}

/** Takes off what chance alone makes: small differences vanish, large ones stay almost whole. */
function beyond(difference: number, chance: number): number {
  return Math.abs(difference) > chance ? difference * (1 - (chance / difference) ** 2) : 0;
}

/** How far this many ordinary photos stray from ordinary by chance; samples that disagree stray further. */
function chanceOf({ votes, spread }: Agreement, ordinarySpread: number, share = 0.8): number {
  return votes > 0 ? share * Math.max(ordinarySpread / Math.sqrt(Math.min(votes, 6)), spread / Math.sqrt(votes)) : Infinity;
}

/** Black and white, or one tint on everything as in sepia. A white thing on white could be either, so it is null. */
function isPrint({ strongColor, stray, middle, casts }: LookSampleProfile): boolean | null {
  if (strongColor < 0.5) return true;
  const isTinted = casts.some((cast) => Math.abs(cast.warm) >= 0.02 || Math.abs(cast.green) >= 0.02);
  if (stray >= 1.9 || (strongColor >= 2 && !isTinted)) return false;
  return middle > 0.86 ? null : true;
}

/** A bright scene, such as goods on white, says little about blacks and contrast. */
const toneVote = (p: LookSampleProfile): number => clamp01((0.86 - p.middle) / 0.16);
/** A white scene without colored things says nothing about how strong colors are. A darker one without them does. */
const colorVote = (p: LookSampleProfile): number => Math.max(clamp01((p.someColor - 1) / 3), clamp01((0.74 - p.middle) / 0.1));

/**
 * How far the tint of a picture is from ordinary, read from the gray in its shadows and lights: the middle holds most
 * of the things. People see sand, wood and evening sky as warmth too, so the whole picture has a small say in it,
 * and a larger one where a sunset drenches everything and no gray is left to read.
 */
function castFar(p: LookSampleProfile, channel: 'warm' | 'green'): Say {
  const votes = [p.casts[0].vote, 0.4 * p.casts[1].vote, p.casts[2].vote];
  const sum = sumOf(votes);
  const gray = sum > 0 ? sumOf(votes.map((vote, zone) => vote * (p.casts[zone]![channel] - ORDINARY[channel].zones[zone]!))) / sum : 0;
  const read = Math.min(1, sum);
  if (channel === 'green') return { value: gray, vote: read };
  const whole = clampNumber(p.warmth - ORDINARY.warmth, -0.06, 0.06);
  return { value: read * (0.85 * gray + 0.25 * whole) + (1 - read) * 0.5 * whole, vote: Math.max(0.5, read) };
}

type Zones = readonly [shadows: number, middle: number, lights: number];

function lookTint(samples: readonly WeighedSample[], channel: 'warm' | 'green'): Zones {
  const { zones, spread, splitSpread, looks } = ORDINARY[channel];
  const whole = agree(samples.map(({ profile, weight }) => {
    const { value, vote } = castFar(profile, channel);
    return { value, vote: vote * weight };
  }), spread);
  const apart = agree(samples.map(({ profile: { casts }, weight }) => ({
    value: (casts[2][channel] - zones[2] - (casts[0][channel] - zones[0])) / 2,
    vote: Math.min(casts[0].vote, casts[2].vote) * weight,
  })), splitSpread);
  const tint = whole.votes > 0 ? (1.1 * whole.value) / (1 + (chanceOf(whole, spread) / looks) ** 2) : 0;
  // A zone's pixels wear only part of its own tint and part of the next one's, so a split is wider than it measures.
  const split = 1.4 * beyond(apart.value, chanceOf(apart, splitSpread, 1));
  const furthest = FURTHEST_TINT[channel] * (0.45 + 0.55 * clamp01((whole.votes - 1) / 4));
  const limited = (v: number): number => clampNumber(v, -furthest, furthest);
  // The color of light fades in the dark, where an equal step would paint blacks, and paper stays nearly white.
  return [limited(0.65 * tint - split), limited(tint), limited(0.85 * tint + split)];
}

/** The tint of a toned print is all the color it has, so it is taken over as it is. */
function printTint(samples: readonly WeighedSample[], channel: 'warm' | 'green'): Zones {
  const seen = ([0, 1, 2] as const).map((zone) => (
    samples.map(({ profile }) => profile.casts[zone]).filter((cast) => cast.vote > 0 || cast.warm !== 0 || cast.green !== 0).map((cast) => cast[channel])
  ));
  const anywhere = seen.flat();
  const tint = (zone: 0 | 1 | 2): number => {
    const read = seen[zone]!.length > 0 ? seen[zone]! : anywhere;
    return read.length > 0 ? medianOf(read) : 0;
  };
  return [tint(0), tint(1), tint(2)];
}

function colorBalanceNode(warm: Zones, green: Zones): OpPresetNode | null {
  if (Math.max(...warm.map(Math.abs), ...green.map(Math.abs)) < 0.004) return null;
  const slider = (value: (zone: 0 | 1 | 2) => number): [number, number, number] => (
    [round3(value(0) / COLOR_BALANCE_SHARE), round3(value(1) / COLOR_BALANCE_SHARE), round3(value(2) / COLOR_BALANCE_SHARE)]
  );
  return {
    type: 'color-balance',
    params: {
      cyanRed: slider((zone) => warm[zone] - green[zone] / 2),
      magentaGreen: slider((zone) => green[zone]),
      yellowBlue: slider((zone) => -warm[zone] - green[zone] / 2),
      preserveLuminosity: true,
    },
  };
}

/**
 * One strength for all colors. Hue/Saturation changes strength at a hard border between color families,
 * so a look that treats reds and yellows apart leaves patches in skin, wood and evening skies.
 */
function hueSaturationNode(strength: number): OpPresetNode | null {
  if (Math.abs(strength) < 0.03) return null;
  return {
    type: 'hue-saturation',
    params: {
      hue: [0, 0, 0, 0, 0, 0, 0],
      saturation: [round3(strength), 0, 0, 0, 0, 0, 0],
      lightness: [0, 0, 0, 0, 0, 0, 0],
      overlap: 0.35,
    },
  };
}

/** Stronger colors use Vibrance (lifts pale colors more than strong ones); weaker colors keep Hue/Saturation. */
function colorStrengthNode(samples: readonly WeighedSample[], warm: Zones, curveSlope: number): OpPresetNode | null {
  const { value, spread } = ORDINARY.color;
  const colors = agree(samples.map(({ profile, weight }) => ({ value: Math.log(5 + profile.strongColor) - value, vote: colorVote(profile) * weight })), spread);
  const chance = chanceOf(colors, spread);
  // Warm light alone makes wood, skin and sand stronger, and the tint brings that along.
  const raw = colors.value - 4 * warm[1];
  if (raw > 0) {
    const positiveFar = beyond(Math.max(0, raw - (POSITIVE_COLOR_ORDINARY - value)), chance);
    if (positiveFar <= 0) return null;
    // Steep tone curves already lift chroma (capped at half of positiveFar so a steep single vivid sample keeps Vibrance);
    // flat curves lower chroma, so low-contrast vivid sets get their share back.
    const logSlope = Math.log(Math.max(0.2, curveSlope));
    const curveChroma = logSlope > 0 ? Math.min(logSlope, 0.5 * positiveFar) : logSlope;
    const growth = Math.exp(positiveFar - curveChroma) - 1;
    if (growth < MIN_COLOR_CHANGE) return null;
    const strongest = (FURTHEST_CHROMA_GROWTH * (1 + 2 * clamp01((colors.votes - 1) / 4))) / 3;
    const effectiveGain = VIBRANCE_CHROMA_GAIN * (1 + CURVE_CHROMA_GAIN * Math.max(0, curveSlope - 1));
    const vibrance = round3(clampNumber(Math.min(growth - MIN_COLOR_CHANGE, strongest) / effectiveGain, 0, 1));
    return vibrance >= 0.01 ? { type: 'vibrance', params: { vibrance, saturation: 0 } } : null;
  }
  const growth = Math.exp(beyond(raw, chance)) - 1;
  if (Math.abs(growth) < MIN_COLOR_CHANGE) return null;
  const weakest = -0.18 - 0.52 * clamp01((colors.votes - 0.5) / 3);
  return hueSaturationNode(clampNumber(growth, weakest, 0));
}

/** Matte blacks and whites, contrast, and how bright the middle is. */
function curvesNode(samples: readonly WeighedSample[], isPrintLook: boolean): { readonly node: OpPresetNode | null; readonly slope: number } {
  const darkest = Math.min(...samples.map(({ profile }) => profile.black));
  const lightest = Math.max(...samples.map(({ profile }) => profile.white));
  const tone = meanOf(samples.map(({ profile }) => toneVote(profile)));
  const black = ORDINARY.blackOf(samples.length);
  const white = ORDINARY.whiteOf(samples.length);
  // A darkest point above 0.3 is a scene without black, a lightest one below 0.75 a scene without white.
  const lift = clampNumber(tone * clamp01((0.32 - darkest) / 0.12) * beyond(Math.max(0, darkest - black.value), black.spread), 0, 0.12);
  const cap = clampNumber(0.9 * clamp01((lightest - 0.74) / 0.08) * beyond(Math.min(0, lightest - white.value), white.spread), -0.1, 0);

  const contrasts = agree(samples.map(({ profile, weight }) => ({ value: Math.log(Math.max(0.01, profile.spread)) - ORDINARY.contrast.value, vote: toneVote(profile) * weight })), ORDINARY.contrast.spread);
  const middles = agree(samples.map(({ profile, weight }) => ({ value: profile.middle - ORDINARY.middle.value, vote: weight })), ORDINARY.middle.spread);
  const contrastShare = isPrintLook ? 0.7 : 0.95;
  const contrast = clampNumber(contrastShare * beyond(contrasts.value, chanceOf(contrasts, ORDINARY.contrast.spread, 0.9)) - 0.35 * Math.log(1 + cap - lift), -0.15, 0.35);
  const brighter = clampNumber(0.35 * beyond(middles.value, chanceOf(middles, ORDINARY.middle.spread)), -0.05, 0.05);

  const top = 1 + cap;
  const half = clampNumber(0.5 + brighter + lift * 0.4 + cap * 0.5, 0.38, 0.62);
  const quarter = 0.25 * (1 + contrast) * (top - lift);
  const ys = [
    lift,
    clampNumber(half - quarter, lift + 0.05, half - 0.08),
    half,
    clampNumber(half + quarter, half + 0.08, top - 0.04),
    top,
  ];
  if (ys.every((y, i) => Math.abs(y - i / 4) < 0.012)) return { node: null, slope: 1 };
  return {
    node: {
      type: 'curves',
      params: {
        space: 'perceptual',
        curves: { ...defaultCurveMap(), value: ys.map((y, i) => ({ id: `curve-${(i * 25).toString()}`, x: i / 4, y: round4(y) })) },
      },
    },
    slope: 2 * (ys[3]! - ys[1]!),
  };
}

/** What most samples have at least of something that a scene can feign too. */
function sharedByMost(samples: readonly WeighedSample[], amountOf: (profile: LookSampleProfile) => number): number {
  const most = 0.6 * sumOf(samples.map(({ weight }) => weight));
  let sum = 0;
  for (const s of samples.map(({ profile, weight }) => ({ amount: amountOf(profile), weight })).sort((a, b) => b.amount - a.amount)) {
    sum += s.weight;
    if (sum >= most) return s.amount;
  }
  return 0;
}

/** A lamp in the middle of a room darkens the corners as well, so few samples make only a faint vignette. */
function vignetteNode(samples: readonly WeighedSample[]): OpPresetNode | null {
  const amount = Math.min(0.85 * sharedByMost(samples, (p) => -p.vignetteAmount), 0.1 + 0.1 * samples.length, 0.5);
  if (amount < 0.1) return null;
  return {
    type: 'vignette',
    params: {
      amount: round3(-amount),
      midpoint: 0.52,
      roundness: 0.5,
      feather: 0.55,
      centerX: 0.5,
      centerY: 0.5,
      radiusX: 1,
      radiusY: 1,
    },
  };
}

function filmGrainNode(samples: readonly WeighedSample[]): OpPresetNode | null {
  const intensity = sharedByMost(samples, (p) => p.grainIntensity);
  if (intensity < 0.045) return null;
  const grainy = samples.filter(({ profile }) => profile.grainIntensity >= 0.04).map(({ profile }) => profile);
  return {
    type: 'film-grain',
    params: {
      intensity: round3(Math.min(0.45, intensity)),
      size: Math.round(clampNumber(meanOf(grainy.map((p) => p.grainSize)), 1, 2.4) * 10) / 10,
      monochrome: grainy.filter((p) => p.grainMonochrome).length * 2 >= grainy.length,
      [EVEN_GRAIN_PARAM]: 1,
    },
  };
}

interface LineVerdict {
  readonly weight: number;
  readonly reason: string;
}

const IN_LINE: LineVerdict = { weight: 1, reason: '' };

function countPrints(profiles: readonly LookSampleProfile[]): { prints: number; colored: number } {
  const kinds = profiles.map(isPrint);
  return { prints: kinds.filter((kind) => kind === true).length, colored: kinds.filter((kind) => kind === false).length };
}

/** Holds each sample against the middle one, in units of how far ordinary photos lie apart. */
function judgeLine(profiles: readonly LookSampleProfile[]): LineVerdict[] {
  if (profiles.length < 3) return profiles.map(() => IN_LINE);
  const { prints, colored } = countPrints(profiles);
  if (prints > 0 && colored > 0 && prints !== colored) {
    const arePrintsOdd = prints < colored;
    const reason = arePrintsOdd ? 'black and white while the others are in color' : 'in color while the others are black and white';
    return profiles.map((p) => (isPrint(p) === arePrintsOdd ? { weight: 0, reason } : IN_LINE));
  }

  const lineOf = (measure: (p: LookSampleProfile) => Say, spread: number, less: string, more: string) => {
    const heard = profiles.map(measure).filter((say) => say.vote >= 0.3);
    const middle = heard.length > 0 ? medianOf(heard.map((say) => say.value)) : 0;
    return (p: LookSampleProfile) => {
      const { value, vote } = measure(p);
      const steps = vote >= 0.3 ? (value - middle) / spread : 0;
      return { steps: Math.abs(steps), reason: steps < 0 ? less : more };
    };
  };
  const lines = [
    lineOf((p) => castFar(p, 'warm'), ORDINARY.warm.spread, 'much cooler than the rest', 'much warmer than the rest'),
    lineOf((p) => castFar(p, 'green'), ORDINARY.green.spread, 'more magenta than the rest', 'more green than the rest'),
    lineOf((p) => ({ value: p.middle, vote: 1 }), ORDINARY.middle.spread, 'much darker than the rest', 'much brighter than the rest'),
  ];
  const verdicts = profiles.map((p): LineVerdict => {
    const { steps, reason } = lines.map((line) => line(p)).reduce((a, b) => (b.steps > a.steps ? b : a));
    if (steps > 3.4) return { weight: 0, reason };
    return steps > 2.6 ? { weight: 0.4, reason } : IN_LINE;
  });
  // Where half of them would be odd there is no line to be out of: the samples are simply mixed.
  const odd = verdicts.filter((verdict) => verdict !== IN_LINE).length;
  return odd * 2 < profiles.length ? verdicts : profiles.map(() => IN_LINE);
}

/** Samples in an order of their own, so the same pictures give the same Look to the byte however they were dropped. */
function inFixedOrder(samples: readonly MeasuredLookSample[]): MeasuredLookSample[] {
  return samples.slice().sort((a, b) => (
    a.profile.digest < b.profile.digest ? -1 : a.profile.digest > b.profile.digest ? 1 : a.profile.width - b.profile.width || a.profile.height - b.profile.height
  ));
}

/**
 * Builds an editable Look (at most five ordinary adjustments) from 1 to 10 measured samples. What the person took out has
 * no say, and what the person asked for counts in full, however far it lies from the others.
 */
export function buildLookFromSamples(
  samples: readonly MeasuredLookSample[],
  excludedIds: ReadonlySet<string> = new Set(),
  wantedIds: ReadonlySet<string> = new Set(),
): BuiltLookFromSamples {
  const verdicts = new Map<string, LineVerdict>();
  let kept = inFixedOrder(samples.filter((sample) => !excludedIds.has(sample.id)));

  // Judged again after each round without those left out: a sample left out has no say at all, as if the person had done it.
  for (let last = 0; kept.length !== last;) {
    last = kept.length;
    const round = judgeLine(kept.map((sample) => sample.profile));
    kept.forEach((sample, i) => verdicts.set(sample.id, wantedIds.has(sample.id) ? IN_LINE : round[i]!));
    kept = kept.filter((sample) => verdicts.get(sample.id)!.weight > 0);
  }

  const sampleReports = samples.map(({ id, name }): SampleWeightReport => {
    const verdict = verdicts.get(id);
    return verdict ? { id, name, ...verdict } : { id, name, weight: 0, reason: '' };
  });
  if (kept.length === 0) return { nodes: [], sampleReports, mixedSamples: false };

  const weighed = kept.map(({ id, profile }): WeighedSample => ({ profile, weight: verdicts.get(id)!.weight }));
  const { prints, colored } = countPrints(kept.map((sample) => sample.profile));
  const isPrintLook = prints > colored;
  const warmths = kept.map(({ profile }) => castFar(profile, 'warm').value);
  const warmthSpread = Math.sqrt(meanOf(warmths.map((v) => (v - meanOf(warmths)) ** 2)));
  const mixedSamples = (prints > 0 && colored > 0) || (!isPrintLook && warmthSpread > 1.5 * ORDINARY.warm.spread);

  const tintOf = isPrintLook ? printTint : lookTint;
  const warm = tintOf(weighed, 'warm');
  const curves = curvesNode(weighed, isPrintLook);
  const nodes = [
    curves.node,
    isPrintLook ? hueSaturationNode(-1) : colorStrengthNode(weighed, warm, curves.slope),
    colorBalanceNode(warm, tintOf(weighed, 'green')),
    vignetteNode(weighed),
    filmGrainNode(weighed),
  ].filter((node): node is OpPresetNode => node !== null);

  return { nodes, sampleReports, mixedSamples };
}
