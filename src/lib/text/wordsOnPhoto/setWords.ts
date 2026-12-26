import type { ReadableText } from '@/lib/text/readableText';
import { measureTextInkBounds } from '@/lib/text/text';
import { createTextContent, type TextAlign, type TextContent } from '@/model/Layer';

import type { Lettering, WordsArrangement, WordsPart, WordsWeight } from './arrangements';
import { balancedLines } from './balancedLines';
import { faceOverlap, groundCost, subjectOverlap, type CalmMap, type Letters, type PhotoBox } from './calmMap';
import type { Typefaces } from './typefaces';
import { inkForWords, type CutoutGround } from './wordsInk';

/** What the words are and what they stand on. */
export interface WordsOnPhoto {
  readonly copy: Readonly<Record<WordsPart, string>>;
  readonly weight: WordsWeight;
  readonly photo: { readonly width: number; readonly height: number };
  /** Null while the photo cannot be read: the words then stand in their first place, in white. */
  readonly calm: CalmMap | null;
  readonly typefaces: Typefaces;
}

/** Where a block of words hangs: a point of the photo, in shares of it, and which part of the block is there. */
export interface WordsPlace {
  readonly x: number;
  readonly y: number;
  /** 0 the block's left or top edge, 0.5 its middle, 1 its right or bottom edge. */
  readonly across: 0 | 0.5 | 1;
  readonly down: 0 | 0.5 | 1;
  /** The width the title is fitted to, as a share of the photo's, and the lines it is set on. */
  readonly width: number;
  readonly lines: number;
  /** How large the title is there, as a share of the largest that would fit that width. */
  readonly size: number;
}

/** One part of the words as a text layer will draw it. `box` runs from its capitals to its last baseline. */
export interface SetPart {
  readonly part: WordsPart;
  readonly text: TextContent;
  readonly box: PhotoBox;
  readonly readable: ReadableText | null;
}

export interface SetWords {
  /** From top to bottom. */
  readonly parts: readonly SetPart[];
  readonly box: PhotoBox;
  /** Where the block hangs: the place asked for, moved in as far as the photo needs. */
  readonly place: WordsPlace;
  /** The typefaces used, each once. */
  readonly typefaces: readonly string[];
  /** True when the words stand on see-through ground (a cut-out). */
  readonly isSeeThrough: boolean;
}

/** Room between the words and the edge of the photo, in thousandths of its short side; less for words put there by hand or made larger. */
const MARGIN = 58, LEAST_MARGIN = 24;
/** No letters smaller than this, whatever the photo's size. */
const SMALLEST = 9;
/** Letters in a title at the arrangement's full size. */
const FULL_SIZE_LETTERS = 9;
/** The most the title may take of the photo's height. */
const TITLE_HEIGHT = 0.62;
/** A title may be this much smaller where that brings it clear of things, as long as it stays this much larger than the line under it. */
const SIZES = [1, 0.8, 0.64], TITLE_LEADS = 1.6;
/** A lesser line is easiest to read at up to this many letter sizes. */
const LINE_LENGTH = 21;
/** Letters under this many thousandths of the short side are small: they need calmer ground and more contrast. */
const SMALL_LETTERS = 60;

/** A thousandth of the photo's short side, or somewhat more on a long banner: letters by its height alone would be lost on it. */
const unitOf = ({ height, width }: WordsOnPhoto['photo']) => {
  const short = Math.min(width, height), long = Math.max(width, height);
  return short * Math.sqrt(Math.max(1, Math.min(4, long / short / 1.6))) / 1000;
};
const wordsOf = (copy: string) => copy.trim().split(/\s+/u).filter(Boolean);
const RTL = /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/u;
/** Cursive Arabic letters break apart if Canvas 2D adds letter-spacing between them. */
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u;
const isRtlCopy = ({ small, second, title }: WordsOnPhoto['copy']) => RTL.test(`${title} ${second} ${small}`);
const alignFor = (arrangement: WordsArrangement, words: WordsOnPhoto): TextAlign => (arrangement.align === 'left' && isRtlCopy(words.copy) ? 'right' : arrangement.align);
const graphemeCount = (text: string): number => {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    let count = 0;
    for (const _ of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) count += 1;
    return count;
  }
  return [...text].length;
};

/** Where the ink of a text at 0, 0 lies: the edges of all its lines and of each, the top of its capitals and its last baseline. */
interface Ink {
  readonly left: number; readonly right: number; readonly bottom: number; readonly cap: number; readonly base: number;
  readonly lines: readonly { readonly left: number; readonly right: number }[];
}

