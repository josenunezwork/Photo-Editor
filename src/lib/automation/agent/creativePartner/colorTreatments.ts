import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { repairAskSpellingV1 } from './spellingRepair';

export const COLOR_RANGES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'] as const;
export type ColorRange = typeof COLOR_RANGES[number];
export type ColorField = `${ColorRange}${'Hue' | 'Saturation' | 'Lightness'}Permille`;
export type ColorRangeValues = Readonly<Record<ColorField, number>>;
export const COLOR_FIELDS = COLOR_RANGES.flatMap(range => [`${range}HuePermille`, `${range}SaturationPermille`, `${range}LightnessPermille`] as const);
export const COLOR_NEUTRAL = Object.freeze(Object.fromEntries(COLOR_FIELDS.map(field => [field, 0]))) as ColorRangeValues;

const COMP: Readonly<Record<string, ColorRange>> = { bluer: 'blues', greener: 'greens', lusher: 'greens', redder: 'reds' };
const TARGETS: Readonly<Record<string, ColorRange>> = {
  ...Object.fromEntries(COLOR_RANGES.flatMap(r => [[r, r], [r.slice(0, -1), r]])) as Record<string, ColorRange>,
  orange: 'yellows', oranges: 'yellows', sky: 'blues', water: 'blues',
  grass: 'greens', leaves: 'greens', tree: 'greens', trees: 'greens', foliage: 'greens', plants: 'greens',
};

const SELECTIVE_COLOR_NAMES = '(reds?|oranges?|yellows?|greens?|cyans?|blues?|magentas?)';
/** Selective-color clause shape held intact by the submission splitter (including common typos like "blak"). */
export const SELECTIVE_COLOR_PHRASE_RE = new RegExp(
  `\\b(?:blac?k\\s*(?:and|&)\\s*whi?te|b\\s*&\\s*w|monochrome|gr[ae]yscale)(?:,?\\s+(?:but|and|while|except)\\s+|\\s+)(?:keep(?:ing)?|leave|leaving|preserve|preserving)?(?: only)?\\s+(?:the\\s+)?${SELECTIVE_COLOR_NAMES}(?:\\s+in\\s+colou?r)?\\b`,
  'giu',
);
const SELECTIVE_COLOR_RE = new RegExp(
  `^(?:(?:make|turn) (?:it |this |the photo )?)?(?:black (?:and|&) white|b ?& ?w|monochrome|gr[ae]yscale)(?:,?\\s+(?:but|and|while|except)\\s+|\\s+)(?:keep(?:ing)?|leave|leaving|preserve|preserving)?(?: only)? (?:the )?${SELECTIVE_COLOR_NAMES}(?: in colou?r)?$|^(?:only keep|keep only) (?:the )?${SELECTIVE_COLOR_NAMES}(?: in colou?r)?$|^selective colou?r ${SELECTIVE_COLOR_NAMES}$`,
  'u',
);

/** The single kept color range when every other range is desaturated to black and white, or null. */
export function selectiveColorKeptRange(values: Readonly<Record<string, unknown>>): ColorRange | null {
  const desat = COLOR_RANGES.filter(range => {
    const saturation = values[`${range}SaturationPermille`];
    return typeof saturation === 'number' && Number.isFinite(saturation) && saturation <= -900;
  });
  return desat.length === COLOR_RANGES.length - 1 ? COLOR_RANGES.find(range => !desat.includes(range)) ?? null : null;
}

/** Whole phrases map colours, never object boundaries or a selection. */
export function readColorTreatment(text: string): Readonly<{ kind: 'color-range' | 'split-tone'; deltas: Readonly<Record<string, number>>; keepRange?: ColorRange }> | null {
  let words = stripConversationalEdgesV1(repairAskSpellingV1(text).text);
  const selective = SELECTIVE_COLOR_RE.exec(words);
  if (selective) {
    const kept = TARGETS[(selective[1] ?? selective[2] ?? selective[3])!];
    if (kept) {
      const deltas: Record<string, number> = {};
      for (const range of COLOR_RANGES) {
        deltas[`${range}SaturationPermille`] = range === kept ? 0 : -1000;
      }
      return { kind: 'color-range', deltas, keepRange: kept };
    }
  }
  const small = /\b(?:slightly|a little|a bit)\b/u.test(words);
  words = words.replace(/\b(?:slightly|a little|a bit) /gu, '').replace(/ (?:slightly|a little|a bit)$/u, '');
  const amount = small ? 80 : 250;
  if (/^(?:teal (?:and|&) orange|orange (?:and|&) teal|warm highlights and cool shadows)$/u.test(words)) return { kind: 'split-tone', deltas: { splitTonePermille: small ? 120 : 400 } };
  if (/^cool highlights (?:and )?warm shadows$/u.test(words)) return { kind: 'split-tone', deltas: { splitTonePermille: small ? -120 : -400 } };
  if (/^(?:turn|make) (?:the )?blues teal$/u.test(words)) return { kind: 'color-range', deltas: { bluesHuePermille: -170 } };
  if (/^(?:make (?:the )?sky (?:more )?dramatic|(?:more )?dramatic (?:sky|blues))$/u.test(words)) {
    return { kind: 'color-range', deltas: { bluesSaturationPermille: small ? 110 : 320 } };
  }
  if (/^(?:make (?:the )?sky (deeper|richer|darker)|(deeper|richer|darker) sky)$/u.test(words)) {
    const skyAdj = /^(?:make (?:the )?sky (deeper|richer|darker)|(deeper|richer|darker) sky)$/u.exec(words)!;
    const kind = skyAdj[1] ?? skyAdj[2]!;
    return {
      kind: 'color-range',
      deltas: kind === 'darker'
        ? { bluesLightnessPermille: -amount }
        : { bluesSaturationPermille: kind === 'deeper' ? (small ? 100 : 300) : amount },
    };
  }
  const sceneTargets = 'sky|water|grass|leaves|trees|foliage|plants';
  const match = new RegExp(
    `^(?:make (?:the )?)?(bluer|greener|lusher|redder)(?: (${sceneTargets}))?$`
    + `|^(?:make (?:the )?)?(${sceneTargets}) (?:more )?(bluer|greener|lusher)$`
    + `|^(?:make (?:the )?)?(?:the )?(reds|oranges|yellows|greens|cyans|blues|magentas) pop$`
    + `|^(tone down) (?:the )?(reds?|oranges?|yellows?|greens?|cyans?|blues?|magentas?)$`
    + `|^(richer|lusher|deeper|brighter|darker|less|more) (?:the )?(reds|oranges|yellows|greens|cyans|blues|magentas|red)$`,
    'u',
  ).exec(words);
  if (!match) return null;
  const adjective = match[1] ?? match[4] ?? match[6] ?? match[8] ?? 'richer';
  const noun = match[2] ?? match[3] ?? match[5] ?? match[7] ?? match[9] ?? COMP[adjective];
  const range = TARGETS[noun!];
  if (!range || COMP[adjective] && range !== COMP[adjective]) return null;
  const deltas: Record<string, number> = {};
  if (adjective === 'brighter' || adjective === 'darker') deltas[`${range}LightnessPermille`] = adjective === 'brighter' ? amount : -amount;
  else {
    deltas[`${range}SaturationPermille`] = adjective === 'less' || adjective === 'tone down' ? -amount : amount;
    if (adjective === 'deeper') deltas[`${range}LightnessPermille`] = small ? -30 : -80;
  }
  return { kind: 'color-range', deltas };
}
