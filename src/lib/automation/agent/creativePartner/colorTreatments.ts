import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { COLOR_RANGES, type ColorRange } from './colorRanges';
import { repairAskSpellingV1 } from './spellingRepair';

const COMP: Readonly<Record<string, ColorRange>> = { bluer: 'blues', greener: 'greens', lusher: 'greens', redder: 'reds' };
const TARGETS: Readonly<Record<string, ColorRange>> = {
  ...Object.fromEntries(COLOR_RANGES.flatMap(r => [[r, r], [r.slice(0, -1), r]])) as Record<string, ColorRange>,
  orange: 'yellows', oranges: 'yellows', sky: 'blues', water: 'blues',
  grass: 'greens', leaves: 'greens', tree: 'greens', trees: 'greens', foliage: 'greens', plants: 'greens',
};

const KEPT: Readonly<Record<string, ColorRange>> = {
  red: 'reds', orange: 'yellows', yellow: 'yellows', gold: 'yellows', green: 'greens', cyan: 'cyans', teal: 'cyans', turquoise: 'cyans', blue: 'blues', purple: 'magentas', violet: 'magentas', pink: 'magentas', magenta: 'magentas',
};
const COLORLESS = '(?:black (?:and|&|n) white|b ?[&/]? ?w|gr[ae]y ?scale|monochrome|colorless|without colou?r)(?: (?:photo|picture|image))?';
const KEPT_COLOR = `(?:the |its |all the |everything )?(?:colou?r )?(${Object.keys(KEPT).join('|')})s?(?: (?!and\\b|but\\b|then\\b|with\\b)\\p{L}+)?(?: (?:in colou?r|colou?red|as (?:it|they) (?:is|are)|stay(?:s)?(?: red)?))?`;
const KEEPS_A_COLOR = `(?:(?:make|turn|convert|have) )?(?:(?:it|this|everything|all|the (?:photo|picture|image)) )?(?:(?:in|into|to) )?(?:a )?${COLORLESS},? (?:(?:but|and|while|except(?: for)?|apart from|with)(?: (?:only|just))? ?)(?:(?:keep(?:ing)?|leave|leaving|let|not)(?: (?:only|just))? )?${KEPT_COLOR}`;
const ONLY_A_COLOR = `(?:(?:keep|leave|show) (?:only|just)|only (?:keep|leave|show)) ${KEPT_COLOR}`;
/** "Black and white but keep the red", wherever it stands in a sentence: one wish, though it holds "and" and "but". */
export const KEEPS_A_COLOR_RE = new RegExp(`\\b(?:${KEEPS_A_COLOR}|${ONLY_A_COLOR})(?=\\s*(?:$|[.,!?;]|and\\b|then\\b))`, 'giu');
const KEPT_COLOR_FULL_RE = new RegExp(`^(?:${KEEPS_A_COLOR}|${ONLY_A_COLOR})$`, 'iu');

/** The one color that stays while every other one goes, or null. A thing of that color ("the red dress") is kept by its color. */
export function readKeptColorV1(text: string): ColorRange | null {
  const words = stripConversationalEdgesV1(repairAskSpellingV1(text).text), found = KEPT_COLOR_FULL_RE.exec(words);
  return found ? KEPT[(found[1] ?? found[2])!.toLowerCase()] ?? null : null;
}
/** The range left alone while the draft takes the color out of the others. */
export const keptColorOfV1 = (values: Readonly<Record<string, unknown>>): ColorRange | null => {
  const left = COLOR_RANGES.filter(range => Number(values[`${range}SaturationPermille`] ?? 0) > -1000);
  return left.length === 1 ? left[0]! : null;
};

/** Whole phrases map colours, never object boundaries or a selection. */
export function readColorTreatment(text: string): Readonly<{ kind: 'color-range' | 'split-tone'; deltas: Readonly<Record<string, number>> }> | null {
  let words = stripConversationalEdgesV1(repairAskSpellingV1(text).text);
  const kept = readKeptColorV1(text);
  if (kept) return { kind: 'color-range', deltas: Object.fromEntries(COLOR_RANGES.filter(range => range !== kept).map(range => [`${range}SaturationPermille`, -2000])) };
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

/** "Brighter", "a bit more contrast", "less noise": a step said as its result, so the reply can say it again. */
const STEP_AS_RESULT = /^(?:(?:a (?:bit|little|touch)|slightly|much) )?(?:(?:more|less) \p{L}+|\p{L}+er)$/u;
type ReadWish<Property> = Readonly<{ text: string; properties: ReadonlyMap<Property, unknown>; looks: ReadonlyMap<string, unknown>; unknown: boolean; film: boolean; conflict: boolean; decrease: boolean; down: boolean; complaint: boolean }>;

/**
 * "Brighter, black and white" is drafted whole, so it is not named by its look alone: that would hide the other step.
 * Null unless every wish is understood to its last word, because the draft leaves out what is not.
 */
export function nameLookWithSteps<Property>(wishes: readonly string[], read: (wish: string) => ReadWish<Property> | 'less noise', lookName: (property: Property) => string | null | undefined): string | null {
  if (wishes.length < 2) return null;
  const looks: string[] = [], steps: string[] = [];
  for (const wish of wishes) {
    const said = read(wish);
    if (said === 'less noise') { steps.push(said); continue; }
    const [property] = [...said.properties.keys()], result = said.text.replace(/^make (?:it|this) /u, '');
    if (property === undefined || said.properties.size > 1 || said.looks.size > 0 || said.unknown || said.film || said.conflict) return null;
    const look = lookName(property);
    if (look && !said.decrease && !said.down && !said.complaint) looks.push(looks.length === 0 ? look : look.charAt(0).toLowerCase() + look.slice(1));
    else if (!look && STEP_AS_RESULT.test(result)) steps.push(result);
    else return null;
  }
  if (looks.length === 0 || steps.length === 0) return null;
  const all = [...looks, ...steps];
  return `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`;
}

const COLORLESS_WISH = new RegExp(`^(?:(?:make|turn|convert) (?:it|this|that|the (?:photo|picture|image)) )?(?:in(?:to)? )?${COLORLESS}$`, 'iu');
const TONE_WISH = /\b(?:warm|cool)(?:er|th)?\b/iu;
/** "Warmer, black and white" is a warm gray photo. Drafted in the order said, taking the color out would take the warmth out too. */
export function toneAfterColorless(wishes: readonly string[]): readonly string[] {
  const colorless = wishes.findIndex(wish => COLORLESS_WISH.test(stripConversationalEdgesV1(wish)));
  if (!wishes.slice(0, Math.max(0, colorless)).some(wish => TONE_WISH.test(wish))) return wishes;
  return [wishes[colorless]!, ...wishes.filter((_, at) => at !== colorless)];
}