/** Ink measured once at this letter size: typefaces have the same shape at every size. */
const RULER = 200;
const inks = new Map<string, Ink>();

function inkAtRuler(text: TextContent): Ink {
  const key = [text.content, text.fontFamily, text.fontWeight, text.italic, text.caps, text.letterSpacing, text.lineHeight, text.align].join('|');
  const known = inks.get(key);
  if (known) return known;
  const capital = measureTextInkBounds({ ...text, content: 'H' }, 0);
  const cap = capital?.top ?? RULER * 0.2, foot = capital?.bottom ?? RULER * 0.92;
  const lines = text.content.split('\n').map((content) => {
    // Without a canvas to measure on, letters of an even width.
    const wide = Math.max(1, graphemeCount(content)) * (RULER * 0.54 + text.letterSpacing);
    const left = text.align === 'center' ? -wide / 2 : text.align === 'right' ? -wide : 0;
    return measureTextInkBounds({ ...text, content }, 0) ?? { left, right: left + wide, top: cap, bottom: foot };
  });
  const down = (lines.length - 1) * RULER * text.lineHeight;
  const topCap = Math.min(cap, lines[0]!.top ?? cap);
  const ink = { cap: topCap, base: foot + down, bottom: Math.max(foot, lines.at(-1)!.bottom) + down, left: Math.min(...lines.map(({ left }) => left)), right: Math.max(...lines.map(({ right }) => right)), lines };
  if (inks.size > 800) inks.clear();
  inks.set(key, ink);
  return ink;
}

function inkOf(text: TextContent): Ink {
  const size = text.fontSize / RULER;
  const { base, bottom, cap, left, lines, right } = inkAtRuler({ ...text, fontSize: RULER, letterSpacing: Math.round(text.letterSpacing / size * 5) / 5 });
  return { base: base * size, bottom: bottom * size, cap: cap * size, left: left * size, right: right * size, lines: lines.map((line) => ({ left: line.left * size, right: line.right * size })) };
}

const widthOf = (text: TextContent) => { const { left, right } = inkOf(text); return right - left; };

/** A part of the words at one size, not placed yet. */
function lettered(content: string, lettering: Lettering, size: number, align: TextAlign, { photo, typefaces, weight }: WordsOnPhoto): TextContent {
  const fontWeight = lettering.weight[weight];
  const fontSize = Math.max(SMALLEST, Math.round(size));
  const tracking = ARABIC.test(content) ? 0 : lettering.tracking;
  return {
    ...createTextContent(photo.width, photo.height), align, content, fontSize, fontWeight,
    bold: fontWeight >= 600, caps: lettering.caps ? 'all' : 'none', color: '#ffffff', fontFamily: typefaces[lettering.typeface].family,
    italic: lettering.italic ?? false, letterSpacing: Math.round(fontSize * tracking * 10) / 10, lineHeight: lettering.lineHeight, x: 0, y: 0,
  };
}

interface TitleBreak { readonly lines: readonly string[]; /** Its width in letter sizes. */ readonly wide: number }

/** Every way the title may be broken: on one line, on two, and so on. */
function titleBreaks({ lettering, maxLines }: WordsArrangement, words: WordsOnPhoto): TitleBreak[] {
  const title = wordsOf(words.copy.title);
  const ruler = 100;
  const wideAt = (line: string) => Math.max(0.01, widthOf(lettered(line, lettering.title, ruler, 'left', words)) / ruler);
  const limit = words.photo.height > words.photo.width * 1.2 ? Math.max(maxLines, 3) : maxLines;
  // The widest line decides how large the title can be, so its lines come out as even as they can.
  return Array.from({ length: limit }, (_, index) => balancedLines(title, index + 1, wideAt, 6))
    .flatMap((lines) => (lines ? [{ lines, wide: Math.max(...lines.map(wideAt)) }] : []));
}

