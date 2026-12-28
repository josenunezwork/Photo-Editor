import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import { readPlace, type Place } from './places';
import { amountsInFigures } from './spokenFigures';
import type { SaidWords } from './spokenWords';

/**
 * Puts what a sentence says into the values a command declares. One reader for all commands: the command's own table
 * (unit, limits, start) says which figure can mean which value, and nothing here knows a command by name.
 */

export type Spec = Readonly<{ kind: string; name: string; about?: string; unit?: string; default?: string | number | boolean; integer?: boolean; min?: number; max?: number; options?: readonly string[] }>;
export type Start = Readonly<Record<string, string | number | boolean>>;
export interface TableValues {
  readonly parameters: Record<string, string | number | boolean>;
  /** The figures as they were said, by plain names. */
  readonly said: Record<string, string | number>;
  readonly labels: string[];
  /** Why a figure was not taken. */
  readonly limits: string[];
  /** The figures nobody took, to be said by the caller. */
  readonly rest: string;
  readonly place: Place | null;
}

/** How a value is counted: a share goes from 0 to 1 and is said in percent, a half turn is 1 for 180°. */
type Kind = 'share' | 'hundred' | 'length' | 'angle' | 'half-turn' | 'stops' | 'count' | 'level' | 'number';
interface Slot { readonly names: readonly string[]; readonly spec: Spec; readonly kind: Kind; readonly words: RegExp; readonly primary: boolean; /** Mixes the whole effect with the photo; said only when nothing else fits. */ readonly overall: boolean }
interface Figure { readonly value: number; readonly sign: string; readonly unit: string; readonly at: number; readonly end: number; readonly clause: string; readonly before: string; readonly after: string }

