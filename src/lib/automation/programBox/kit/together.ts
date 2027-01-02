/** Several things that were cut out in one picture: on one line, with one light and even gaps, true to their real size where that is given, else as large as looks even. */
import { unitOf } from '@/lib/automation/programBox/seenUnit';

import type { Size } from './lineFront';
import { evenScale } from './heavy';
import type { Letters } from './lettering/lettering';
import { lightOf } from './lettering/tones';
import { breaksOf, Type, typeset, type Block } from './lettering/type';
import { change, fill, inkBox, inRange, type Rgb } from './pictures';
import { awayFrom } from './castShadow';
import { lightOver } from './oneLight';
import { shadow, stand, tallest, type Named } from './setting';
import { diesOut } from './shadowDiesOut';
import { nameOf, readPage, readThings, signsOf, type NewFile } from './standSet';
import { wordOf } from './thingWords';
import { told, type Told } from './told';

export interface TogetherOptions {
  readonly size?: Size;
  /** '#rrggbb' or 'transparent'. */ readonly ground?: string;
  /** Between what one sees of two neighbors, a share of the shorter side; or, under front 4, pixels as the picture is seen. */ readonly gap?: number | { readonly seen: number };
  /** One for each thing, in its order. */ readonly labels?: readonly (string | number)[];
  /** How tall each really is, 12 or '12 cm'; null for one that nobody knows; 'alike' for all as large as looks even. */ readonly tall?: readonly (number | string | null)[] | 'alike';
  readonly on?: 'floor' | 'wall';
}

/** Of the shorter side: what stays free around the group. */
const MARGIN = 0.09;
/** Between two things and between two rows, of the usual side of a thing; and how much wider a gap may get where there is room, or where that makes all rows as wide as the widest. */
const GAP = 0.26, ROW_GAP = 0.3, WIDER = 1.5, EVENED = 2.2;
/** Letters, of the root of the area and of the side of the largest thing, whichever is less but never under the third; then from the best down to the smallest that still reads. */
const LETTER = 0.034, OF_THING = 0.15, LEAST_SHARE = 0.018, SMALLER = [1, 0.88, 0.76, 0.66], LEAST_LETTER = 12;
/** In heights of the letters: between two labels, and between a thing and its label. */
const APART = 1.1, UNDER = 1.3;
/** The tallest thing takes at least so much of the height, or there is no room; a second row has to make the things so much larger; and a thing that is small in its photo may be so much smaller than looks even before all others go down with it. */
const LEAST = 0.06, ROW_COSTS = 0.8, MAY_BE_SMALLER = 0.8;
/** The middle of the group lies a little above the middle of the picture: just there it looks right. */
const MIDDLE = 0.485;
/** In cm. */
const UNITS: Readonly<Record<string, number>> = { mm: 0.1, cm: 1, m: 100, in: 2.54, inch: 2.54, inches: 2.54, '"': 2.54, '″': 2.54, ft: 30.48, feet: 30.48, "'": 30.48 };

/** `asks`: what has to be known first, or the picture shows sizes that are not so. `parts`: what it was made of, each where it lies, to build it anew in another way. */
export type Group = Named & Told & { readonly asks?: string; readonly parts: { readonly things: readonly Named[]; readonly shadows: readonly Named[] } };