/** The title's letter size: as large as its length, the arrangement and the room let it be. */
function titleSize(
  arrangement: WordsArrangement,
  { lines, wide }: TitleBreak,
  room: number,
  words: WordsOnPhoto,
  asLineRow = arrangement.shape === 'line' && alignFor(arrangement, words) !== 'right' && room * 0.5 >= 120 * unitOf(words.photo),
): number {
  const { fade, lettering, size } = arrangement;
  const { photo } = words;
  const letters = Math.max(1, graphemeCount(lines.join(' ')));
  const most = size.title * unitOf(photo) * Math.min(1, (FULL_SIZE_LETTERS / letters) ** fade);
  return Math.min(most, Math.max(1, room) * (asLineRow ? 0.42 : 1) / wide, photo.height * TITLE_HEIGHT / (lines.length * lettering.title.lineHeight));
}

/** The ways to break the title that suit a room of this width, and its largest size on each. One that makes it far smaller than another does is left out. */
function breaksIn(room: number, arrangement: WordsArrangement, breaks: readonly TitleBreak[], words: WordsOnPhoto): { readonly broken: TitleBreak; readonly largest: number }[] {
  const sized = breaks.map((broken) => ({ broken, largest: titleSize(arrangement, broken, room, words) }));
  const most = Math.max(...sized.map(({ largest }) => largest));
  return sized.filter(({ largest }) => largest >= most * 0.4);
}

/** A lesser part on as few even lines as fit the room, smaller only if one long word asks for it. */
function lesserText(part: 'second' | 'small', { lettering, size }: WordsArrangement, room: number, align: TextAlign, scale: number, words: WordsOnPhoto): TextContent | null {
  const copy = wordsOf(words.copy[part]);
  if (copy.length === 0) return null;
  const safeRoom = Math.max(1, room);
  const letters = size[part] * unitOf(words.photo) * scale;
  const wide = (line: string) => Math.max(0.01, widthOf(lettered(line, lettering[part], letters, 'left', words)));
  let lines = [copy.join(' ')];
  for (let count = 1; count <= 6; count += 1) {
    lines = balancedLines(copy, count, wide, 2) ?? lines;
    if (Math.max(...lines.map(wide)) <= Math.min(safeRoom, letters * LINE_LENGTH)) break;
  }
  return lettered(lines.join('\n'), lettering[part], letters * Math.min(1, safeRoom / Math.max(...lines.map(wide))), align, words);
}

/** A text in its block: `edge` is where its left, middle or right is, by its alignment; `cap` the top of its capitals. */
interface Placed { readonly part: WordsPart; readonly text: TextContent; readonly edge: number; readonly cap: number }
interface Block { readonly placed: readonly Placed[]; readonly width: number; readonly height: number }

const baseline = ({ cap, text }: Placed) => { const ink = inkOf(text); return cap + ink.base - ink.cap; };

/** One under the other. Gaps run from a baseline to the capitals under it: that is what the eye sees. */
function stacked(parts: readonly Omit<Placed, 'cap'>[], gapUnder: (upper: WordsPart, lower: WordsPart) => number): Placed[] {
  const placed: Placed[] = [];
  for (const next of parts) {
    const above = placed.at(-1);
    if (!above) { placed.push({ ...next, cap: 0 }); continue; }
    const gap = gapUnder(above.part, next.part);
    const ink = inkOf(above.text);
    // Letters that hang below the line leave at least half of the gap free.
    placed.push({ ...next, cap: Math.max(baseline(above) + gap, above.cap + ink.bottom - ink.cap + gap * 0.5) });
  }
  return placed;
}

/** Side by side on one baseline: their first lines at the top of the photo, their last ones at its foot. */
function inRow(parts: readonly Omit<Placed, 'cap'>[], isLow: boolean): Placed[] {
  const drop = ({ text }: Omit<Placed, 'cap'>) => {
    const ink = inkOf(text);
    return ink.base - ink.cap - (isLow ? 0 : (text.content.split('\n').length - 1) * text.fontSize * text.lineHeight);
  };
  const base = Math.max(0, ...parts.map(drop));
  return parts.map((part) => ({ ...part, cap: base - drop(part) }));
}

interface Setting {
  readonly broken: TitleBreak | null;
  readonly room: number;
  readonly isLow: boolean;
  /** Of the title alone, and of everything. */
  readonly size: number;
  readonly scale: number;
}