const COUNTS = /^(?:levels|colors|segments|tiles|iterations|edgePoints|detail)$/u;
const LENGTHS = /(?:radius|size|spacing|width|feather|sigma|stdDev|distance|margin)/iu;
/** Fine points of an effect: taken only when their own word is said. */
const FINE_POINTS = /^(?:threshold|high|midpoint|roundness|feather|overlap|offset.*|ratio.*|center.*|pos.*|x|y|noise|blackLevel|size|phase|zoom|edge|balance|holdness|rgbShift|rgbOffset|wavelength|lineSize|lineWidth|elevation|coverage|iterations|patchRadius|searchRadius|tensorRadius|smoothRadius|groundHeight|detail|jitter|landLight|tint|lightness|seed|epsilon|compactness|anisotropy|rangeSigma|phi|k|clipLimit|beta|clip|.+Distance|brighten|.Shift|ca(?:Red|Blue)|red|yellow|green|cyan|blue|magenta|black|[rgb][rgb]|cyanRed|magentaGreen|yellowBlue)$/u;
const WORDS: Readonly<Record<string, string>> = {
  brightness: 'bright(?:ness|er|en)?|light(?:er|en)?|dark(?:er|en)?', temperature: 'temperature|warm(?:th|er)?|cool(?:er)?|cold(?:er)?', saturation: 'saturat(?:ion|ed)|desaturated?|colou?rs?|colorful', shadows: 'shadows?|dark parts?',
  highlights: 'highlights?|bright parts?', stdDev: 'radius|blur', radius: 'radius|size|width', amount: 'amount|strength|intensity', scale: 'amount|strength', intensity: 'intensity|amount|strength', density: 'density|strength', omega: 'strength|amount',
  strength: 'strength|opacity|effect', opacity: 'opacity|strength|effect', segments: 'segments?|sides?|slices?|mirrors?', levels: 'levels?|steps?|tones?', cellSize: 'size|dots?|triangles?|cells?', dotSize: 'size|dots?', size: 'size|big|blocks?|tiles?',
  regionSize: 'size|tiles?|pieces?', targetSize: 'wide|width|pixels? wide', distance: 'distance|length|long', blur: 'blur|softness', angle: 'angle|direction', exposure: 'exposure|stops?|ev', hue: 'hue', low: 'low|threshold',
};
const LESS = /\b(?:less|down|lower(?:ed)?|reduced?|decreased?|darker|darken|dark(?! (?:parts?|areas?|tones?)\b)|cooler|colder|cool|desaturate|weaker|drop(?:ped)?|pull|fewer)\b/u;
/** What is wrong now, not what is wanted: "the bike is too dark, can you make it lighter". */
const AS_IT_IS = /\b(?:too|is|are|was|looks?|it's|came out|turned out) (?:(?:so|too|way too|very|really|pretty|quite|a bit|kinda|all) )?(?:dark|cool|cold)\b/gu;
const COMPARES = /\b(?:more|less|brighten|lighten|darken|(?:bright|light|dark|warm|cool|cold)er|increase|raise|boost|reduce|lower|warm|cool)\b/u;
const SIZES: readonly (readonly [RegExp, 'little' | 'much'])[] = [[/\b(?:a (?:little|tiny)? ?(?:touch|bit|hint|tad|little|whisper)|slight(?:ly)?|subtle|light(?:ly)?|gentle|gently|barely)\b/u, 'little'], [/\b(?:way|much|a lot|lots|very|strong(?:ly)?|heavy|heavily|far)\b/u, 'much']];
const FIGURE = /(?<![\w#.:])([-+]?)(\d+(?:\.\d+)?) ?(%|px\b|pixels?\b|°|degrees?\b|deg\b|stops?\b|ev\b|cm\b|mm\b|inch(?:es)?\b)?(?![\w:]|\.\d)/gu;
/** Words that are an option of some command and an ordinary word everywhere else. */
const ORDINARY = new Set(['all', 'none', 'normal', 'value', 'average', 'color', 'both', 'found', 'height', 'center', 'print', 'auto', 'replace', 'add', 'post', 'page', 'left', 'right', 'top', 'bottom', 'edge']);
const NAMED: Readonly<Record<string, string>> = { white: '#ffffff', black: '#000000' };

export const shownFigure = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
const unitOf = (unit: string | undefined): string => (!unit ? '' : unit.startsWith('p') ? 'px' : /^(?:°|deg)/u.test(unit) ? '°' : /^(?:stop|ev)/u.test(unit) ? 'stops' : unit);
/** The names in the code that no person says. */
const SPOKEN: Readonly<Record<string, string>> = { scale: 'amount', stdDev: 'radius', stdDevX: 'radius', omega: 'strength', low: 'threshold', targetSize: 'width', cellSize: 'size', dotSize: 'size', regionSize: 'size', sizeX: 'size', radiusX: 'radius', amountX: 'amount' };
const spoken = (name: string): string => SPOKEN[name] ?? name.replace(/([a-z])([A-Z])/gu, '$1 $2').toLowerCase();

function kindOf({ name, about = '', unit, max = 0, min = 0 }: Spec): Kind {
  if (unit === 'px') return 'length';
  if (unit === 'degrees' || /^(?:degrees|angle)$/u.test(name)) return 'angle';
  if (unit === 'stops') return 'stops';
  if (/180 degrees/u.test(about)) return 'half-turn';
  if (/^0 is black|0 is black, 1 is white/u.test(about)) return 'level';
  if (COUNTS.test(name)) return 'count';
  if (/percent|share of/u.test(about) || max === 1) return 'share';
  if (LENGTHS.test(name)) return 'length';
  if (max === 100 && !/^(?:kappa|rangeSigma|beta)$/u.test(name)) return 'hundred';
  return /^(?:amount|scale|strength|intensity|omega)$/u.test(name) && max <= 3 && min >= -3 ? 'share' : 'number';
}

/** The values of a table that a figure may mean. An X and a Y of the same thing are one: "blur 8 px" is even. */
function slotsOf(specs: readonly Spec[], title: string): readonly Slot[] {
  const numbers = specs.filter(({ kind }) => kind === 'number'), last = numbers.at(-1);
  const channels = ['red', 'green', 'blue'].map(name => numbers.find(spec => spec.name === name));
  // Noise is set for the three channels at once; the weights of Black & White are three different things.
  const isEven = channels.every(spec => spec !== undefined && spec.default === channels[0]!.default);
  const slots = numbers.flatMap((spec): Slot[] => {
    if (isEven && channels.includes(spec)) return spec !== channels[0] ? [] : [{ names: ['red', 'green', 'blue'], spec, kind: kindOf(spec), words: /\b(?:amount|strength|noise)\b/u, overall: false, primary: true }];
    const stem = /^(.{3,})X$/u.exec(spec.name)?.[1], twin = stem && numbers.find(({ name }) => name === `${stem}Y`);
    if (/^.{3,}Y$/u.test(spec.name) && numbers.some(({ name }) => name === `${spec.name.slice(0, -1)}X`)) return [];
    const name = stem && twin ? stem : spec.name, kind = kindOf(spec), overall = spec === last && /full strength/u.test(spec.about ?? '');
    const words = new RegExp(`\\b(?:${WORDS[name] ?? spoken(name)})\\b`, 'u');
    return [{ names: twin ? [spec.name, twin.name] : [spec.name], spec, kind, words, overall, primary: !overall && !(kind === 'share' && LENGTHS.test(name)) && (!FINE_POINTS.test(name) || new RegExp(`\\b${name}\\b`, 'iu').test(title)) }];
  });
  // Pixelate is known by the size of its blocks alone.
  const first = slots.find(({ kind, overall }) => !overall && (kind === 'length' || kind === 'level'));
  return first && !slots.some(({ primary }) => primary) ? slots.map(slot => (slot === first ? { ...slot, primary: true } : slot)) : slots;
}

function figuresOf(text: string): Figure[] {
  const found = [...text.matchAll(FIGURE)];
  return found.map((match, index) => {
    const at = match.index, end = at + match[0].length, previous = found[index - 1], next = found[index + 1];
    const before = text.slice(previous ? previous.index + previous[0].length : 0, at).split(/[,;]| and /u).at(-1)!, after = text.slice(end, next?.index).split(/[,;]| and /u)[0]!;
    return { value: Number(match[2]), sign: match[1]!, unit: unitOf(match[3]), at, end, before, after, clause: `${before} # ${after}` };
  });
}

/** What the figure is in this slot's own count; null when its unit is of another kind. */
function valueIn({ kind, spec, words }: Slot, { value, unit }: Figure): number | null {
  const percent = unit === '%', bare = unit === '';
  switch (kind) {
    case 'share': return percent || bare && value > 1 ? value / 100 : bare ? value : null;
    case 'hundred': return percent || bare || unit === 'px' && words.test('blur') ? value : null;
    case 'length': return unit === 'px' || bare ? value : null;
    case 'angle': return unit === '°' || bare ? value : null;
    case 'half-turn': return unit === '°' || bare ? value / 180 : percent ? value / 100 : null;
    case 'stops': return unit === 'stops' || bare && value <= (spec.max ?? value) ? value : null;
    case 'level': return percent ? value / 100 : bare ? value > 1 ? value / 255 : value : null;
    case 'count': return bare ? value : null;
    case 'number': return bare ? value : null;
  }
}

const SAID_AS: Readonly<Record<Kind, string>> = { share: 'percent', hundred: 'percent', length: 'radius', angle: 'degrees', 'half-turn': 'degrees', stops: 'stops', level: 'count', count: 'count', number: 'count' };
const suffix = (kind: Kind, unit: string, spec: Spec): string => (kind === 'length' ? ' px' : kind === 'angle' || kind === 'half-turn' ? '°' : kind === 'stops' ? ' stops' : kind === 'count' ? ` ${spoken(spec.name)}` : unit === '%' || kind === 'share' ? '%' : '');
/** The scale as a person sees it. */
const onScale = (kind: Kind, value: number): number => (kind === 'share' ? value * 100 : kind === 'half-turn' ? Math.round(value * 1800) / 10 : kind === 'level' ? Math.round(value * 255) : value);

/** "RGB 200 180 90", "200, 180, 90 in rgb" and "240 red 230 green 210 blue"; three figures without such a word may be anything. */
const MIXED = /\brgb\W{0,3}(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\b|\b(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3}) (?:in |as )?rgb\b|\b(\d{1,3}) red\W+(?:and )?(\d{1,3}) green\W+(?:and )?(\d{1,3}) blue\b/u;
/** `name` is what a button shows: the person's own word, or their #1a2b3c. */
export function readColor(text: string): Readonly<{ hex: string; said: string; name: string }> | null {
  const hex = /#([0-9a-f]{6}|[0-9a-f]{3})\b/u.exec(text)?.[1];
  if (hex) { const full = hex.length === 3 ? [...hex].map(digit => digit + digit).join('') : hex; return { hex: `#${full}`, said: full, name: `#${full}` }; }
  const mix = MIXED.exec(text)?.slice(1).filter(Boolean).map(Number);
  if (mix?.length === 3 && mix.every(part => part <= 255)) { const full = mix.map(part => part.toString(16).padStart(2, '0')).join(''); return { hex: `#${full}`, said: full, name: `#${full}` }; }
  const words = text.replace(/gr[ae]y/gu, 'gray').replace(/[- ]colou?red\b/gu, '').match(/[a-z]+/gu) ?? [];
  for (const length of [2, 1]) for (let at = 0; at + length <= words.length; at += 1) {
    const name = words.slice(at, at + length).join(' ');
    // Plain names of a wall, not of a color somebody asks for; and "a black" is black.
    const known = /^(?:plain|studio|clean studio|transparent|(?:an?|the|in|with) .+)$/u.test(name) ? null : resolveBackgroundColourName(name);
    if (known?.kind === 'solid') { const found = NAMED[name] ?? `#${known.rgb.map(byte => byte.toString(16).padStart(2, '0')).join('')}`; return { hex: found, said: /^(?:white|black|red|blue|green|gray|orange|yellow)$/u.test(name) ? name : found.slice(1), name }; }
  }
  return null;
}

/** A place goes into the values that hold one: a corner to choose, or how far across and down. */
function takePlace(specs: readonly Spec[], place: Place, taken: TableValues['parameters']): boolean {
  const { box } = place, across = box.x + box.w / 2, down = box.y + box.h / 2;
  const anchor = specs.find(({ kind, name }) => kind === 'enum' && /^(?:place|anchor)$/u.test(name));
  if (anchor?.options?.includes(place.anchor)) { taken[anchor.name] = place.anchor; return true; }
  const x = specs.find(({ name }) => /^(?:centerX|posX)$/u.test(name)), y = specs.find(({ name }) => /^(?:centerY|posY)$/u.test(name));
  if (x && y) { taken[x.name] = Math.round(across * 100) / 100; taken[y.name] = Math.round(down * 100) / 100; return true; }
  return false;
}

export function readTableValues(specs: readonly Spec[], start: Start, title: string, text: string, words: SaidWords): TableValues {
  const parameters: TableValues['parameters'] = {}, said: TableValues['said'] = {}, labels: string[] = [], limits: string[] = [];
  const slots = slotsOf(specs, title), name = title.toLowerCase(), main = slots.find(({ primary }) => primary);
  const startOf = ({ spec }: Slot): number => Number(spec.default ?? start[spec.name] ?? 0);
  const titled: readonly string[] = title.match(/\d+/gu) ?? [];

  for (const spec of specs) if (spec.kind === 'text' && words[spec.name] !== undefined && labels.length === 0) {
    const value = words[spec.name]!;
    parameters[spec.name] = value; said.text = value.toLowerCase(); labels.push(`“${value.length > 28 ? `${value.slice(0, 27).trimEnd()}…` : value}”`);
  }

  // "30% OFF" on a badge or "14 Oak Lane" on a sign is what it says, no numeric setting of it.
  const told = words.text === undefined ? text : amountsInFigures(words.around);
  let rest = told;
  for (const figure of figuresOf(told)) {
    if (titled.includes(String(figure.value))) continue;
    const times = figure.unit === '%' && /^ ?as\b/u.test(figure.after);
    const rated = slots.filter(({ names }) => !(names[0]! in parameters)).flatMap(slot => {
      const own = valueIn(slot, figure);
      if (own === null && !times) return [];
      const after = figure.after.trim().split(' ').slice(0, 2).join(' ');
      const isNamed = slot.words.test(figure.before) || slot.words.test(after);
      if (slot.overall && !((figure.unit === '%' || figure.value > 1 && isNamed) && (!main || startOf(main) !== 0))) return [];
      if (!slot.primary && !slot.overall && !isNamed) return [];
      const inTitle = [...name.matchAll(/[a-z]+/gu)].some(([word]) => slot.words.test(word));
      const exact = figure.unit === (slot.kind === 'length' ? 'px' : /angle|half-turn/u.test(slot.kind) ? '°' : slot.kind === 'stops' ? 'stops' : slot.kind === 'share' || slot.kind === 'hundred' ? '%' : '');
      return [{ slot, own, score: (isNamed && !slot.overall ? 4 : 0) + (inTitle ? 1 : 0) + (exact ? 2 : 0) + (slot === main ? 0.5 : 0) - (slot.overall ? 3 : 0) }];
    }).sort((a, b) => b.score - a.score);
    let isTaken = false, limit = '';
    for (const { slot, own } of rated) {
      const { kind, spec, names } = slot, { min = -Infinity, max = Infinity } = spec, begun = startOf(slot);
      const isLess = figure.sign === '-' || figure.sign !== '+' && (kind === 'angle' ? /\b(?:left|ccw|counter-?clockwise|anti-?clockwise)\b/u : LESS).test(figure.clause);
      // A vignette starts below zero, because dark edges are what the word means; "vignette 30" stays on that side.
      const way = figure.sign === '-' || min < 0 && (isLess || figure.sign === '' && begun < 0) ? -1 : 1;
      const value = times ? begun * figure.value / 100 : own! * way;
      if (times && begun === 0) continue;
      // Adding 0 turns −0 into 0.
      const tidy = Math.round(value * 10_000) / 10_000 + 0;
      if (tidy < min || tidy > max || spec.integer && !Number.isInteger(tidy)) {
        limit ||= Number.isInteger(tidy) || tidy < min || tidy > max ? `${spoken(names[0]!).replace(/^./u, first => first.toUpperCase())} goes from ${shownFigure(onScale(kind, min))} to ${shownFigure(onScale(kind, max))}${kind === 'count' ? '' : suffix(kind, figure.unit, spec)}.` : '';
        continue;
      }
      names.forEach(key => { parameters[key] = tidy; });
      const shown = onScale(kind, tidy), isBelow = begun < 0 && shown < 0;
      const as = slot.words.test('blur') || kind === 'length' ? 'radius' : kind === 'level' && figure.unit === '%' ? 'percent' : SAID_AS[kind];
      const isOnlyOne = names.length === 3 || spoken(names[0]!) === name || slots.filter(one => one.primary).length < 2 || slot === main && !slot.words.test(figure.clause);
      const label = `${slot.overall ? 'strength ' : isOnlyOne || kind === 'count' || kind === 'angle' ? '' : `${spoken(names[0]!)} `}${shown > 0 && begun === 0 && min < 0 && kind !== 'angle' ? '+' : ''}${shownFigure(kind === 'level' && figure.unit === '%' ? figure.value : isBelow ? -shown : shown).replace('-', '−')}${suffix(kind, figure.unit, spec)}`;
      labels.push(label);
      const key = as in said ? spoken(names[0]!) : kind === 'length' && spec.name === 'targetSize' ? 'width' : as;
      said[key] = as === 'percent' && kind === 'level' ? figure.value : isBelow ? -shown : Math.round(shown * 1000) / 1000;
      isTaken = true;
      break;
    }
    if (isTaken) rest = rest.slice(0, figure.at) + ' '.repeat(figure.end - figure.at) + rest.slice(figure.end);
    else if (limit) { limits.push(limit); rest = rest.slice(0, figure.at) + ' '.repeat(figure.end - figure.at) + rest.slice(figure.end); }
  }

  // "All the way up" is the end of the scale, whatever it counts.
  const end = /\b(?:all the way (up|down)|to the (max)(?:imum)?|at (?:full|(max)imum)(?: strength)?|as (?:far|high|much|strong) as (?:it goes|possible))\b/u.exec(text);
  const full = end && labels.length === 0 ? slots.find(slot => slot.primary && slot.words.test(text)) ?? main : undefined;
  if (full && (full.kind === 'share' || full.kind === 'hundred')) {
    const { min = 0, max = 1 } = full.spec, value = startOf(full) < 0 ? min : end![1] === 'down' ? min : max;
    if (value !== 0) { parameters[full.names[0]!] = value; said.percent = onScale(full.kind, value); labels.push(`${slots.filter(one => one.primary).length < 2 || full.names.length === 3 || spoken(full.names[0]!) === name ? '' : `${spoken(full.names[0]!)} `}${shownFigure(Math.abs(onScale(full.kind, value)) * (startOf(full) < 0 ? 1 : Math.sign(value))).replace('-', '−')}%`); }
  }

  // "Way more contrast" names no figure. The button shows one all the same, so the person sees what a press will do.
  const meant = labels.length === 0 && /\d/u.test(text) === false ? slots.find(slot => slot.primary && (slot.kind === 'share' || slot.kind === 'hundred') && (slot.words.test(text) || slot === main && startOf(slot) !== 0)) : undefined;
  const size = meant && SIZES.find(([pattern]) => pattern.test(text))?.[1], begin = meant ? startOf(meant) : 0;
  if (meant && (begin !== 0 ? size : COMPARES.test(text) && (meant.spec.min ?? 0) < 0)) {
    const { min = 0, max = 1 } = meant.spec, scale = meant.kind === 'share' ? 1 : 100;
    const value = begin !== 0 ? begin * (size === 'little' ? 0.5 : 2) : scale * (size === 'little' ? 0.1 : size === 'much' ? 0.4 : 0.2) * (LESS.test(text.replace(AS_IT_IS, '')) ? -1 : 1);
    const tidy = Math.round(Math.min(max, Math.max(min, value)) * 100) / 100, shown = onScale(meant.kind, tidy);
    meant.names.forEach(key => { parameters[key] = tidy; });
    said.percent = begin < 0 ? -shown : shown;
    labels.push(`${slots.filter(one => one.primary).length < 2 || meant === main && begin !== 0 ? '' : `${spoken(meant.names[0]!)} `}${begin === 0 && shown > 0 ? '+' : ''}${shownFigure(begin < 0 ? -shown : shown).replace('-', '−')}%`);
  }

  const colors = specs.filter(({ kind }) => kind === 'color'), color = colors.length === 1 || colors.some(({ name: one }) => one === 'color') ? readColor(words.text === undefined ? text : words.around) : null;
  if (color) {
    parameters[(colors.find(({ name: one }) => one === 'color') ?? colors[0]!).name] = color.hex; said.color = color.said;
    labels.push(color.name);
  }

  for (const spec of specs) if (spec.kind === 'enum' && !(spec.name in parameters)) {
    const option = [...spec.options ?? []].sort((a, b) => b.length - a.length).find(one => !ORDINARY.has(one) && new RegExp(`\\b${one.replaceAll('-', '[- ]')}\\b`, 'u').test(words.around));
    // The name of the effect is no choice of its kind: "color burn" in Blend Mode, but not "blur" in Blur.
    if (option && (specs.length === 1 || !name.includes(option)) && (color === null || option !== color.said)) { parameters[spec.name] = option; if (!(spec.name in said)) said[spec.name] = option; labels.push(option.replaceAll('-', ' ')); }
  }

  const place = readPlace(words.around), isPlaced = place !== null && takePlace(specs, place, parameters);
  if (isPlaced) { said.area = place.name; if (!labels.includes(place.name)) labels.push(place.name); }
  return { parameters, said, labels, limits, rest, place: isPlaced ? null : place };
}