function readTall(called: string, tall: TogetherOptions['tall'], count: number): (number | null)[] | null {
  if (tall === undefined || tall === 'alike') return null;
  if (!Array.isArray(tall) || tall.length !== count) throw new Error(`${called}: tall needs one entry for each of the ${count.toString()} things, how tall it really is, like [12, 30]; null for one that nobody knows.`);
  const kinds = new Set<string>(), all = (tall as readonly (number | string | null)[]).map((one) => {
    if (one === null || one === undefined) return null;
    const [, digits, unit = ''] = typeof one === 'number' ? ['', String(one)] : /^\s*(\d+(?:[.,]\d+)?)\s*([a-z"″']*)\.?\s*$/iu.exec(String(one)) ?? [], factor = unit ? UNITS[unit.toLowerCase()] : 1, value = Number(digits?.replace(',', '.')) * (factor ?? Number.NaN);
    if (!(value > 0) || !Number.isFinite(value)) throw new Error(`${called}: tall takes heights like 12, '12 cm' or '4.5 in', not ${JSON.stringify(one)}.`);
    kinds.add(unit ? 'unit' : 'plain');
    return value;
  });
  if (kinds.size > 1) throw new Error(`${called}: in tall some heights have a unit and some have none. Write all of them the same way, like ['12 cm', '30 cm'].`);
  return all.some((one) => one !== null) ? all : null;
}

const middleOf = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1]!;
const sum = (values: readonly number[]): number => values.reduce((all, one) => all + one, 0);

/** The things in their order in so many rows, the widest of them as narrow as can be. */
function inRows(widths: readonly number[], air: number, rows: number): number[][] {
  const count = widths.length, ends = [0];
  for (const width of widths) ends.push(ends.at(-1)! + width + air);
  // best[r][n]: the widest row when the first n things lie in r rows; from[r][n]: where the last one begins.
  let best = ends.slice();
  const from: number[][] = [];
  for (let r = 2; r <= rows; r += 1) {
    const next = new Array<number>(count + 1).fill(Infinity), starts = new Array<number>(count + 1).fill(0);
    for (let n = r; n <= count; n += 1) for (let start = r - 1; start < n; start += 1) { const widest = Math.max(best[start]!, ends[n]! - ends[start]!); if (widest <= next[n]!) { next[n] = widest; starts[n] = start; } }
    best = next; from.push(starts);
  }
  const out: number[][] = [];
  for (let r = rows, end = count; r >= 1; r -= 1) { const start = r > 1 ? from[r - 2]![end]! : 0; out.unshift(Array.from({ length: end - start }, (_, n) => start + n)); end = start; }
  return out;
}

interface Plan { readonly rows: readonly (readonly number[])[]; readonly by: number; readonly gap: number; readonly unit: number; readonly blocks: readonly Block[] | null; readonly score: number }

export function together(letters: Letters, newFile: NewFile, given: readonly Named[], { gap: apart, ground = '#ffffff', labels, on = 'floor', size, tall }: TogetherOptions = {}): Group {
  const called = '`together(things, {size: [1800, 1000]})`', { color, groundSaid, height, width } = readPage(called, size, ground, [1800, 1000]);
  const isAllCut = Array.isArray(given) && given.length > 0 && !labels?.length && on === 'floor' && (given as readonly Named[]).every((one) => one?.cutOff?.includes('bottom')), { heavy, things, uncut } = readThings(called, 'together([jar, cup], {size: [1800, 1000]})', given, on, isAllCut);
  const count = things.length, names = things.map(nameOf), wrong = things.flatMap((thing, n) => signsOf(thing, heavy[n]!, names[n]!, on, color));
  if (count > 60) throw new Error(`${called}: ${count.toString()} things in one picture get too small to be seen. Take up to 60, or make several pictures.`);
  if (labels !== undefined && (!Array.isArray(labels) || (labels.length > 0 && labels.length !== count))) throw new Error(`${called}: labels needs one line for each of the ${count.toString()} things, like ['Small', 'Large']; '' for one without.`);
  for (const [n, is] of uncut.entries()) if (is) wrong.push(`${names[n]!} fills its whole picture, so it was taken as a flat thing with straight edges: if one sees its old ground, cut it out first.`);

  const real = readTall(called, tall, count), even = heavy.map((one) => one.height * evenScale(one, { width: 1, height: 1 }));
  // What nobody knows the height of looks as heavy beside the others as it would without any heights.
  const known = real?.flatMap((one, n) => (one === null ? [] : [one / even[n]!])), likely = known?.length ? middleOf(known) : 1;
  let high = even.map((one, n) => real?.[n] ?? one * likely);
  const most = Math.max(...high);
  high = high.map((one) => one / most);
  const guessed = real ? names.filter((_, n) => real[n] === null) : [];
  if (guessed.length) wrong.push(`Nobody said how tall ${guessed.join(' and ')} really ${guessed.length > 1 ? 'are' : 'is'}, so ${guessed.length > 1 ? 'they were' : 'it was'} made as large as looks right beside the others.`);

  const margin = Math.min(width, height) * MARGIN, inner = { width: width - margin * 2, height: height - margin * (isAllCut ? 1 : 2) }, area = Math.sqrt(width * height);
  const seen = unitOf({ width, height }, 4), gap = apart === undefined ? undefined : typeof apart === 'object' ? seen * inRange(apart.seen, 0, Math.floor(Math.min(width, height) / 2 / seen), 'together: gap', 'Above 1 it counts pixels as the picture is seen, its longer side 1000; a share of the shorter side is below 1.') : Math.min(width, height) * inRange(apart, 0, 0.5, `${called}: gap`, 'It is a share of the shorter side, from what one sees of one thing to the next.');
  const texts = labels?.some((one) => String(one).trim()) ? labels.map((one) => typeset(String(one).trim())) : null, type = texts && new Type(letters, 'modern');
  const broken = texts && type ? [1, 2, 3].map((lines) => texts.map((text) => type.block(text ? (breaksOf(text, lines).filter((one) => one.length <= lines).at(-1) ?? [text]).map((line) => ({ cells: [{ text: line, size: 1, weight: 500 }] })) : [{ cells: [{ text: ' ', size: 1, weight: 500 }] }], 'center'))) : [null];
  /** From the feet to the line of the first words, and to the end of all. */
  const toLine = (blocks: readonly Block[], row: readonly number[]): number => UNDER + Math.max(...row.map((n) => blocks[n]!.pieces[0]!.base)), under = (blocks: Plan['blocks'], row: readonly number[], unit: number): number => (blocks ? (toLine(blocks, row) + Math.max(...row.map((n) => blocks[n]!.height - blocks[n]!.pieces[0]!.base))) * unit : 0);

  /** The gap that things so large need, so that no label touches the next, and whether all of it has room. */
  const tryOut = (rows: Plan['rows'], blocks: Plan['blocks'], share: number, by: number, wide: readonly number[]): { readonly gap: number; readonly unit: number; readonly fits: boolean } => {
    const usual = middleOf(high.map((one, n) => Math.sqrt(one * wide[n]!))) * by, unit = Math.max(LEAST_LETTER, share * Math.max(area * LEAST_SHARE, Math.min(area * LETTER, Math.max(...high.map((one, n) => Math.sqrt(one * wide[n]!))) * by * OF_THING))), half = (n: number): number => (blocks ? Math.max(0, blocks[n]!.width * unit - wide[n]! * by) / 2 : 0);
    const needed = blocks ? Math.max(0, ...rows.flatMap((row) => row.slice(1).map((n, k) => (blocks[row[k]!]!.width + blocks[n]!.width) * unit / 2 + APART * unit - (wide[row[k]!]! + wide[n]!) * by / 2))) : 0, between = Math.max(gap ?? usual * GAP, needed);
    const across = Math.max(...rows.map((row) => sum(row.map((n) => wide[n]!)) * by + between * (row.length - 1) + 2 * Math.max(half(row[0]!), half(row.at(-1)!)))), down = sum(rows.map((row) => Math.max(...row.map((n) => high[n]!)) * by + under(blocks, row, unit))) + usual * ROW_GAP * (rows.length - 1);
    return { gap: between, unit, fits: across <= inner.width && down <= inner.height };
  };
  const best = (limit: number): Plan => {
    const wide = high.map((one, n) => one * heavy[n]!.width / heavy[n]!.height), air = middleOf(high.map((one, n) => Math.sqrt(one * wide[n]!))) * GAP;
    let found: Plan | null = null;
    for (let many = 1; many <= (isAllCut ? 1 : Math.min(count, 8)); many += 1) {
      const rows = inRows(wide, air, many);
      for (const [lines, blocks] of broken.entries()) for (const share of blocks ? SMALLER : [1]) {
        const start = Math.min(limit, inner.height);
        for (let by = start; by > start * LEAST; by *= 0.985) {
          const { fits, gap: between, unit } = tryOut(rows, blocks, share, by, wide);
          if (!fits) continue;
          const score = by * (many > 1 ? ROW_COSTS : 1) * share ** 0.5 * 0.96 ** lines;
          if (!found || score > found.score) found = { rows, by, gap: between, unit, blocks, score };
          break;
        }
      }
    }
    if (!found) throw new Error(texts ? `${called}: the labels are too long to stand side by side under ${count.toString()} things on ${width.toString()} pixels. Shorten them to a few words, or take a wider size.` : `${called}: with that gap there is no room for ${count.toString()} things. Leave gap out, or take a larger size.`);
    return found;
  };
  let plan = best(Infinity);
  const isLarger = high.some((one, n) => one * plan.by > heavy[n]!.height);
  if (isLarger) {
    const full = plan.by, sharp = things.map((thing, n) => (high[n]! * full > heavy[n]!.height ? tallest(thing) : Infinity)), limits = sharp.map((one, n) => one / high[n]!), least = Math.min(...limits), small = names.filter((_, n) => limits[n]! < full * 0.97);
    // True sizes go down together; what is only to look even may stay a little smaller by itself.
    const limit = Math.min(full, real ? least : least / MAY_BE_SMALLER);
    if (least < full) { high = high.map((one, n) => Math.min(one, sharp[n]! / limit)); plan = best(limit); }
    if (small.length) wrong.push(`${small.join(' and ')} ${small.length > 1 ? 'are' : 'is'} small in the photo and would get soft any larger, so ${limit < full * 0.97 || small.length === count ? 'all things are smaller than the picture has room for' : `${small.length > 1 ? 'they are' : 'it is'} a little smaller than looks even`}: a larger photo would mend that.`);
  }

  const { blocks, by, rows, unit } = plan, wide = heavy.map((one, n) => high[n]! * by * one.width / one.height), usual = middleOf(wide.map((one, n) => Math.sqrt(one * high[n]! * by)));
  const over = (n: number): number => (blocks ? Math.max(0, blocks[n]!.width * unit - wide[n]!) / 2 : 0), room = Math.min(...rows.map((row) => (row.length > 1 ? (inner.width - sum(row.map((n) => wide[n]!)) - 2 * Math.max(over(row[0]!), over(row.at(-1)!))) / (row.length - 1) : Infinity)));
  const between = gap === undefined && Number.isFinite(room) ? Math.max(plan.gap, Math.min(room, plan.gap * WIDER)) : plan.gap;
  const tops = rows.map((row) => Math.max(...row.map((n) => high[n]! * by))), below = rows.map((row) => under(blocks, row, unit)), all = sum(tops) + sum(below), rowGap = rows.length > 1 ? Math.min(usual * ROW_GAP * WIDER, (inner.height - all) / (rows.length - 1)) : 0;
  const doc = newFile({ width, height }), set: Named[] = [], lines: { readonly n: number; readonly x: number; readonly base: number }[] = [];
  const widest = Math.max(...rows.map((row) => sum(row.map((n) => wide[n]!)) + between * (row.length - 1)));
  let y = isAllCut ? height - all : (height - all - rowGap * (rows.length - 1)) * MIDDLE;
  for (const [r, row] of rows.entries()) {
    const foot = Math.round(y + tops[r]!);
    const filled = sum(row.map((n) => wide[n]!)), evened = row.length > 1 ? (widest - filled) / (row.length - 1) : between, air = gap === undefined && evened <= between * EVENED ? evened : between;
    let x = (width - filled - air * (row.length - 1)) / 2;
    for (const n of row) {
      const own = high[n]! * by;
      set[n] = stand(things[n]!, { height: own, centerX: x + wide[n]! / 2, foot: on === 'wall' ? foot - (tops[r]! - own) / 2 : foot });
      lines.push({ n, x: x + wide[n]! / 2, base: blocks ? Math.round(foot + (toLine(blocks, row) - blocks[n]!.pieces[0]!.base) * unit) : foot });
      x += wide[n]! + air;
    }
    y += tops[r]! + below[r]! + rowGap;
  }
  if (color) doc.add(fill(width, height, ground), { name: 'Ground' });
  // All shadows lie below all things: none falls on its neighbor.
  const { says, side } = isAllCut ? { says: null, side: 0 } : lightOver(set), shadows = isAllCut ? [] : set.map((one) => diesOut(shadow(one, { on, toRight: awayFrom(side, on) }), one, { width, height }, on));
  if (says) wrong.push(says);
  for (const cast of shadows) doc.add(cast, { name: cast.name, empty: true });
  for (const [n, one] of set.entries()) doc.add(one, { name: things[n]!.name ?? `Thing ${(n + 1).toString()}` });
  if (blocks && texts && type) {
    const ink: Rgb = !color || lightOf(color) > 0.3 ? [28, 27, 26] : [250, 249, 247];
    for (const { base, n, x } of lines) if (texts[n]) for (const one of type.draw(blocks[n]!, unit, x - blocks[n]!.width * unit / 2, base)) if (inkBox(one.picture)) doc.add({ ...change(one.picture, () => ink), left: one.left, top: one.top }, { name: texts[n] });
  }
  if (Math.min(...set.map((one) => Math.max(one.width, one.height))) < area * 0.05) wrong.push('Beside the largest thing the smallest one is hard to see at its true size: show it once more by itself.');
  const sizes = real ? (guessed.length ? 'mostly true to size among each other' : 'true to size among each other') : 'as large as looks even';
  const where = on === 'wall' ? 'side by side' : isAllCut ? 'side by side on the lower edge' : rows.length > 1 ? `standing in ${rows.length.toString()} rows` : 'standing on one line', withLabels = texts ? `, ${count > 1 ? 'each ' : ''}with its label` : '';
  // Unlike things of which nobody said how tall they are: a jar would stand there as tall as a boot.
  const asks = count > 1 && tall === undefined && new Set(things.map(({ name }) => wordOf(name) || '?')).size > 1 ? `How tall ${names.slice(0, -1).join(', ')} and ${names.at(-1)!} really are is not said, and side by side one sees it. Give \`tall\` with a height for each, what they told you or what such things usually measure, like tall: [${things.map(() => "'12 cm'").join(', ')}]; ask in one line only when nobody could guess it, and take tall: 'alike' when they want all equally large.` : undefined;
  if (asks) wrong.push(asks);
  return Object.assign(told(doc.draw(), { said: count > 1 ? `${count.toString()} things ${where} ${groundSaid}, ${sizes}${withLabels}.` : `${names[0]!} ${groundSaid}, with even margins${withLabels}.`, sure: Math.min(asks ? 0.4 : 1, 0.92 - wrong.length * 0.15), wrong }), { parts: { things: set, shadows }, ...(asks ? { asks } : {}) });
}