function blockOf(arrangement: WordsArrangement, { broken, isLow, room, scale, size }: Setting, words: WordsOnPhoto): Block | null {
  const { photo } = words;
  const units = unitOf(photo) * scale;
  const widest = Math.max(1, photo.width - LEAST_MARGIN * 2 * unitOf(photo));
  const align = alignFor(arrangement, words);
  const isLine = arrangement.shape === 'line';
  const canRow = isLine && align !== 'right';
  const lineSmall = broken && canRow ? lesserText('small', arrangement, Math.min(room, room * 0.24), 'right', scale, words) : null;
  const lineSecondRoom = room * 0.5 - (lineSmall ? widthOf(lineSmall) + 40 * units : 0);
  const useLineRow = Boolean(broken && canRow && lineSecondRoom >= 120 * units);
  // Along one line the words keep to its ends however large they are; stacked, they stay inside their calm room.
  const wide = useLineRow ? room : Math.min(widest, room * Math.min(scale, 1.35));
  const letters = broken ? Math.min(titleSize(arrangement, broken, room, words, useLineRow) * size * scale, wide * (useLineRow ? 0.5 : 1) / broken.wide, photo.height * 0.86 / (broken.lines.length * arrangement.lettering.title.lineHeight)) : 0;
  const title = broken ? lettered(broken.lines.join('\n'), arrangement.lettering.title, letters, align, words) : null;
  const gapUnder = (upper: WordsPart, lower: WordsPart) => (upper === 'title' || lower === 'title' ? 25 * units + letters * 0.07 : 24 * units);
  const lesser = (part: 'second' | 'small', within: number, partAlign: TextAlign = align) => lesserText(part, arrangement, Math.min(wide, within), partAlign, scale, words);
  const some = (part: WordsPart, text: TextContent | null, edge = 0) => (text ? [{ part, text, edge }] : []);
  const titleWidth = title ? widthOf(title) : 0;
  // The row under a cover title wants a wide title, and a small line that stays on one line in its corner.
  const cornerAlign: TextAlign = align === 'right' ? 'left' : 'right';
  const corner = title && arrangement.shape === 'cover' && titleWidth >= 520 * units ? lesser('small', titleWidth * 0.34, cornerAlign) : null;
  const hasRow = arrangement.shape === 'cover' && titleWidth >= 520 * units && !corner?.content.includes('\n');

  let placed: Placed[];
  if (title && useLineRow) {
    const second = lesser('second', lineSecondRoom);
    placed = inRow([...some('title', title), ...some('second', second, wide * 0.5), ...some('small', lineSmall, wide)], isLow);
  } else if (title && hasRow) {
    const secondEdge = align === 'right' ? titleWidth : 0;
    const cornerEdge = align === 'right' ? 0 : titleWidth;
    const row = inRow([...some('second', lesser('second', titleWidth * 0.62), secondEdge), ...some('small', corner, cornerEdge)], isLow);
    const ink = inkOf(title);
    const foot = row.length > 0 ? Math.max(...row.map(baseline)) : 0;
    // The title is nearest to the edge of the photo it hangs from.
    const [cap, lower] = isLow && row.length > 0 ? [foot + gapUnder('second', 'title'), 0]
      : [0, Math.max(ink.base - ink.cap + gapUnder('title', 'second'), ink.bottom - ink.cap + 14 * units)];
    placed = [{ part: 'title', text: title, edge: secondEdge, cap }, ...row.map((part) => ({ ...part, cap: part.cap + lower }))];
  } else {
    // Not wider than the title, unless that is very narrow.
    const second = some('second', lesser('second', title ? Math.max(titleWidth, 350 * units) : wide));
    const small = some('small', lesser('small', wide));
    placed = stacked(arrangement.smallFirst ? [...small, ...some('title', title), ...second] : [...some('title', title), ...second, ...small], gapUnder);
  }
  if (placed.length === 0) return null;
  const width = useLineRow ? wide : Math.max(...placed.map(({ text }) => widthOf(text)));
  const height = Math.max(...placed.map((part) => { const ink = inkOf(part.text); return Math.max(baseline(part), part.cap + ink.bottom - ink.cap); }));
  return {
    width, height,
    placed: align === 'center'
      ? placed.map((part) => ({ ...part, edge: width / 2 }))
      : align === 'right' && !hasRow
        ? placed.map((part) => ({ ...part, edge: width }))
        : placed,
  };
}

interface PartOnPhoto extends Letters { readonly part: WordsPart; readonly text: TextContent }

