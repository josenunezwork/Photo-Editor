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

/** Whole phrases map colours, never object boundaries or a selection. */
export function readColorTreatment(text: string): Readonly<{ kind: 'color-range' | 'split-tone'; deltas: Readonly<Record<string, number>> }> | null {
  let words = text.toLowerCase().replace(/[.!?]+$/u, '').trim().replace(/\s+/gu, ' ');
  words = words.replace(/^(?:(?:please|can you|could you|just) )+/u, '').replace(/ please$/u, '');
  const small = /\b(?:slightly|a little|a bit)\b/u.test(words);
  words = words.replace(/\b(?:slightly|a little|a bit) /gu, '').replace(/ (?:slightly|a little|a bit)$/u, '');
  const amount = small ? 80 : 250;
  if (/^(?:teal (?:and|&) orange|orange (?:and|&) teal|warm highlights and cool shadows)$/u.test(words)) return { kind: 'split-tone', deltas: { splitTonePermille: small ? 120 : 400 } };
  if (/^cool highlights (?:and )?warm shadows$/u.test(words)) return { kind: 'split-tone', deltas: { splitTonePermille: small ? -120 : -400 } };
  if (/^(?:turn|make) (?:the )?blues teal$/u.test(words)) return { kind: 'color-range', deltas: { bluesHuePermille: -170 } };
  if (/^(?:make (?:the )?sky (?:more )?dramatic|(?:more )?dramatic (?:sky|blues))$/u.test(words)) {
    return { kind: 'color-range', deltas: { bluesSaturationPermille: small ? 95 : 280, bluesLightnessPermille: small ? -45 : -140 } };
  }
  if (/^(?:make (?:the )?sky (deeper|richer|darker)|(deeper|richer|darker) sky)$/u.test(words)) {
    const skyAdj = /^(?:make (?:the )?sky (deeper|richer|darker)|(deeper|richer|darker) sky)$/u.exec(words)!;
    const kind = skyAdj[1] ?? skyAdj[2]!;
    return {
      kind: 'color-range',
      deltas: kind === 'darker'
        ? { bluesLightnessPermille: -amount }
        : kind === 'deeper'
          ? { bluesSaturationPermille: amount, bluesLightnessPermille: small ? -30 : -80 }
          : { bluesSaturationPermille: amount },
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
