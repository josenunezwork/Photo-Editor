import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import { COLOR_NEUTRAL, COLOR_RANGES } from '@/lib/automation/agent/creativePartner/colorTreatments';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { dilate, labelComponents } from '@/lib/marketplace/morphology';
import { SUBJECT_NOUN_RE, SUBJECT_POSITION_RE } from './subjectNouns';

type Hsl = readonly [hue: number, saturation: number, lightness: number];
export type SubjectRecolorOperation = Extract<CreativeAssignmentOperationValueV1, { kind: 'color-range' }>;

export interface SubjectRecolorRequest {
  readonly source: Hsl | null;
  readonly destination: Hsl;
  readonly destinationText: string;
  readonly preserve: Hsl | null;
  /** The words name one part of the product (its cap, lid, door, label…), which the whole-subject matte cannot isolate. */
  readonly namesPart: boolean;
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

function colorHsl(words: string): Hsl | null {
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/u.exec(words);
  const rgb = hex ? [Number.parseInt(hex[1]!, 16), Number.parseInt(hex[2]!, 16), Number.parseInt(hex[3]!, 16)] as const
    : words === 'forest green' ? [45, 81, 53] as const
    : resolveBackgroundColourName(words)?.rgb;
  if (!rgb || /^(?:transparent|clear|alpha|png|plain|studio|clean studio)$/u.test(words)) return null;
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return [hueOf(r, g, b, max, max - min), saturationOf(max, min), lightnessOf(max, min)];
}

/** Parts the on-device subject matte cannot separate from the rest of the product; recolouring one needs a marked area. */
const PART_NOUN = /^(?:caps?|lids?|tops?|roofs?|domes?|handles?|doors?|drawers?|labels?|logos?|lettering|text|stickers?|straps?|soles?|laces?|bases?|pedestals?|stands?|legs?|feet|foot|frames?|trims?|edges?|knobs?|latch(?:es)?|locks?|hinges?|panels?|shelf|shelves|buttons?|zippers?|collars?|sleeves?|cuffs?|heels?|toes?|tongues?|buckles?|wheels?|screens?|cords?|cables?|plates?|numbers?|posts?|stripes?|pockets?|hoods?|seats?|arms?|backs?|cushions?|spouts?|nozzles?|rims?|bands?|faces?|dials?)$/u;

const EXCLUSION = '(?:,? (?:but )?keep(?:ing)? (?:the )?(?<exclusion>.+))?';
/** A recolour verb says the words are a colour change, so its surface may be any word the subject carries. */
const RECOLOR = new RegExp(`^(?:recolou?r|repaint) (?:the |this |that |my )?(?<surface>.+?)${EXCLUSION}$`, 'u');
/** Everyday verbs ("make", "turn", "change") also set a tone or a scene, so their surface must name the subject or a part of it. */
const EVERYDAY_RECOLOR = new RegExp(`^(?:make|turn|change|switch|paint|colou?r) (?:the |this |that |my |our |its |their )?(?<surface>.+?)${EXCLUSION}$`, 'u');
const NON_SURFACE_WORDS = /\b(?:background|backdrop|sky|except|without|preserve|unchanged|only|and|then|with|into|on|in|of|keep|keeping)\b/u;

/** "change the colour of the mailbox to navy" names the mailbox; "change the colour to navy" names the subject itself. */
function everydayRecolorWords(text: string): string {
  return text
    .replace(/^(change|switch|make|turn) (?:the |its |their )?colou?rs? of /u, '$1 ')
    .replace(/^(?:change|switch|make|turn) (?:the |its |their )?colou?rs? (?:(?:to|into) )?/u, 'make the subject ');
}

function readSurfaceAndColor(text: string, everyday = false) {
  const words = text.split(' ');
  for (let length = Math.min(words.length - 1, 3); length > 0; length--) {
    const colorText = words.slice(-length).join(' ');
    const color = colorHsl(colorText);
    if (!color) continue;
    const surface = words.slice(0, -length);
    if (surface.at(-1) === 'to' || everyday && surface.at(-1) === 'into') surface.pop();
    if (everyday && surface.length > 1 && /^colou?rs?$/u.test(surface.at(-1)!)) surface.pop();
    if (!surface.length || NON_SURFACE_WORDS.test(surface.join(' '))
      || !surface.every(word => /^[\p{L}'’-]+$/u.test(word))) return null;
    return { surface, color, colorText };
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
export function readSubjectRecolorFollowUp(words: string): Pick<SubjectRecolorRequest, 'destination' | 'destinationText'> | null {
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
  let destination = colorHsl(rest);
  if (!destination) return null;
  for (const [change, amount] of changes) destination = adjustColor(destination, change, amount);
  return { destination, destinationText: changes.length > 0 ? wanted : rest };
}

/** A recolour verb, or an everyday verb whose surface names the subject or one of its parts. */
export function readSubjectRecolor(words: string): SubjectRecolorRequest | null {
  const text = stripConversationalEdgesV1(words);
  const named = RECOLOR.exec(text)?.groups;
  const everyday = named ? undefined : EVERYDAY_RECOLOR.exec(everydayRecolorWords(text))?.groups;
  const match = named ?? everyday;
  if (!match?.surface) return null;
  const edit = readSurfaceAndColor(match.surface, everyday !== undefined);
  const exclusion = match.exclusion ? readSurfaceAndColor(match.exclusion) : null;
  if (!edit || match.exclusion && !exclusion) return null;
  const { surface } = edit;
  const head = surface.at(-1)!;
  const partHead = PART_NOUN.test(head);
  // "the portrait" is the photo itself; a colour for it is a tone, not a recolour.
  if (everyday && !partHead && (!SUBJECT_NOUN_RE.test(head) || head === 'portrait')) return null;
  const source = (surface.length > 2 ? colorHsl(surface.slice(0, 2).join(' ')) : null)
    ?? (surface.length > 1 ? colorHsl(surface[0]!) : null);
  // "the left locker" is one of several; the subject matte would recolour all of them.
  const qualifiers = surface.slice(0, -1).join(' ');
  const namesPart = partHead || surface.some(word => SUBJECT_POSITION_RE.test(word))
    || Boolean(everyday && qualifiers && !source && !/^(?:whole|entire)$/u.test(qualifiers));
  return { source, destination: edit.color, destinationText: edit.colorText, preserve: exclusion?.color ?? null, namesPart };
}

const hueDifference = (to: number, from: number): number => (to - from + 540) % 360 - 180;
const COLOR_MATCH_WIDTH = 45;
const COLOR_MATCH_INNER_WIDTH = 32;
const chromaCoverage = (chroma: number): number => Math.max(0, Math.min(1, (chroma - 16) / 20));
const hslChroma = ([, saturation, lightness]: Hsl): number => saturation * (1 - Math.abs(2 * lightness - 1)) * 255;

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

/** Measures the finish under the subject matte and produces a mask and an editable Hue–Saturation treatment. */
export function prepareSubjectRecolor(
  request: SubjectRecolorRequest,
  sample: Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>,
  subject: Uint8Array,
  signal: AbortSignal,
  marked: boolean,
): Readonly<{ alpha8: Uint8Array; operation: SubjectRecolorOperation }> | null {
  const { width, height, data: rgba } = sample;
  if (subject.length !== width * height || rgba.length !== subject.length * 4
    || signal.aborted || request.source && hslChroma(request.source) <= 16) return null;
  // Without a marked area a named part would take every surface of its colour, including the rest of the product.
  if (request.namesPart && !marked) return null;
  const inMainSubject = marked ? null : mainSubjectCoverage(subject, width, height);
  if (!marked && !inMainSubject) return null;
  let sourceHue = request.source?.[0];
  if (sourceHue === undefined) {
    const hueBins = new Float64Array(12);
    let total = 0;
    for (let i = 0; i < subject.length; i++) {
      if (subject[i]! < 128 || inMainSubject && !inMainSubject(i)) continue;
      const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
      const max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
      if (chroma <= 16) continue;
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
  const preserveHue = request.preserve && hslChroma(request.preserve) > 16 ? request.preserve[0] : null;
  if (preserveHue !== null && Math.abs(hueDifference(preserveHue, sourceHue)) <= COLOR_MATCH_WIDTH) return null;
  const alpha8 = new Uint8Array(subject.length);
  const editedRanges = new Set<number>();
  let sumWeight = 0, sumHue = 0, sumSat = 0, sumLight = 0;
  for (let i = 0; i < subject.length; i++) {
    if (!subject[i] || inMainSubject && !inMainSubject(i)) continue;
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min;
    if (chroma <= 16 || !rgba[i * 4 + 3]) continue;
    const hue = hueOf(r, g, b, max, chroma);
    const offset = hueDifference(hue, sourceHue);
    if (Math.abs(offset) >= COLOR_MATCH_WIDTH || preserveHue !== null && Math.abs(hueDifference(hue, preserveHue)) < 30) continue;
    const hueCoverage = Math.min(1, (COLOR_MATCH_WIDTH - Math.abs(offset)) / (COLOR_MATCH_WIDTH - COLOR_MATCH_INNER_WIDTH));
    const weight = Math.round(subject[i]! * chromaCoverage(chroma) * hueCoverage);
    if (!weight) continue;
    alpha8[i] = weight;
    editedRanges.add(Math.round(hue / 60) % COLOR_RANGES.length);
    sumWeight += weight;
    sumHue += weight * offset;
    sumSat += weight * saturationOf(max, min);
    sumLight += weight * lightnessOf(max, min);
  }
  if (sumWeight < 4 * 255 || signal.aborted) return null;
  const [targetHue, targetSat, targetLight] = request.destination;
  const sourceSat = sumSat / sumWeight, sourceLight = sumLight / sumWeight;
  const hue = targetSat === 0 ? 0 : hueDifference(targetHue, (sourceHue + sumHue / sumWeight + 360) % 360) / 180;
  const saturation = targetSat / sourceSat - 1;
  const lightness = (targetLight - sourceLight) / (targetLight < sourceLight ? sourceLight : 1 - sourceLight);
  const operation = { ...COLOR_NEUTRAL, kind: 'color-range' as const };
  for (const index of editedRanges) {
    const range = COLOR_RANGES[index]!;
    operation[`${range}HuePermille`] = Math.round(hue * 1000);
    operation[`${range}SaturationPermille`] = Math.round(Math.max(-1, Math.min(1, saturation)) * 1000);
    operation[`${range}LightnessPermille`] = Math.round(lightness * 1000);
  }
  return { alpha8, operation };
}