/** The block's texts on the photo, its top left corner there. The ink is what lines up: a large round letter would otherwise seem to stand further in than the small ones over it. */
function onPhoto({ placed }: Block, left: number, top: number, { photo }: WordsOnPhoto): PartOnPhoto[] {
  return placed.map(({ cap, edge, part, text }) => {
    const ink = inkOf(text);
    const x = Math.round(left + edge - (text.align === 'center' ? (ink.left + ink.right) / 2 : text.align === 'right' ? ink.right : ink.left));
    const y = Math.round(top + cap - ink.cap);
    const next = text.fontSize * text.lineHeight;
    const tall = ink.base - ink.cap - (ink.lines.length - 1) * next;
    return {
      part, text: { ...text, x, y }, isSmall: text.fontSize < SMALL_LETTERS * unitOf(photo),
      lines: ink.lines.map((line, index) => ({ x: x + line.left, y: y + ink.cap + index * next, w: line.right - line.left, h: tall })),
    };
  });
}

function around(boxes: readonly PhotoBox[]): PhotoBox {
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y };
}

/**
 * The place for these words in this arrangement: the calmest of its own places, off people and off the main thing, where
 * the title can still be large and reads without a strong shade. Null without any words.
 */
export function findWordsPlace(arrangement: WordsArrangement, words: WordsOnPhoto): WordsPlace | null {
  const { calm, photo } = words;
  const margin = MARGIN * unitOf(photo);
  const breaks = titleBreaks(arrangement, words);
  const candidates = arrangement.strips.flatMap(([from, to], order) => {
    // An upright photo gives its words more of its width; a strip that is nearly all of it is no side any more.
    const share = Math.min(1, (to - from) * (photo.height > photo.width ? 1.55 : 1));
    const start = from === 0 || share > 0.85 ? 0 : to === 1 ? 1 - share : (1 - share) / 2;
    const left = Math.max(margin, start * photo.width), right = Math.min(photo.width - margin, (start + share) * photo.width);
    const align = alignFor(arrangement, words);
    const across = align === 'center' ? 0.5 : align === 'right' ? (start > 0 || share > 0.85 ? 1 : 0) : start > 0 ? 1 : 0;
    const room = Math.max(1, right - left);
    return (breaks.length > 0 ? breaksIn(room, arrangement, breaks, words) : [{ broken: null, largest: 0 }]).flatMap(({ broken, largest }) => {
      const lines = broken?.lines.length ?? 1;
      const sizes = SIZES.filter((size) => size === 1 || largest * size >= arrangement.size.second * TITLE_LEADS * unitOf(photo));
      return sizes.flatMap((size) => {
        const worth = broken ? largest * size * (1 - arrangement.lineCost * (lines - 1)) : 1;
        const [high, low] = [false, true].map((isLow) => blockOf(arrangement, { broken, isLow, room, scale: 1, size }, words));
        return arrangement.heights.flatMap((height, rank) => {
          const down = height < 0.34 ? 0 : height > 0.66 ? 1 : 0.5;
          const block = down === 1 ? low : high;
          if (!block) return [];
          const x = left + across * (room - block.width);
          const y = margin + height * Math.max(0, photo.height - margin * 2 - block.height);
          const place: WordsPlace = { across, down, lines, size, width: room / photo.width, x: (x + across * block.width) / photo.width, y: (y + down * block.height) / photo.height };
          return [{ parts: onPhoto(block, x, y, words), place, worth, cost: order * arrangement.stripCost + rank * 0.03 }];
        });
      });
    });
  });
  if (candidates.length === 0) return null;
  const best = Math.max(...candidates.map(({ worth }) => worth));
  const judged = candidates.map(({ cost, parts, place, worth }) => ({ parts, place, cost: cost + (calm ? groundCost(calm, parts) : 0) + 0.65 * (1 - worth / best) }))
    .sort((one, other) => one.cost - other.cost);
  if (!calm) return judged[0]!.place;
  // The color is worked out only for the few best places: a strong shade is worth a step to calmer ground.
  return judged.slice(0, 6).map(({ cost, parts, place }) => ({ place, cost: cost + inkForWords(calm, parts, null).veil * 0.9 }))
    .reduce((one, other) => (other.cost < one.cost ? other : one)).place;
}

/** Re-anchors a moved block to the edge or middle where its center now sits, without moving it on screen. */
export function reanchorPlace(
  place: WordsPlace,
  box: PhotoBox,
  photo: { readonly width: number; readonly height: number },
  align: TextAlign,
): WordsPlace {
  const cx = (box.x + box.w / 2) / photo.width;
  const cy = (box.y + box.h / 2) / photo.height;
  const across: 0 | 0.5 | 1 = align === 'center' ? 0.5 : cx < 0.34 ? 0 : cx > 0.66 ? 1 : 0.5;
  const down: 0 | 0.5 | 1 = cy < 0.34 ? 0 : cy > 0.66 ? 1 : 0.5;
  return { ...place, across, down, x: (box.x + across * box.w) / photo.width, y: (box.y + down * box.h) / photo.height };
}

