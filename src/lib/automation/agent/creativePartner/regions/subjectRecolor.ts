import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import { COLOR_NEUTRAL, COLOR_RANGES } from '@/lib/automation/agent/creativePartner/colorTreatments';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { dilate, labelComponents } from '@/lib/marketplace/morphology';
import { deltaE2000Srgb8, encodeLinear, linearLuma709, linearRgbToOklab, oklabToLinearRgb, SRGB8_TO_LINEAR, srgbLuma709 } from '@/lib/marketplace/color';
import { bracketDiamond } from '@/lib/automation/generalImage/perceptualBracket';
import { markedPaintCoverage } from './recolorCoverage';
import { isUndressingWish, parsePersonClothingRecolor, parsePersonHairWish, type PersonGarmentRegion } from './personRecolorWords';
import { SUBJECT_NOUN_RE, SUBJECT_POSITION_RE } from './subjectNouns';

type Hsl = readonly [hue: number, saturation: number, lightness: number];
type Rgb = readonly [red: number, green: number, blue: number];
export type SubjectRecolorOperation = Extract<CreativeAssignmentOperationValueV1, { kind: 'color-range' | 'recolor' }>;

export interface SubjectRecolorRequest {
  readonly source: Hsl | null;
  readonly destination: Hsl;
  readonly destinationRgb: Rgb;
  readonly destinationText: string;
  readonly treatment?: SubjectRecolorOperation['kind'];
  readonly preserve: Hsl | null;
  /** The words name one part of the product (its cap, lid, door, label…), which the whole-subject matte cannot isolate. */
  readonly namesPart: boolean;
  /** The words name what a person wears (“her dress”) or their hair; `whose` when they say it is a person's. */
  readonly person?: Readonly<{ wish: 'hair' | PersonGarmentRegion; whose: boolean }>;
}

function hueOf(r: number, g: number, b: number, max: number, chroma: number): number {
  if (chroma === 0) return 0;
  const sector = max === r ? (g - b) / chroma : max === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma;
  return (sector * 60 + 360) % 360;
}

function lightnessOf(max: number, min: number): number {
  return (max + min) / 510;
}

function saturationOf(max: number, min: number): number {
  return max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255));
}

/**
 * Names that ask for another colour on a thing than behind one. A backdrop is flat, so its navy is bright enough to
 * read as blue and its cream all but white; on cloth or glaze the light and the shade do that, and the same values
 * print as royal blue and grey. Every other name is shared with the backgrounds.
 */
const PAINT_COLORS: Readonly<Record<string, Rgb>> = {
  navy: [31, 45, 82], 'navy blue': [31, 45, 82], burgundy: [116, 28, 48], maroon: [110, 26, 34],
  olive: [106, 107, 54], 'olive green': [106, 107, 54], teal: [16, 118, 120], cream: [247, 233, 210],
  'forest green': [38, 82, 52], mustard: [206, 158, 44], terracotta: [190, 98, 68], sage: [150, 166, 136], 'sage green': [150, 166, 136],
  emerald: [16, 128, 86], crimson: [165, 28, 48], scarlet: [204, 38, 42], indigo: [48, 56, 132], cobalt: [32, 76, 178], plum: [108, 44, 96],
  auburn: [132, 52, 34], blonde: [216, 182, 114], blond: [216, 182, 114], 'ash blonde': [196, 176, 144],
  'strawberry blonde': [208, 134, 94], brunette: [84, 54, 38], chestnut: [122, 64, 40], ginger: [184, 88, 42],
  copper: [176, 94, 48], platinum: [222, 220, 214], mahogany: [102, 36, 32], espresso: [52, 34, 28], honey: [198, 148, 68],
};

export function hasRecolorColorName(words: string): boolean {
  return colorRgb(words) !== null;
}

function colorRgb(words: string): Rgb | null {
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/u.exec(words);
  const rgb = hex ? [Number.parseInt(hex[1]!, 16), Number.parseInt(hex[2]!, 16), Number.parseInt(hex[3]!, 16)] as const
    : Object.hasOwn(PAINT_COLORS, words) ? PAINT_COLORS[words]
    : resolveBackgroundColourName(words)?.rgb;
  return !rgb || /^(?:transparent|clear|alpha|png|plain|studio|clean studio)$/u.test(words) ? null : rgb;
}

function colorHsl(rgb: Rgb): Hsl {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return [hueOf(r, g, b, max, max - min), saturationOf(max, min), lightnessOf(max, min)];
}