/**
 * The words set at a place. `scale` 1 is the arrangement's own size; the block grows from the point it hangs on and
 * stays on the photo (and clear of faces and main subjects when placed automatically). `color` null leaves the color to the photo.
 */
export function setWords(
  arrangement: WordsArrangement,
  words: WordsOnPhoto,
  place: WordsPlace,
  scale = 1,
  color: string | null = null,
  cutoutGround: CutoutGround = 'light',
  keepClearOfFaces = false,
): SetWords | null {
  const { calm, photo, typefaces } = words;
  const room = Math.max(1, place.width * photo.width);
  const ways = breaksIn(room, arrangement, titleBreaks(arrangement, words), words);
  // As many lines as were found for the place. A title typed since then may need others.
  const way = ways.find(({ broken }) => broken.lines.length === place.lines) ?? ways.sort((one, other) => other.largest - one.largest)[0];
  const broken = way?.broken ?? null;
  const margin = LEAST_MARGIN * unitOf(photo);
  const widest = Math.max(1, photo.width - margin * 2), tallest = Math.max(1, photo.height - margin * 2);
  const within = (at: number, size: number, whole: number) => Math.max(margin, Math.min(Math.max(margin, whole - margin - size), at));
  const buildAt = (useScale: number) => {
    const made = blockOf(arrangement, { broken, isLow: place.down === 1, room, scale: useScale, size: place.size }, words);
    if (!made) return null;
    const left = within(place.x * photo.width - place.across * made.width, made.width, photo.width);
    const top = within(place.y * photo.height - place.down * made.height, made.height, photo.height);
    return { block: made, left, top, parts: onPhoto(made, left, top, words) };
  };
  let built = buildAt(scale);
  if (!built) return null;
  // Never run off the photo when made larger.
  let fittedScale = scale;
  if (built.block.width > widest || built.block.height > tallest) {
    const fit = Math.min(1, widest / built.block.width, tallest / built.block.height);
    fittedScale = Math.max(0.2, scale * fit * 0.98);
    built = buildAt(fittedScale) ?? built;
  }
  const fitsPhoto = (candidate: NonNullable<ReturnType<typeof buildAt>>) => candidate.block.width <= widest && candidate.block.height <= tallest;
  // When enlarged from an automatic place, stop before growing over a face or main subject that was clear at 100%.
  if (keepClearOfFaces && fittedScale > 1 && calm) {
    const base = buildAt(1);
    if (base && fitsPhoto(base)) {
      const baseFace = faceOverlap(calm, base.parts);
      const baseSubject = subjectOverlap(calm, base.parts);
      const maxSubject = Math.max(0.05, baseSubject + 0.03);
      const isClear = (candidate: NonNullable<ReturnType<typeof buildAt>>) =>
        fitsPhoto(candidate)
        && (baseFace > 0.01 || faceOverlap(calm, candidate.parts) <= 0.01)
        && subjectOverlap(calm, candidate.parts) <= maxSubject;
      if (!isClear(built)) {
        let lo = 1, hi = fittedScale;
        let best = base;
        for (let step = 0; step < 6; step += 1) {
          const mid = (lo + hi) / 2;
          const next = buildAt(mid);
          if (next && isClear(next)) { lo = mid; best = next; } else hi = mid;
        }
        built = best;
      }
    }
  }
  const { block, left, parts, top } = built;
  const ink = calm ? inkForWords(calm, parts, color, cutoutGround) : { color: color ?? '#ffffff', shades: parts.map(() => null), isSeeThrough: false };
  return {
    box: around(parts.flatMap(({ lines }) => lines)),
    place: { ...place, x: (left + place.across * block.width) / photo.width, y: (top + place.down * block.height) / photo.height },
    parts: parts.map(({ lines, part, text }, index) => ({ part, text: { ...text, color: ink.color }, box: around(lines), readable: ink.shades[index]! })).sort((one, other) => one.box.y - other.box.y),
    typefaces: [...new Set(parts.map(({ part }) => typefaces[arrangement.lettering[part].typeface].name))],
    isSeeThrough: ink.isSeeThrough,
  };
}