function hslRgb([hue, saturation, lightness]: Hsl): Rgb {
  const chroma = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    return Math.round(255 * (lightness - chroma * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [channel(0), channel(8), channel(4)];
}

/** Parts the on-device subject matte cannot separate from the rest of the product; recolouring one needs a marked area. */
export const PART_NOUN = /^(?:caps?|lids?|tops?|roofs?|domes?|handles?|doors?|drawers?|labels?|logos?|lettering|text|stickers?|straps?|soles?|laces?|bases?|pedestals?|stands?|legs?|feet|foot|frames?|trims?|edges?|knobs?|latch(?:es)?|locks?|hinges?|panels?|shelf|shelves|buttons?|zippers?|collars?|sleeves?|cuffs?|heels?|toes?|tongues?|buckles?|wheels?|screens?|cords?|cables?|plates?|numbers?|posts?|stripes?|pockets?|hoods?|seats?|arms?|backs?|cushions?|spouts?|nozzles?|rims?|bands?|faces?|dials?)$/u;

const EXCLUSION = '(?:,? (?:but )?keep(?:ing)? (?:the )?(?<exclusion>.+))?';
/** A recolour verb says the words are a colour change, so its surface may be any word the subject carries. */
const RECOLOR = new RegExp(`^(?:recolou?r|repaint) (?:(?<pointer>this |that )|the |my )?(?<surface>.+?)${EXCLUSION}$`, 'u');
/** Everyday verbs ("make", "turn", "change") also set a tone or a scene, so their surface must name the subject or a part of it. */
const EVERYDAY_RECOLOR = new RegExp(`^(?:make|turn|change|switch|paint|colou?r) (?:(?<pointer>this |that )|the |my |our |its |their )?(?<surface>.+?)${EXCLUSION}$`, 'u');
const NON_SURFACE_WORDS = /\b(?:background|backdrop|sky|except|without|preserve|unchanged|only|and|then|with|into|on|in|of|keep|keeping)\b/u;

/** "change the colour of the mailbox to navy" names the mailbox; "change the colour to navy" names the subject itself. */
function everydayRecolorWords(text: string): string {
  return text
    .replace(/^(change|switch|make|turn) (?:the |its |their )?colou?rs? of /u, '$1 ')
    .replace(/^(?:change|switch|make|turn) (?:the |its |their )?colou?rs? (?:(?:to|into) )?/u, 'make the subject ');
}

/**
 * `pointed` is true when “this” or “that” stood where the surface goes (“make this red”, “recolour this to blue”):
 * the words then point at what is in front of the person, the marked area or else the subject, and need no noun.
 */
function readSurfaceAndColor(text: string, everyday = false, pointed = false) {
  const words = text.split(' ');
  for (let length = Math.min(words.length - (pointed ? 0 : 1), 3); length > 0; length--) {
    const colorText = words.slice(-length).join(' ');
    const rgb = colorRgb(colorText);
    if (!rgb) continue;
    const surface = words.slice(0, -length);
    if (surface.at(-1) === 'to' || (everyday || pointed) && surface.at(-1) === 'into') surface.pop();
    if (everyday && surface.length > 1 && /^colou?rs?$/u.test(surface.at(-1)!)) surface.pop();
    if (pointed && surface.length === 0) return { surface: ['subject'], rgb, colorText };
    if (!surface.length || NON_SURFACE_WORDS.test(surface.join(' '))
      || !surface.every(word => /^[\p{L}'’-]+$/u.test(word))) return null;
    return { surface, rgb, colorText };
  }
  return null;
}

/** Comparative words that move a named colour, in the order a person stacks them: "a deeper, more saturated navy". */
const COLOR_ADJUSTMENT = /^(?:(?<amount>a bit|a little|slightly|much|even) )?(?<change>deeper|darker|richer|bolder|stronger|lighter|paler|brighter|softer|more saturated|more vivid|more intense|less saturated|more muted)(?:,? and |, | |$)/u;

function adjustColor([hue, saturation, lightness]: Hsl, change: string, amount: string | undefined): Hsl {
  const step = amount === 'much' ? 1.6 : amount === undefined || amount === 'even' ? 1 : 0.5;
  if (change === 'deeper' || change === 'darker') return [hue, saturation, lightness * (1 - 0.3 * step)];
  if (change === 'lighter' || change === 'brighter') return [hue, saturation, lightness + (1 - lightness) * 0.25 * step];
  if (change === 'paler') return [hue, saturation * (1 - 0.2 * step), lightness + (1 - lightness) * 0.25 * step];
  if (change === 'softer' || change === 'less saturated' || change === 'more muted') return [hue, saturation * (1 - 0.3 * step), lightness];
  return [hue, saturation + (1 - saturation) * 0.5 * step, lightness];
}

/**
 * A palette revision supplies a new destination. The caller must bind it to the active recolour's region.
 */
export function readSubjectRecolorFollowUp(words: string): Pick<SubjectRecolorRequest, 'destination' | 'destinationRgb' | 'destinationText'> | null {
  const text = stripConversationalEdgesV1(words);
  if (text.length > 2000) return null;
  const instead = / instead$/u.test(text);
  const wanted = text.replace(/ instead$/u, '').replace(/^(?:make it|go|try|use) /u, '');
  let rest = wanted.replace(/^an? (?!bit |little )/u, '');
  const changes: Array<readonly [string, string | undefined]> = [];
  for (let match = COLOR_ADJUSTMENT.exec(rest); match?.groups && changes.length < 4; match = COLOR_ADJUSTMENT.exec(rest)) {
    changes.push([match.groups.change!, match.groups.amount]);
    rest = rest.slice(match[0].length);
  }
  // "make it blue instead" may mean a cooler photo; only a colour moved by a comparative, or a bare "navy instead", is a recolour.
  if (changes.length === 0 && (!instead || wanted !== text.replace(/ instead$/u, ''))) return null;
  const rgb = colorRgb(rest);
  if (!rgb) return null;
  let destination = colorHsl(rgb);
  for (const [change, amount] of changes) destination = adjustColor(destination, change, amount);
  return { destination, destinationRgb: changes.length > 0 ? hslRgb(destination) : rgb,
    destinationText: changes.length > 0 ? wanted : rest };
}

/** “Make her dress green”, “make his hair auburn”: read before the everyday words, which would take the whole person. */
function readPersonRecolor(text: string): SubjectRecolorRequest | null {
  const hair = parsePersonHairWish(text, hasRecolorColorName), worn = hair ? null : parsePersonClothingRecolor(text, hasRecolorColorName);
  const destinationText = hair?.kind === 'recolor' ? hair.colorText : worn?.destinationColorText, rgb = destinationText ? colorRgb(destinationText) : null;
  if (!destinationText || !rgb) return null;
  const from = worn?.sourceColorText ? colorRgb(worn.sourceColorText) : null, except = worn?.exclusionText ? readSurfaceAndColor(worn.exclusionText) : null;
  if (worn?.exclusionText && !except) return null;
  // “The trainers” may stand on a table; “her trainers” are worn.
  if (worn && !worn.possessive && (worn.garmentRegion === 'feet' || PART_NOUN.test(worn.garmentNoun) || SUBJECT_NOUN_RE.test(worn.garmentNoun))) return null;
  return { source: from && colorHsl(from), destination: colorHsl(rgb), destinationRgb: rgb, destinationText, preserve: except && colorHsl(except.rgb),
    namesPart: worn?.needsPartMark ?? false, person: { wish: worn?.garmentRegion ?? 'hair', whose: worn?.possessive ?? true } };
}

/** A recolour verb, or an everyday verb whose surface names the subject or one of its parts. */
export function readSubjectRecolor(words: string): SubjectRecolorRequest | null {
  const text = stripConversationalEdgesV1(words);
  if (isUndressingWish(text)) return null;
  const person = readPersonRecolor(text);
  if (person) return person;
  const named = RECOLOR.exec(text)?.groups;
  const everyday = named ? undefined : EVERYDAY_RECOLOR.exec(everydayRecolorWords(text))?.groups;
  const match = named ?? everyday;
  if (!match?.surface) return null;
  const edit = readSurfaceAndColor(match.surface, everyday !== undefined, match.pointer !== undefined);
  const exclusion = match.exclusion ? readSurfaceAndColor(match.exclusion) : null;
  if (!edit || match.exclusion && !exclusion) return null;
  const { surface } = edit;
  const head = surface.at(-1)!;
  const partHead = PART_NOUN.test(head);
  // "the portrait" is the photo itself; a colour for it is a tone, not a recolour.
  if (everyday && !partHead && (!SUBJECT_NOUN_RE.test(head) || head === 'portrait')) return null;
  const source = (surface.length > 2 ? colorRgb(surface.slice(0, 2).join(' ')) : null)
    ?? (surface.length > 1 ? colorRgb(surface[0]!) : null);
  // "the left locker" is one of several; the subject matte would recolour all of them.
  const qualifiers = surface.slice(0, -1).join(' ');
  const namesPart = partHead || surface.some(word => SUBJECT_POSITION_RE.test(word))
    || Boolean(everyday && qualifiers && !source && !/^(?:whole|entire)$/u.test(qualifiers));
  return { source: source && colorHsl(source), destination: colorHsl(edit.rgb), destinationRgb: edit.rgb,
    destinationText: edit.colorText, preserve: exclusion ? colorHsl(exclusion.rgb) : null, namesPart };
}

/** “it”, “these”, “them”: with an object marked, a pronoun can only mean the marked object. */
const MARKED_PRONOUN = '(?:both of them|these ones|those ones|this one|that one|the whole thing|both|it|these|those|them)';
const MARKED_RECOLOR = new RegExp(`^(?:(?:make|turn|change|switch|paint|colou?r|recolou?r|repaint|dye|do) ${MARKED_PRONOUN}(?: (?:to|into|in))?|${MARKED_PRONOUN}(?: in)?|in) (?<color>.+)$`, 'u');

/**
 * With an object marked, “make it green”, “turn them red”, “I want it green” and a bare “green” name the marked object as
 * plainly as “make this green” does; without a mark “make it blue” is a cooler photo, so callers use this only while an
 * object is marked. Returns the “make this <colour>” wording that `readSubjectRecolor` reads as a pointed recolour, or
 * null when the words are not a plain colour for the object (“a bit more green”, “warmer”, “make the background green”).
 */
export function readMarkedSubjectRecolorWordingV1(words: string): string | null {
  const text = stripConversationalEdgesV1(words);
  if (text.length > 200) return null;
  const color = MARKED_RECOLOR.exec(text)?.groups?.color ?? text;
  return colorRgb(color) ? `make this ${color}` : null;
}

const hueDifference = (to: number, from: number): number => (to - from + 540) % 360 - 180;
const COLOR_MATCH_WIDTH = 45;
const COLOR_MATCH_INNER_WIDTH = 32;
const NEUTRAL_CHROMA = 16;
const chromaCoverage = (chroma: number): number => Math.max(0, Math.min(1, (chroma - NEUTRAL_CHROMA) / 20));
const hslChroma = ([, saturation, lightness]: Hsl): number => saturation * (1 - Math.abs(2 * lightness - 1)) * 255;

type FinishSample = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;
type FinishBounds = Readonly<{ left: number; top: number; right: number; bottom: number }>;
const byte = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
const lumaAt = (data: FinishSample['data'], p: number) => srgbLuma709(data[p]!, data[p + 1]!, data[p + 2]!);
const linearRgb = ([r, g, b]: Rgb): Rgb => [SRGB8_TO_LINEAR[r]!, SRGB8_TO_LINEAR[g]!, SRGB8_TO_LINEAR[b]!];

/**
 * Detects extreme equal-luma chroma steps aligned to both 8 px axes. Ordinary real JPEG photographs
 * do not trigger this gate (their 4:2:0 upsampled chroma stays below threshold, and the default
 * luma-based tritone already ignores chroma drift); keep this gate strict so real photos stay on
 * the default path.
 */
function hasBlockedFinish({ width, data }: FinishSample, mask: Uint8Array, bounds: FinishBounds): boolean {
  if (bounds.right - bounds.left < 24 || bounds.bottom - bounds.top < 24) return false;
  for (const transpose of [false, true]) {
    const acrossStart = transpose ? bounds.top : bounds.left, acrossEnd = transpose ? bounds.bottom : bounds.right;
    const alongStart = transpose ? bounds.left : bounds.top, alongEnd = transpose ? bounds.right : bounds.bottom;
    const stride = transpose ? width : 1;
    const hit = new Uint32Array(8), seen = new Uint32Array(8);
    const rows = Math.max(1, Math.ceil((alongEnd - alongStart) / 96));
    const blocks = 8 * Math.max(1, Math.ceil((acrossEnd - acrossStart) / 256));
    for (let y = alongStart; y < alongEnd; y += rows) {
      const base = transpose ? y : y * width;
      for (let x = acrossStart + 1; x < acrossEnd; x += blocks) {
        for (let phase = 0; phase < 8 && x + phase < acrossEnd; phase++) {
          const i = base + (x + phase) * stride, j = i - stride;
          if (mask[i]! < 64 || mask[j]! < 64) continue;
          const a = i * 4, b = j * 4;
          const dy = lumaAt(data, a) - lumaAt(data, b);
          seen[phase]! += 1;
          if (Math.abs(dy) <= 2 && Math.max(Math.abs(data[a]! - data[b]! - dy), Math.abs(data[a + 2]! - data[b + 2]! - dy)) >= 3) {
            hit[phase]! += 1;
          }
        }
      }
    }
    const rates = Array.from(hit, (count, phase) => count / Math.max(1, seen[phase]!));
    const peak = Math.max(...rates), best = rates.indexOf(peak);
    const rest = (rates.reduce((sum, rate) => sum + rate, 0) - peak) / 7;
    if (hit[best]! < 12 || peak < 0.12 || peak <= rest * 3) return false;
  }
  return true;
}

function diffuseFinishReference({ width, height, data }: FinishSample, mask: Uint8Array, bounds: FinishBounds, reference: number): Rgb | null {
  const step = Math.max(1, Math.floor(Math.sqrt((bounds.right - bounds.left) * (bounds.bottom - bounds.top) / 4096)));
  let reds = 0, blues = 0, total = 0;
  for (let y = Math.max(4, bounds.top); y < Math.min(height - 3, bounds.bottom); y += step) {
    for (let x = Math.max(4, bounds.left); x < Math.min(width - 3, bounds.right); x += step) {
      const i = y * width + x;
      if (mask[i]! < 240 || Math.abs(lumaAt(data, i * 4) - reference) > 12) continue;
      for (let dy = -4; dy < 4; dy++) {
        for (let dx = -4; dx < 4; dx++) {
          const nearby = (y + dy) * width + x + dx;
          if (mask[nearby]! < 240) continue;
          const p = nearby * 4;
          const yPrime = lumaAt(data, p);
          const weight = Math.max(0, 1 - Math.abs(yPrime - reference) / 12) / (1 + dx * dx + dy * dy);
          reds += weight * (data[p]! - yPrime);
          blues += weight * (data[p + 2]! - yPrime);
          total += weight;
        }
      }
    }
  }
  if (total < 4) return null;
  const red = reds / total, blue = blues / total;
  return [byte(reference + red), byte(reference - (0.2126 * red + 0.0722 * blue) / 0.7152), byte(reference + blue)];
}

function restoreBlockedCoverage(sample: FinishSample, mask: Uint8Array, subject: Uint8Array, bounds: FinishBounds, reference: Rgb, marked: boolean): void {
  const { width, height, data } = sample;
  const pivot = srgbLuma709(...reference);
  const uncertain = (i: number) => mask[i]! < 64 && (!marked || subject[i] !== 0);
  for (let y = Math.max(1, bounds.top); y < Math.min(height - 1, bounds.bottom); y++) {
    for (let x = Math.max(1, bounds.left); x < Math.min(width - 1, bounds.right); x++) {
      const i = y * width + x;
      if (subject[i] !== 255 || mask[i]! < 64 || mask[i] === 255) continue;
      // A weak interior mask weight can be a codec artifact. Zero support or any uncertain
      // adjacent coverage can be a separately coloured part, even on the same luma.
      if (uncertain(i - 1) || uncertain(i + 1) || uncertain(i - width) || uncertain(i + width)
        || !marked && Math.abs(lumaAt(data, i * 4) - pivot) > 12) continue;
      mask[i] = 255;
    }
  }
}

function bracketSwatch(target: Rgb, reference: Rgb, luma: number): Rgb {
  const { l, a, b } = linearRgbToOklab(...linearRgb(target));
  const chroma = Math.hypot(a, b);
  const [r, g, blue] = reference;
  const correction = luma - srgbLuma709(r, g, blue);
  const corrected = linearRgb([byte(r + correction), byte(g + correction), byte(blue + correction)]);
  const linearReference = linearLuma709(...linearRgb(reference));
  const ratio = linearLuma709(...corrected) / linearReference;
  let bestScore = Number.POSITIVE_INFINITY;
  let best = target;
  for (const [dL, dC] of bracketDiamond(0.035, 0.025)) {
    const scale = chroma ? Math.max(0, chroma + dC) / chroma : 1;
    const rgb = oklabToLinearRgb({ l: l + dL, a: a * scale, b: b * scale });
    if (rgb.some(channel => channel < -1e-6 || channel > 1 + 1e-6)) continue;
    const candidate: Rgb = [encodeLinear(rgb[0]), encodeLinear(rgb[1]), encodeLinear(rgb[2])];
    // Never nudge a channel at or above the diffuse reference luminance, which would force highlight scaling.
    if (Math.max(...linearRgb(candidate)) >= linearReference) continue;
    const observed: Rgb = [encodeLinear(rgb[0] * ratio), encodeLinear(rgb[1] * ratio), encodeLinear(rgb[2] * ratio)];
    const score = deltaE2000Srgb8(...observed, ...target);
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

/** Studio cutouts can include labels printed alongside the product. Keep their color out of the subject match. */
function mainSubjectCoverage(subject: Uint8Array, width: number, height: number) {
  const scale = Math.min(1, 512 / Math.max(width, height));
  const cols = Math.max(1, Math.round(width * scale)), rows = Math.max(1, Math.round(height * scale));
  const core = new Uint8Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    const row = Math.floor((y + 0.5) * height / rows) * width;
    for (let x = 0; x < cols; x++) {
      core[y * cols + x] = subject[row + Math.floor((x + 0.5) * width / cols)]! >= 128 ? 1 : 0;
    }
  }
  const { labels, components } = labelComponents(core, cols, rows);
  const main = components.reduce<typeof components[number] | null>((best, part) => !best || part.pixels > best.pixels ? part : best, null);
  if (!main || main.pixels < 4 || components.some(part => part !== main && part.pixels >= main.pixels * 0.25)) return null;
  const nearby = dilate(Uint8Array.from(labels, id => id === main.id ? 1 : 0), cols, rows, 1);
  const colAt = Int32Array.from({ length: width }, (_, x) => Math.floor((x + 0.5) * cols / width));
  const rowAt = Int32Array.from({ length: height }, (_, y) => Math.floor((y + 0.5) * rows / height) * cols);
  return (pixel: number) => nearby[rowAt[Math.floor(pixel / width)]! + colAt[pixel % width]!] !== 0;
}

/**
 * A narrow, nearly neutral detail can inherit the finish on both sides. The opposing samples keep
 * open edges of a separate piece of hardware from being coloured by paint on just one side.
 */
function enclosedByFinish(mask: Uint8Array, width: number, height: number, pixel: number, radius: number): boolean {
  const x = pixel % width, y = Math.floor(pixel / width);
  if (x < radius || x + radius >= width || y < radius || y + radius >= height) return false;
  const stride = radius * width;
  const across = mask[pixel - radius]! >= 128 && mask[pixel + radius]! >= 128;
  const down = mask[pixel - stride]! >= 128 && mask[pixel + stride]! >= 128;
  const diagonal = mask[pixel - stride - radius]! >= 128 && mask[pixel + stride + radius]! >= 128
    || mask[pixel - stride + radius]! >= 128 && mask[pixel + stride - radius]! >= 128;
  if (!across && !down && !diagonal) return false;
  let coverage = 0;
  for (let row = y - radius; row <= y + radius; row++) {
    for (let col = x - radius; col <= x + radius; col++) coverage += mask[row * width + col]!;
  }
  return coverage >= 128 * (2 * radius + 1) ** 2;
}

/** Paint fades out from this sRGB luma to 250: tones this bright are light on the surface, not the surface's colour. */
const LIGHT_FADE_START = 220;

/**
 * Light falling on or inside a marked object (the lit inside of a lamp shade, a specular glint) is too pale to carry the
 * finish's hue, so the hue match takes only its tinted pixels and the new colour would print as hard islands around
 * white. Paint fades out across the brightest tones instead, so light keeps its own colour and blends into the finish
 * the way it does on a real painted surface.
 */
function fadePaintFromLight({ data }: FinishSample, mask: Uint8Array): void {
  const start = LIGHT_FADE_START, end = 250;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const luma = lumaAt(data, i * 4);
    if (luma > start) mask[i] = byte(mask[i]! * Math.max(0, Math.min(1, (end - luma) / (end - start))));
  }
}

/** A marked object whose surface is at least this share neutral (white, grey, black) has a neutral finish, not a hue. */
const NEUTRAL_FINISH_MIN_SHARE = 0.6;
/** Below this lit tone (sRGB luma) a finish is unlit black: there is no shading left to carry a colour. */
const NEUTRAL_FINISH_MIN_LIT_LUMA = 14;
/** The lit tone of a neutral surface: this share of its pixels is darker. */
const NEUTRAL_FINISH_LIT_PERCENTILE = 0.85;
/** The bright side of a finish (above it only glints): this share of its pixels is darker. */
const FINISH_HIGH_PERCENTILE = 0.97;
/**
 * Tinted parts of a neutral object, by hue: a part whose mean chroma is at most this is a pale material of the same
 * product (a pale blue sole, a cream lining) and takes the colour too, by its own luma, so the object reads as one
 * deliberate recolour; a part above it (plus 12) is a saturated detail (a wooden lid, a logo) and keeps its colour.
 */
const PALE_TINT_MEAN_CHROMA = 48;
/**
 * A white or cream object under warm light is tinted on its shaded side and washes out to near-white where lit, so
 * neither half alone is most of it; neutral and pale tinted pixels together are. Such a pale finish takes the neutral
 * path (its lit half painted too, see `prepareNeutralFinishRecolor`) only when the whole mark is pale: its darker tones
 * (this percentile, every marked pixel) are at least PALE_FINISH_FLOOR_LUMA and almost none of it
 * (PALE_FINISH_MAX_DARK_SHARE) is below PALE_FINISH_DARK_LUMA, so a dark or mid-tone part (brown stripes, a charcoal
 * body) keeps the hue path. Thresholds in sRGB luma.
 */
const PALE_FINISH_FLOOR_PERCENTILE = 0.2;
const PALE_FINISH_FLOOR_LUMA = 140;
const PALE_FINISH_DARK_LUMA = 100;
const PALE_FINISH_MAX_DARK_SHARE = 0.02;
/**
 * The whole mark must light up near white: its lit tone (NEUTRAL_FINISH_LIT_PERCENTILE over every marked pixel, so a
 * cool or warm tint that washes out to neutral counts alike) is at least this sRGB luma.
 */
const PALE_FINISH_MIN_LIT_LUMA = 200;
/**
 * One lit surface shades continuously from its floor to its lit tone. A run of more than this many luma levels with
 * (almost) no pixels in between (each level under PALE_FINISH_GAP_SHARE of the mark) means two parts, such as an evenly
 * lit khaki or beige body and a white label that must not lend it a lit tone: not a pale finish.
 */
const PALE_FINISH_MAX_GAP_LEVELS = 32;
const PALE_FINISH_GAP_SHARE = 0.001;
/**
 * The pale-finish tests read the mark's interior only: pixels farther than PALE_FINISH_EDGE_RADIUS from the mark's
 * border and from any luma edge (a step above PALE_FINISH_EDGE_STEP across two pixels), so a photo's soft edge between
 * a body and its label cannot fill the luma gap between them. A mark with too little interior keeps the hue path.
 */
const PALE_FINISH_EDGE_RADIUS = 3;
const PALE_FINISH_EDGE_STEP = 20;
const PALE_FINISH_MIN_INTERIOR_SHARE = 0.25;
/** A pale finish has almost no saturated tones (chroma above PALE_TINT_MEAN_CHROMA + 12): at most this share. */
const PALE_FINISH_MAX_STRONG_SHARE = 0.1;
/** Pale tinted pixels of any other hue (a pastel cap, a pale trim) beyond this share of the mark: not one pale finish. */
const PALE_FINISH_MAX_OTHER_SHARE = 0.05;
/**
 * How far paint lifts a finish toward a lighter named colour, as a share of the OKLab lightness gap: a black finish
 * (lit lightness up to 0.4, sRGB ≈ 70) only this share, a light finish (from 0.7, sRGB ≈ 160) all of it.
 */
const DARK_FINISH_LIFT = 0.4;
const darkFinishLift = (litLightness: number): number =>
  DARK_FINISH_LIFT + (1 - DARK_FINISH_LIFT) * Math.max(0, Math.min(1, (litLightness - 0.4) / 0.3));
/** OKLab lightness of a lit black finish (sRGB ≈ 50): "make this black" keeps this much light so shading stays visible. */
const BLACK_FINISH_LIGHTNESS = 0.32;
/** The lit tone of white paint (sRGB): brighter, every lit shade of the surface would print as the same white. */
const PAINT_LIT_MAX = 235;
/** The brightest a painted surface's bright side may print before its highlights flatten into one white (sRGB luma). */
const PAINT_HIGHLIGHT_LUMA = 245;
/**
 * White or near-white asked of a finish darker than this lit tone (sRGB luma) needs more lift than the luma-knot map
 * has, so it is painted by linear-light ratio to the lit tone instead (see `finishPaint`).
 */
const LIGHT_PAINT_MIN_LIT_LUMA = 70;

/**
 * The colour a finish lit at `litLuma` shows after dyeing or painting it `target`. A light finish shows the named
 * colour itself. A dark finish cannot turn bright: black asked to be red reads as dark red material, so its lit tone
 * moves only part of the way toward the colour's lightness, with chroma in proportion. A black target keeps the
 * light of a lit black finish instead of crushing every shade into one.
 */
function finishDestinationRgb(target: Rgb, litLuma: number): Rgb {
  const { l, a, b } = linearRgbToOklab(...linearRgb(target));
  const chroma = Math.hypot(a, b);
  const litLightness = Math.cbrt(SRGB8_TO_LINEAR[byte(litLuma)]!);
  let lightness = l;
  if (l > litLightness) lightness = litLightness + (l - litLightness) * darkFinishLift(litLightness);
  if (chroma < 0.03) lightness = Math.max(lightness, Math.min(litLightness, BLACK_FINISH_LIGHTNESS));
  if (Math.abs(lightness - l) < 1e-6) return target;
  // Chroma scales with lightness, as a deeper shade of the same dye; then the largest that fits sRGB.
  const fits = (s: number) => oklabToLinearRgb({ l: lightness, a: a * s, b: b * s }).every(v => v >= -1e-6 && v <= 1 + 1e-6);
  let scale = Math.min(1, lightness / Math.max(1e-6, l));
  if (!fits(scale)) {
    let low = 0, high = scale;
    for (let step = 0; step < 20; step++) {
      const mid = (low + high) / 2;
      if (fits(mid)) low = mid; else high = mid;
    }
    scale = low;
  }
  const rgb = oklabToLinearRgb({ l: lightness, a: a * scale, b: b * scale });
  return [encodeLinear(rgb[0]), encodeLinear(rgb[1]), encodeLinear(rgb[2])];
}

/** The luma below which this share of a finish's weighted luma histogram lies. */
function histogramPercentile(histogram: Float64Array, total: number, share: number): number {
  for (let level = 0, seen = 0; level < histogram.length; level++) {
    seen += histogram[level]!;
    if (seen >= total * share) return level;
  }
  return histogram.length - 1;
}

type FinishPaint = Readonly<{ rgb: Rgb; referenceLumaPermille: number; sourceFinishRgb24?: number; finishLayers?: 1 }>;

/**
 * The recolour swatch and reference luma for painting a finish whose `reference` luma lands on `target` and whose
 * bright side is `highLuma`. The recolour maps luma piecewise through knots at 0, ½ and 1 so that the reference prints
 * as the swatch. Proportional to luma, a light colour on a mid-tone finish would push the bright side past white and
 * leave a flat cut-out; then the reference moves to the middle knot, where the map keeps the same slope below it and
 * rolls the bright side off toward white instead of clipping it.
 */
function finishPaint(target: Rgb, reference: number, highLuma: number): FinishPaint {
  const lightNeutral = Math.max(...target) - Math.min(...target) <= NEUTRAL_CHROMA && srgbLuma709(...target) >= 200;
  const permille = (luma: number) => Math.max(1, Math.min(1000, Math.round(luma / 255 * 1000)));
  if (lightNeutral && reference < LIGHT_PAINT_MIN_LIT_LUMA) {
    // The luma-knot map can lift a tone at most twice before its midtone clips, which prints black as one flat white.
    // A neutral source finish switches the shader to a linear-light ratio instead: every shade keeps its ratio to the
    // lit tone, so the cups, seams and grain of a black object stay visible in white, as they would on white material.
    const grey = byte(reference), peak = Math.max(...target);
    const scale = peak > PAINT_LIT_MAX ? PAINT_LIT_MAX / peak : 1;
    return { rgb: [byte(target[0] * scale), byte(target[1] * scale), byte(target[2] * scale)],
      referenceLumaPermille: permille(reference), sourceFinishRgb24: (grey << 16) | (grey << 8) | grey };
  }
  let rgb = finishDestinationRgb(target, reference);
  const peak = Math.max(...rgb);
  if (peak > PAINT_LIT_MAX) rgb = [byte(rgb[0] * PAINT_LIT_MAX / peak), byte(rgb[1] * PAINT_LIT_MAX / peak), byte(rgb[2] * PAINT_LIT_MAX / peak)];
  if (reference >= 127.5 || srgbLuma709(...rgb) * highLuma / Math.max(1, reference) <= PAINT_HIGHLIGHT_LUMA) {
    return { rgb, referenceLumaPermille: permille(reference) };
  }
  const slope = 127.5 / Math.max(1, reference);
  return { rgb: [byte(rgb[0] * slope), byte(rgb[1] * slope), byte(rgb[2] * slope)], referenceLumaPermille: 500 };
}

/** How far from the lit tone toward the mean a light colour lands. */
const LIGHT_PAINT_MEAN_SHARE = 0.6;

/**
 * The paint for a thing the person marked and named a colour for. A name means the colour its lit side shows: with a
 * dark colour on the mean tone the lit half prints brighter, and navy is royal blue. A light colour goes the other way
 * (its shade prints cream as grey), so it lands nearer the mean and the bright side rolls off toward white.
 */
function markedFinishPaint(target: Rgb, meanLuma: number, litLuma: number, highLuma: number): FinishPaint {
  const light = Math.max(0, Math.min(1, (srgbLuma709(...target) - 90) / 110));
  const reference = litLuma + (meanLuma - litLuma) * light * LIGHT_PAINT_MEAN_SHARE;
  if (light > 0 && Math.max(...target) * highLuma > 255 * reference) {
    // The bright side would print past white: keep the shades' ratio in linear light and lay the light on top as gloss.
    const grey = byte(reference), scale = Math.min(1, PAINT_LIT_MAX / Math.max(...target));
    return { rgb: [byte(target[0] * scale), byte(target[1] * scale), byte(target[2] * scale)],
      referenceLumaPermille: Math.max(1, Math.round(reference / 255 * 1000)), sourceFinishRgb24: (grey << 16) | (grey << 8) | grey, finishLayers: 1 };
  }
  return finishPaint(target, reference, highLuma);
}

/**
 * The colour a neutral finish lit at `reference` (sRGB luma) shows after painting it `target`: the named colour on a
 * light finish, a deeper shade of it on a dark one (`finishDestinationRgb`), except that white or near-white lifts a
 * dark finish all the way, as white paint over black does; never brighter than white paint's lit tone.
 */
function neutralFinishSwatch(target: Rgb, reference: number): Rgb {
  const lightNeutral = Math.max(...target) - Math.min(...target) <= NEUTRAL_CHROMA && srgbLuma709(...target) >= 200;
  const rgb = lightNeutral && reference < LIGHT_PAINT_MIN_LIT_LUMA ? target : finishDestinationRgb(target, reference);
  const peak = Math.max(...rgb);
  return peak > PAINT_LIT_MAX ? [byte(rgb[0] * PAINT_LIT_MAX / peak), byte(rgb[1] * PAINT_LIT_MAX / peak), byte(rgb[2] * PAINT_LIT_MAX / peak)] : rgb;
}

/** The marked pixels' luma histogram away from the mark's border and its luma edges (see PALE_FINISH_EDGE_RADIUS). */
function paleInteriorHistogram({ width, height, data: rgba }: FinishSample, subject: Uint8Array): Readonly<{ histogram: Float64Array; total: number }> {
  const inMark = (i: number) => subject[i] !== 0 && rgba[i * 4 + 3] !== 0;
  const luma = (i: number) => lumaAt(rgba, i * 4);
  const edge = new Uint8Array(subject.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!inMark(i) || x === 0 || y === 0 || x === width - 1 || y === height - 1) { edge[i] = 1; continue; }
      if (Math.abs(luma(i + 1) - luma(i - 1)) > PALE_FINISH_EDGE_STEP
        || Math.abs(luma(i + width) - luma(i - width)) > PALE_FINISH_EDGE_STEP) edge[i] = 1;
    }
  }
  const near = dilate(edge, width, height, PALE_FINISH_EDGE_RADIUS);
  const histogram = new Float64Array(256);
  let total = 0;
  for (let i = 0; i < subject.length; i++) {
    if (near[i] || !inMark(i)) continue;
    histogram[Math.min(255, Math.round(luma(i)))]! += subject[i]!;
    total += subject[i]!;
  }
  return { histogram, total };
}

/**
 * A white, grey or black object has no hue to shift, so a hue-matched recolour would take only its few tinted pixels
 * (a warm reflection, the floor at its edge). Instead the neutral surface is painted by its luma: the finish's lit
 * tone lands on the named colour (as that finish would show it, see `neutralFinishSwatch`), the shader's two-layer
 * branch keeps the shading and holds the gloss at its own level and the light's colour (`finishLayers`), pale tinted
 * parts take the colour by their own luma and saturated details keep theirs. A pale finish (white or cream under warm
 * light, `PALE_FINISH_FLOOR_LUMA`) is painted the same way, its lit half included, where the hue path would cut the
 * washed-out half out of the paint along a ragged chroma line. Returns undefined when the mark is neither mostly
 * neutral nor pale (the ordinary hue path decides), and null for an unlit black silhouette, which has no shading to
 * carry a colour.
 */
function prepareNeutralFinishRecolor(
  request: SubjectRecolorRequest,
  sample: FinishSample,
  subject: Uint8Array,
  /** Paint every color in the mark by its light. */
  whole = false,
): Readonly<{ alpha8: Uint8Array; operation: SubjectRecolorOperation }> | null | undefined {
  const rgba = sample.data;
  let total = 0, neutral = 0;
  const lumaHistogram = new Float64Array(256), tintLuma = new Float64Array(12 * 256);
  const tintWeight = new Float64Array(12), tintChroma = new Float64Array(12), tintStrong = new Float64Array(12);
  for (let i = 0; i < subject.length; i++) {
    const weight = subject[i]!;
    if (!weight || rgba[i * 4 + 3] === 0) continue;
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
    const max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
    total += weight;
    if (chroma > NEUTRAL_CHROMA && !whole) {
      const bin = Math.round(hueOf(r, g, b, max, chroma) / 30) % 12;
      tintWeight[bin] += weight;
      tintChroma[bin] += weight * chroma;
      if (chroma > PALE_TINT_MEAN_CHROMA + 12) tintStrong[bin] += weight;
      tintLuma[bin * 256 + Math.min(255, Math.round(srgbLuma709(r, g, b)))]! += weight;
      continue;
    }
    neutral += weight;
    lumaHistogram[Math.min(255, Math.round(srgbLuma709(r, g, b)))]! += weight;
  }
  if (total < 4 * 255) return undefined;
  // Each tinted hue is one material: pale ones are painted whole (their stronger patches too), saturated ones kept whole.
  // A material spans neighbouring hue bins, so each bin is judged with its neighbours; a sliver never outvotes the part.
  const binCover = Array.from(tintWeight, (weight, bin) => {
    if (weight <= 0) return -1;
    let near = 0, nearChroma = 0;
    for (const k of [bin + 11, bin, bin + 1]) { near += tintWeight[k % 12]!; nearChroma += tintChroma[k % 12]!; }
    return Math.max(0, Math.min(1, (PALE_TINT_MEAN_CHROMA + 12 - nearChroma / near) / 12));
  });
  let surface = neutral;
  if (neutral < total * NEUTRAL_FINISH_MIN_SHARE) {
    // A pale finish (white or cream under warm light): one pale tinted material, judged with its neighbouring hue bins,
    // wholly pale (no partial cover), without saturated tones of its own and without a second pale hue beside it. Its
    // pixels are the surface too, painted whole, and its lit tone is read from them as well. Words that keep a part
    // ("keeping the stripes white") need the hue path, which honours them.
    if (request.preserve !== null) return undefined;
    const peak = tintWeight.indexOf(Math.max(...tintWeight));
    const material = [peak + 11, peak, peak + 1].map(k => k % 12);
    let pale = 0, strong = 0, other = 0;
    for (let bin = 0; bin < 12; bin++) {
      if (material.includes(bin)) { pale += tintWeight[bin]!; strong += tintStrong[bin]!; }
      else if (binCover[bin]! > 0) other += tintWeight[bin]!;
    }
    if (binCover[peak] !== 1 || strong > pale * PALE_FINISH_MAX_STRONG_SHARE || other > total * PALE_FINISH_MAX_OTHER_SHARE
      || neutral + pale < total * NEUTRAL_FINISH_MIN_SHARE) return undefined;
    const body = new Float64Array(256);
    for (const bin of material) for (let level = 0; level < 256; level++) body[level]! += tintLuma[bin * 256 + level]!;
    const { histogram: mark, total: interior } = paleInteriorHistogram(sample, subject);
    if (interior < total * PALE_FINISH_MIN_INTERIOR_SHARE) return undefined;
    let dark = 0, gap = 0, widestGap = 0;
    for (let level = 0; level < PALE_FINISH_DARK_LUMA; level++) dark += mark[level]!;
    const floor = histogramPercentile(mark, interior, PALE_FINISH_FLOOR_PERCENTILE);
    const lit = histogramPercentile(mark, interior, NEUTRAL_FINISH_LIT_PERCENTILE);
    for (let level = floor; level <= lit; level++) {
      gap = mark[level]! < interior * PALE_FINISH_GAP_SHARE ? gap + 1 : 0;
      widestGap = Math.max(widestGap, gap);
    }
    if (floor < PALE_FINISH_FLOOR_LUMA || dark > interior * PALE_FINISH_MAX_DARK_SHARE || lit < PALE_FINISH_MIN_LIT_LUMA
      || widestGap > PALE_FINISH_MAX_GAP_LEVELS) return undefined;
    // The material is painted whole; any other hue (a small logo or trim) keeps its colour.
    for (let bin = 0; bin < 12; bin++) if (binCover[bin]! >= 0) binCover[bin] = material.includes(bin) ? 1 : 0;
    for (let level = 0; level < 256; level++) lumaHistogram[level]! += body[level]!;
    surface += pale;
  }
  // The named colour lands on the surface's lit tone (its upper percentile), not its mean: the mean would map half
  // the surface past the colour's own brightest channel, where it clips flat. Below it, shading and texture keep
  // their luma ratios; above it, only the brightest glints remain, and those fade back to neutral.
  const litLuma = histogramPercentile(lumaHistogram, surface, NEUTRAL_FINISH_LIT_PERCENTILE);
  if (litLuma < NEUTRAL_FINISH_MIN_LIT_LUMA && !whole) return null;
  const swatch = neutralFinishSwatch(request.destinationRgb, litLuma);
  const grey = byte(litLuma);
  const paleCover = (hue: number) => {
    const position = hue / 30, low = Math.floor(position) % 12, high = (low + 1) % 12, along = position - Math.floor(position);
    const a = binCover[low]! < 0 ? binCover[high]! : binCover[low]!, b = binCover[high]! < 0 ? a : binCover[high]!;
    return Math.max(0, a * (1 - along) + b * along);
  };
  // Deep shadow (contact shadow, gaps) on a light finish fades out between luma 40 and 80; on a dark finish every shade
  // is the object's own, and the luma map already keeps it dark.
  const shadowStart = litLuma >= 100 ? Math.min(40, litLuma * 0.2) : 0;
  const alpha8 = new Uint8Array(subject.length);
  for (let i = 0; i < subject.length; i++) {
    const weight = subject[i]!;
    if (!weight || rgba[i * 4 + 3] === 0) continue;
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
    const max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
    const tint = whole ? 0 : Math.max(0, Math.min(1, (chroma - NEUTRAL_CHROMA) / 12));
    const tintCover = tint === 0 ? 1 : 1 - tint + tint * paleCover(hueOf(r, g, b, max, chroma));
    const luma = srgbLuma709(r, g, b);
    const shadowCover = shadowStart > 0 ? Math.max(0, Math.min(1, (luma - shadowStart) / shadowStart)) : 1;
    // Glints are painted too: the shader keeps their gloss at the light's level, where leaving them unpainted would
    // print white flecks on a dark colour (or dark flecks on a light one).
    alpha8[i] = Math.round(weight * tintCover * shadowCover);
  }
  const [redByte, greenByte, blueByte] = swatch;
  return { alpha8, operation: {
    kind: 'recolor', redByte, greenByte, blueByte, referenceLumaPermille: Math.max(1, Math.min(1000, Math.round(litLuma / 255 * 1000))),
    amountPermille: 1000, sourceFinishRgb24: (grey << 16) | (grey << 8) | grey, finishLayers: 1,
  } };
}

/** A person's garments, each clicked on its own (none: the subject is the piece), and the skin and hair that take no paint. */
export interface PersonPaint { readonly pieces: readonly Uint8Array[]; readonly keepOut: Uint8Array }

/**
 * Along skin and hair of nearly its hue a cloth's edge reads as theirs and would keep a rim of the old color. The piece
 * was cut from the person, so all of its own hue in it is cloth; a print of another hue and white dots stay.
 */
function fillOwnHue(rgba: FinishSample['data'], piece: Uint8Array, alpha8: Uint8Array): void {
  let x = 0, y = 0;
  const each = (visit: (i: number, hue: number, chroma: number) => void): void => {
    for (let i = 0; i < piece.length; i++) {
      if (!piece[i]) continue;
      const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!, max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
      if (chroma > NEUTRAL_CHROMA) visit(i, hueOf(r, g, b, max, chroma), chroma);
    }
  };
  each((i, hue, chroma) => { if (alpha8[i]! > 200) { x += Math.cos(hue * Math.PI / 180) * chroma; y += Math.sin(hue * Math.PI / 180) * chroma; } });
  if (x === 0 && y === 0) return;
  const own = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  each((i, hue, chroma) => {
    const near = Math.min(1, Math.max(0, (45 - Math.abs(hueDifference(hue, own))) / 15)) * Math.min(1, (chroma - NEUTRAL_CHROMA) / 12);
    alpha8[i] = Math.max(alpha8[i]!, Math.round(piece[i]! * near));
  });
}

/** Measures the admitted finish and chooses an editable treatment for that finish. */
export function prepareSubjectRecolor(
  request: SubjectRecolorRequest,
  sample: FinishSample,
  subject: Uint8Array,
  signal: AbortSignal,
  marked: boolean,
  person: PersonPaint | null = null,
): Readonly<{ alpha8: Uint8Array; operation: SubjectRecolorOperation }> | null {
  if (person) {
    // Clothes and hair of many colors (a flowered dress, streaks) have no one finish to match: all of the piece is painted by its light.
    const paint = (piece: Uint8Array) => {
      const made = prepareSubjectRecolor(request, sample, piece, signal, marked)
        ?? (request.source || request.preserve || signal.aborted ? null : prepareNeutralFinishRecolor(request, sample, piece, true));
      if (made && !request.source && !request.preserve) fillOwnHue(sample.data, piece, made.alpha8);
      return made;
    };
    // Each garment has a color of its own to find; one look over all of them would paint the largest and leave the others.
    const [first, ...others] = person.pieces.length > 0 ? person.pieces.flatMap(piece => paint(piece) ?? []) : [paint(subject)];
    if (!first) return null;
    for (const other of others) if (other) for (let i = 0; i < first.alpha8.length; i++) first.alpha8[i] = Math.max(first.alpha8[i]!, other.alpha8[i]!);
    // Paint follows a cloth's color a little past the mark. Skin may have that color.
    for (let i = 0; i < first.alpha8.length; i++) first.alpha8[i] = Math.min(first.alpha8[i]!, 255 - person.keepOut[i]!);
    return first;
  }
  const { width, height, data: rgba } = sample;
  if (subject.length !== width * height || rgba.length !== subject.length * 4
    || signal.aborted || request.source && hslChroma(request.source) <= NEUTRAL_CHROMA) return null;
  // Without a marked area a named part would take every surface of its colour, including the rest of the product.
  if (request.namesPart && !marked) return null;
  const inMainSubject = marked ? null : mainSubjectCoverage(subject, width, height);
  if (!marked && !inMainSubject) return null;
  if (marked && !request.source) {
    const neutral = prepareNeutralFinishRecolor(request, sample, subject);
    if (neutral !== undefined) return signal.aborted ? null : neutral;
  }
  let sourceHue = request.source?.[0];
  if (sourceHue === undefined) {
    const hueBins = new Float64Array(12);
    let total = 0;
    for (let i = 0; i < subject.length; i++) {
      if (subject[i]! < 128 || inMainSubject && !inMainSubject(i)) continue;
      const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
      const max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
      if (chroma <= NEUTRAL_CHROMA) continue;
      const bin = Math.round(hueOf(r, g, b, max, chroma) / 30) % hueBins.length;
      const weight = chromaCoverage(chroma);
      hueBins[bin] = hueBins[bin]! + weight;
      total += weight;
    }
    // Two adjacent bins can describe one finish straddling a boundary.
    const peaks = hueBins.map((weight, bin) => weight + hueBins[(bin + 1) % hueBins.length]!);
    const peak = Math.max(...peaks);
    if (peak < 4 || peak < total * 0.65) return null;
    sourceHue = (peaks.indexOf(peak) * 30 + 15) % 360;
  }
  const preserveNeutral = request.preserve !== null && hslChroma(request.preserve) <= NEUTRAL_CHROMA;
  const preserveHue = request.preserve && !preserveNeutral ? request.preserve[0] : null;
  if (preserveHue !== null && Math.abs(hueDifference(preserveHue, sourceHue)) <= COLOR_MATCH_WIDTH) return null;
  const inScope = (i: number) => subject[i] !== 0 && rgba[i * 4 + 3] !== 0 && (!inMainSubject || inMainSubject(i));
  const finishCoverage = (hue: number) => {
    const offset = Math.abs(hueDifference(hue, sourceHue));
    if (offset >= COLOR_MATCH_WIDTH || preserveHue !== null && Math.abs(hueDifference(hue, preserveHue)) < 30) return 0;
    return Math.min(1, (COLOR_MATCH_WIDTH - offset) / (COLOR_MATCH_WIDTH - COLOR_MATCH_INNER_WIDTH));
  };
  const alpha8 = new Uint8Array(subject.length);
  const editedRanges = new Set<number>();
  let sumWeight = 0, sumHue = 0, sumSat = 0, sumLight = 0, sumChroma = 0;
  let finishWeight = 0, finishLuma = 0;
  const finishHistogram = new Float64Array(256);
  for (let i = 0; i < subject.length; i++) {
    if (!inScope(i)) continue;
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min;
    if (chroma <= NEUTRAL_CHROMA) continue;
    const hue = hueOf(r, g, b, max, chroma);
    const hueCoverage = finishCoverage(hue);
    const membership = subject[i]! * hueCoverage;
    finishWeight += membership;
    finishLuma += membership * srgbLuma709(r, g, b);
    finishHistogram[Math.min(255, Math.round(srgbLuma709(r, g, b)))]! += membership;
    const weight = Math.round(subject[i]! * chromaCoverage(chroma) * hueCoverage);
    if (!weight) continue;
    alpha8[i] = weight;
    // Live Ask hue-saturation nodes run with `smoothRanges: 1`, which blends ±15° across each 60° range
    // border even at overlap 0; populate both neighbors for any finish pixel inside a blend zone.
    const lowRange = Math.floor(hue / 60) % COLOR_RANGES.length;
    const withinRange = hue % 60;
    if (withinRange < 45) editedRanges.add(lowRange);
    if (withinRange > 15) editedRanges.add((lowRange + 1) % COLOR_RANGES.length);
    sumWeight += weight;
    sumHue += weight * hueDifference(hue, sourceHue);
    sumSat += weight * saturationOf(max, min);
    sumLight += weight * lightnessOf(max, min);
    sumChroma += weight * chroma;
  }
  if (sumWeight < 4 * 255 || signal.aborted) return null;
  const [targetHue, targetSat, targetLight] = request.destination;
  const pointedMark = marked && !request.source && request.preserve === null;
  const sourceSat = sumSat / sumWeight, sourceLight = sumLight / sumWeight;
  const hue = targetSat === 0 ? 0 : hueDifference(targetHue, (sourceHue + sumHue / sumWeight + 360) % 360) / 180;
  const saturation = targetSat / sourceSat - 1;
  const lightness = (targetLight - sourceLight) / (targetLight < sourceLight ? sourceLight : 1 - sourceLight);
  // A pointed mark ("make this red": the person chose a whole object, often several tones of one material, and named no
  // source colour), a clipped saturation request, a steep lightness reduction or lift (black, white), or appreciable
  // loss of paint coverage from chroma calls for mapping the finish by its luma: every tone takes the same colour, where
  // shifting hue ranges would leave the paler tones a washed-out tint. Keep hue matching and the subject boundary.
  const treatment = request.treatment ?? (pointedMark || saturation > 1 || lightness < -0.5 || lightness > 0.5 || sumWeight < finishWeight * 0.95
    ? 'recolor' : 'color-range');
  if (treatment === 'recolor') {
    // The feathered edge of a pale finish carries less chroma than its body. An explicit exclusion
    // preserves ambiguous pixels, which can include highlights on the named hardware.
    const protectAmbiguous = request.preserve !== null;
    const readableChroma = protectAmbiguous ? NEUTRAL_CHROMA
      : Math.max(8, Math.min(NEUTRAL_CHROMA, Math.floor(sumChroma / sumWeight / 3)));
    let left = width, top = height, right = 0, bottom = 0;
    for (let i = 0; i < subject.length; i++) {
      if (!inScope(i)) continue;
      const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
      const max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
      if (chroma > readableChroma) alpha8[i] = Math.round(subject[i]! * finishCoverage(hueOf(r, g, b, max, chroma)));
      if (alpha8[i]! < 64) continue;
      const x = i % width, y = Math.floor(i / width);
      left = Math.min(left, x); right = Math.max(right, x + 1);
      top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
    }
    const litLuma = histogramPercentile(finishHistogram, finishWeight, NEUTRAL_FINISH_LIT_PERCENTILE);
    const meanHue = (sourceHue + sumHue / sumWeight + 360) % 360;
    const fitted = pointedMark ? markedPaintCoverage(sample, subject, (r, g, b) => {
      const max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
      return chroma < 8 ? 0 : Math.abs(hueDifference(hueOf(r, g, b, max, chroma), meanHue)) * Math.min(1, (chroma - 8) / 16);
    }, finishLuma / finishWeight, litLuma) : null;
    const mask = fitted ?? (protectAmbiguous ? alpha8 : alpha8.slice());
    if (!fitted && !protectAmbiguous) {
      const radius = Math.max(2, Math.min(4, Math.round(Math.max(width, height) / 750)));
      for (let i = 0; i < subject.length; i++) {
        if (alpha8[i] || !inScope(i)) continue;
        const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        if (chroma <= NEUTRAL_CHROMA && enclosedByFinish(alpha8, width, height, i, radius)) mask[i] = subject[i]!;
      }
    }
    const finishReference = finishLuma / finishWeight;
    const target = request.destinationRgb;
    const highLuma = histogramPercentile(finishHistogram, finishWeight, FINISH_HIGH_PERCENTILE);
    const paint = pointedMark ? markedFinishPaint(target, finishReference, litLuma, highLuma) : finishPaint(target, finishReference, highLuma);
    if (!fitted && pointedMark && srgbLuma709(...target) < 200) fadePaintFromLight(sample, mask);
    const bounds = { left, top, right, bottom };
    const reference = hasBlockedFinish(sample, mask, bounds)
      ? diffuseFinishReference(sample, mask, bounds, finishReference) : null;
    const linearReference = reference === null ? 0 : linearLuma709(...linearRgb(reference));
    const targetLuma = srgbLuma709(...target);
    const useRatio = reference !== null && targetLuma >= 23 && targetLuma < finishReference
      && linearReference < 0.95 && linearReference > Math.max(...linearRgb(target));
    if (reference && !protectAmbiguous) restoreBlockedCoverage(sample, mask, subject, bounds, reference, marked);
    const [redByte, greenByte, blueByte] = useRatio ? bracketSwatch(target, reference, finishReference) : paint.rgb;
    const ratioFinish = useRatio ? (reference[0] << 16) | (reference[1] << 8) | reference[2] : paint.sourceFinishRgb24;
    return { alpha8: mask, operation: {
      kind: 'recolor', redByte, greenByte, blueByte,
      referenceLumaPermille: useRatio ? Math.max(1, Math.round(finishReference / 255 * 1000)) : paint.referenceLumaPermille,
      amountPermille: 1000,
      ...(ratioFinish !== undefined ? { sourceFinishRgb24: ratioFinish } : {}),
      ...(!useRatio && paint.finishLayers ? { finishLayers: paint.finishLayers } : {}),
    } };
  }
  const operation = { ...COLOR_NEUTRAL, kind: 'color-range' as const };
  for (const index of editedRanges) {
    const range = COLOR_RANGES[index]!;
    operation[`${range}HuePermille`] = Math.round(hue * 1000);
    operation[`${range}SaturationPermille`] = Math.round(Math.max(-1, Math.min(1, saturation)) * 1000);
    operation[`${range}LightnessPermille`] = Math.round(lightness * 1000);
  }
  return { alpha8, operation };
}
