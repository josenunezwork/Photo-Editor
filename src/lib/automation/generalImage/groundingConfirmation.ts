import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import type {
  GroundingCandidate,
  GroundingBrightnessModifier,
  GroundingColourName,
  GroundingColourEvidence,
  MatteExpr,
  MatteGroundingConfirmation,
  MatteGroundingContext,
  NormRect,
  PartAtlas,
  PartAtlasPartMeta,
  PartGridCell,
  PartGridIndex,
  PartId,
  PartRef,
  Rgb,
  Raster,
  PixelRect,
} from './layerProgramTypes';

const COLOURS = ['red', 'orange', 'yellow', 'tan', 'brown', 'green', 'teal', 'blue', 'navy',
  'purple', 'pink', 'white', 'black', 'gray'] as const;
const COLOUR_TERMS = [...COLOURS, 'grey', 'beige'].join('|');
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const ORDINAL = `(?:${ORDINALS.join('|')}|[1-9]\\d?(?:st|nd|rd|th)|last)`;
const TARGET = '(?:(?:door|drawer|cabinet) handles?|mailbox doors?|locker doors?|doors?|lockers?|mailboxes?|compartments?|panes?|drawers?|panels?|bench(?:es)?|cubb(?:y|ies)|bins?|stickers?|badges?|logos?|labels?|handles?|locks?|knobs?|marks?|signs?|products?|people|persons?)';
const MODIFIER = `(?:${ORDINAL}|${COLOUR_TERMS}|leftmost|rightmost|topmost|bottommost|left|right|top|bottom|upper|lower|middle|cent(?:er|re)|largest|biggest|smallest|large|small|dark|light|bright|both|one|two|three|four|five|[1-9]\\d?)`;
const MARK_TARGET = '(?:overlay|promo(?:tional)?) texts?|price tags?|(?:engraved|etched|embossed|printed|serial) (?:numbers?|digits?)|watermarks?|captions?|texts?|lettering|words?|letters?|overlays?|tags?|numbers?|digits?|decals?|stamps?|emblems?|engravings?|blemish(?:es)?|smudges?|specks?';
function targetPhrase(target: string): RegExp {
  return new RegExp(`\\b((?:${MODIFIER}[- ]+)*)(${target})\\b([^.!?;,]*)`, 'i');
}
const TARGET_PHRASE = targetPhrase(TARGET);
const MARK_TARGET_PHRASE = targetPhrase(`(?:${MARK_TARGET}|${TARGET})`);

export function groundingNoun(label: string, target = TARGET_PHRASE): string | null {
  const noun = target.exec(label)?.[2]?.toLowerCase();
  if (!noun) return null;
  if (noun.endsWith(' handles') || noun.endsWith(' handle')) return 'handle';
  if (noun.endsWith(' doors') || noun.endsWith(' door')) return 'door';
  if (/^(?:overlay|promo(?:tional)?) texts?$/.test(noun)) return 'text';
  if (/^price tags?$/.test(noun)) return 'tag';
  if (/^(?:engraved|etched|embossed|printed|serial) (?:numbers?|digits?)$/.test(noun)) return noun.split(' ')[1]!.replace(/s$/, '');
  if (noun === 'people' || noun === 'persons') return 'person';
  if (noun === 'cubbies') return 'cubby';
  if (noun === 'mailboxes') return 'mailbox';
  if (noun === 'benches') return 'bench';
  return noun.replace(/s$/, '');
}

function ordinal(token: string | undefined): number | null {
  if (!token) return null;
  if (token === 'last') return -1;
  return /^\d/.test(token) ? Number.parseInt(token, 10) : ORDINALS.indexOf(token) + 1;
}

function axisIndex(text: string, axis: string, start: string, end: string): number | null {
  const explicit = new RegExp(`\\b(?:${axis})\\s+#?([1-9]\\d?)\\b`).exec(text);
  if (explicit) return Number(explicit[1]);
  const named = new RegExp(`\\b(${ORDINAL}|${start}|${end})\\s+(?:${axis})(?:\\s+from\\s+(?:the\\s+)?(${end}))?\\b`).exec(text);
  if (!named) return null;
  if (new RegExp(`^(?:${start})$`).test(named[1]!)) return 1;
  if (new RegExp(`^(?:${end})$`).test(named[1]!)) return -1;
  return ordinal(named[1])! * (named[2] ? -1 : 1);
}

function measureRequest(text: string, noun: string | null, target: RegExp) {
  // A request may name several parts. Only use one unambiguous mention of this noun.
  const clauses = text.toLowerCase().split(/\b(?:and|while|but|except|keeping|preserving|without|leaving)\b|[.!?;,]/);
  const mentions = clauses.map(clause => target.exec(clause))
    .filter(match => match && groundingNoun(match[2]!, target) === noun);
  if (mentions.length !== 1) return null;
  const match = mentions[0]!;
  const prefix = match[1]!.trim();
  const tail = match[3]!.split(/\b(?:to|into|with|instead)\b/)[0]!;
  const row = axisIndex(tail, 'row|tier', 'top|upper', 'bottom|lower');
  const col = axisIndex(tail, 'column|col', 'left', 'right');
  const item = ordinal(new RegExp(`\\b(${ORDINAL})\\b`).exec(prefix)?.[1]);
  const direction = /\bfrom\s+(?:the\s+)?(left|right|top|bottom)\b/.exec(tail)?.[1];
  const numbered = /^(?:\s+)(?:#|number\s+)([1-9]\d?)\b/.exec(tail);
  const colourToken = new RegExp(`\\b(${COLOUR_TERMS})\\b`).exec(prefix)?.[1];
  const colour = (colourToken === 'grey' ? 'gray' : colourToken === 'beige' ? 'tan' : colourToken) as GroundingColourName | undefined;
  const brightness = /\b(dark|light|bright)\b/.exec(prefix)?.[1] as GroundingBrightnessModifier | undefined;
  const quantity = /\b(both|one|two|three|four|five|[1-9]\d?)\b/.exec(prefix)?.[1];
  const count = quantity ? ({ both: 2, one: 1, two: 2, three: 3, four: 4, five: 5 }[quantity] ?? Number(quantity)) : null;
  const horizontal = /\bleft(?:most)?\b/.test(prefix) ? -1 : /\bright(?:most)?\b/.test(prefix) ? 1 : 0;
  const vertical = /\b(?:top(?:most)?|upper)\b/.test(prefix) ? -1 : /\b(?:bottom(?:most)?|lower)\b/.test(prefix) ? 1 : 0;
  const size = /\b(?:largest|biggest)\b/.test(prefix) ? 'largest' : /\bsmallest\b/.test(prefix) ? 'smallest'
    : /\blarge\b/.test(prefix) ? 'large' : /\bsmall\b/.test(prefix) ? 'small' : null;
  return { row, col, item, direction, single: match[2]!.toLowerCase() === noun, pick: numbered ? Number(numbered[1]) : null, colour, brightness,
    count, horizontal, vertical, size, center: /\b(?:middle|cent(?:er|re))\b/.test(prefix) };
}

export function parseGroundingAttributes(input: { noun: string; intent?: string; goal?: string; includeMarkNouns?: true }) {
  const target = input.includeMarkNouns ? MARK_TARGET_PHRASE : TARGET_PHRASE;
  const noun = groundingNoun(input.noun, target);
  const sources = [input.noun, input.intent, input.goal].flatMap(text => {
    const request = text && noun ? measureRequest(text, noun, target) : null;
    return request ? [request] : [];
  });
  return {
    noun,
    ...sources.find(request => request.row || request.col || request.item || request.pick || request.colour
      || request.count || request.horizontal || request.vertical || request.size || request.center),
  };
}

type Attributes = ReturnType<typeof parseGroundingAttributes>;

const SIMPLE_MARK_PHRASE = new RegExp(`^(?:(?:please\\s+)?(?:remove|erase|delete|find)\\s+)?(?:the\\s+)?((?:${MODIFIER}[- ]+)*)(${MARK_TARGET}|${TARGET})[.!?]?$`, 'i');
const SINGULAR_MARK = /\b(?:watermark|caption|badge|sticker|decal|logo|label|tag|emblem|stamp|seal|mark|blemish|smudge|speck|number|digit|engraving|letter|word)$/i;

/** Alternate prompts require attributes from the user's goal that the ordinary measure can confirm in full. */
export function parseExtraMarkAttributes(input: { noun: string; intent?: string; goal?: string }): Attributes | null {
  const goalTarget = input.goal?.trim().match(SIMPLE_MARK_PHRASE)?.[2];
  if (!goalTarget) return null;
  const sameTarget = (target: string) => target.toLowerCase().replace(/s$/, '') === goalTarget.toLowerCase().replace(/s$/, '');
  let attributes: Attributes | null = null;
  for (const text of [input.goal, input.noun, input.intent]) {
    if (!text?.trim()) continue;
    const phrase = SIMPLE_MARK_PHRASE.exec(text.trim());
    if (!phrase || !sameTarget(phrase[2]!)) return null;
    if (!phrase[1]!.trim()) {
      if (text === input.goal) return null;
      continue;
    }
    const measured = parseGroundingAttributes({ noun: text, includeMarkNouns: true });
    if (!hasGroundingAttributes(measured) || (measured.brightness && !measured.colour)) return null;
    const positions = [measured.horizontal, measured.vertical, measured.center, measured.item].filter(Boolean);
    if (positions.length > 1) return null;
    // The measure reads one value per attribute. Repeated modifiers can hide a conflicting value.
    const expected = [measured.colour, measured.brightness, measured.count, measured.size, ...positions].filter(Boolean);
    if (phrase[1]!.trim().split(/[-\s]+/).length !== expected.length) return null;
    if (attributes && JSON.stringify(attributes) !== JSON.stringify(measured)) return null;
    attributes = measured;
  }
  if (attributes && !attributes.count && SINGULAR_MARK.test(goalTarget)) return { ...attributes, count: 1 };
  return attributes;
}

export function hasGroundingAttributes(attributes: Attributes): boolean {
  return Boolean(attributes.row || attributes.col || attributes.item || attributes.pick || attributes.colour
    || attributes.count || attributes.horizontal || attributes.vertical || attributes.size || attributes.center);
}

function rgbToHsv(rgb: Rgb): { readonly h: number; readonly s: number; readonly v: number; readonly chroma: number; readonly luma: number } {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  const s = max > 0 ? chroma / max : 0;
  const v = max / 255;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  let h = 0;
  if (chroma > 0) {
    if (max === r) h = 60 * (((g - b) / chroma) % 6);
    else if (max === g) h = 60 * ((b - r) / chroma + 2);
    else h = 60 * ((r - g) / chroma + 4);
    if (h < 0) h += 360;
  }
  return { h, s, v, chroma, luma };
}

function hueDistanceDeg(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Measures how closely an observed sRGB colour matches a stated colour name in `[0, 1]`. */
export function colourMatchScore(
  target: GroundingColourName,
  brightness: GroundingBrightnessModifier | null,
  rgb: Rgb,
): number {
  const { h, s, chroma, luma } = rgbToHsv(rgb);
  const isLowChroma = chroma <= 24 || s <= 0.14;
  let score = 0;

  switch (target) {
    case 'white':
      score = luma >= 205 && chroma <= 28 ? 1 : luma >= 180 && chroma <= 36 ? 0.6 : 0;
      break;
    case 'black':
      score = luma <= 55 && chroma <= 28 ? 1 : luma <= 82 && chroma <= 34 ? 0.55 : 0;
      break;
    case 'gray':
      score = isLowChroma && luma > 48 && luma < 220
        ? 1
        : chroma <= 36 && s <= 0.2 && luma > 40 && luma < 230
          ? 0.55
          : 0;
      break;
    case 'tan': {
      const warmHue = hueDistanceDeg(h, 36) <= 22;
      if (warmHue && luma >= 120 && luma <= 235 && chroma >= 12 && s <= 0.55) {
        score = 1 - Math.min(0.4, hueDistanceDeg(h, 36) / 55);
      } else if (warmHue && luma >= 95 && luma <= 240 && chroma >= 10 && s <= 0.65) {
        score = 0.5;
      }
      break;
    }
    case 'brown': {
      const warmHue = hueDistanceDeg(h, 28) <= 24;
      if (warmHue && luma >= 25 && luma <= 145 && chroma >= 14) {
        score = 1 - Math.min(0.4, hueDistanceDeg(h, 28) / 60);
      } else if (warmHue && luma <= 165 && chroma >= 10) {
        score = 0.45;
      }
      break;
    }
    case 'red': {
      const dist = hueDistanceDeg(h, 0);
      if (dist <= 18 && chroma >= 30 && s >= 0.25 && !(luma >= 185 && s < 0.42)) {
        score = 1 - dist / 45;
      } else if (dist <= 26 && chroma >= 22 && s >= 0.2) {
        score = 0.5;
      }
      break;
    }
    case 'orange': {
      const dist = hueDistanceDeg(h, 28);
      if (dist <= 16 && chroma >= 42 && s >= 0.4 && luma >= 85) {
        score = 1 - dist / 40;
      } else if (dist <= 22 && chroma >= 32 && s >= 0.32 && luma >= 75) {
        score = 0.5;
      }
      break;
    }
    case 'yellow': {
      const dist = hueDistanceDeg(h, 55);
      if (dist <= 18 && chroma >= 35 && s >= 0.28 && luma >= 125) {
        score = 1 - dist / 45;
      } else if (dist <= 26 && chroma >= 24 && s >= 0.2 && luma >= 110) {
        score = 0.5;
      }
      break;
    }
    case 'green': {
      const dist = hueDistanceDeg(h, 120);
      if (dist <= 42 && chroma >= 20 && s >= 0.16) {
        score = 1 - Math.min(0.45, dist / 95);
      } else if (dist <= 52 && chroma >= 14 && s >= 0.12) {
        score = 0.45;
      }
      break;
    }
    case 'teal': {
      const dist = hueDistanceDeg(h, 180);
      if (dist <= 24 && chroma >= 20 && s >= 0.16) {
        score = 1 - dist / 55;
      } else if (dist <= 32 && chroma >= 14 && s >= 0.12) {
        score = 0.45;
      }
      break;
    }
    case 'blue': {
      const dist = hueDistanceDeg(h, 222);
      if (dist <= 34 && chroma >= 18 && s >= 0.14) {
        score = 1 - Math.min(0.4, dist / 85);
      } else if (dist <= 44 && chroma >= 12 && s >= 0.1) {
        score = 0.45;
      }
      break;
    }
    case 'navy': {
      const dist = hueDistanceDeg(h, 222);
      if (dist <= 34 && chroma >= 16 && s >= 0.16 && luma <= 120) {
        score = 1 - Math.min(0.35, dist / 85);
      } else if (dist <= 40 && chroma >= 14 && luma <= 145) {
        score = 0.5;
      }
      break;
    }
    case 'purple': {
      const dist = hueDistanceDeg(h, 282);
      if (dist <= 28 && chroma >= 20 && s >= 0.16) {
        score = 1 - dist / 65;
      } else if (dist <= 36 && chroma >= 14 && s >= 0.12) {
        score = 0.45;
      }
      break;
    }
    case 'pink': {
      const dist = hueDistanceDeg(h, 332);
      const isLightRed = hueDistanceDeg(h, 0) <= 18 && luma >= 165 && chroma >= 24 && s < 0.55;
      if ((dist <= 24 && chroma >= 22 && s >= 0.15) || isLightRed) {
        score = 0.9;
      } else if (dist <= 32 && chroma >= 16) {
        score = 0.5;
      }
      break;
    }
  }

  if (score > 0 && brightness !== null) {
    if (brightness === 'dark' && luma > 145) score *= 0.4;
    else if (brightness === 'light' && luma < 115) score *= 0.4;
    else if (brightness === 'bright' && (luma < 110 || chroma < 28)) score *= 0.55;
  }
  return Math.max(0, Math.min(1, Math.round(score * 1000) / 1000));
}

// The two margins leave weak colour matches and illumination changes open for visual review.
const COLOUR_MATCH = 0.6;
const COLOUR_CONTRADICTION = 0.25;
const MIN_COLOUR_SAMPLES = 32;
const STRONG_COLOUR_FRACTION = 0.85;

/** Samples the opaque interior; a mean RGB alone cannot disprove colour on a mixed or shaded surface. */
export function measureGroundingColour(
  source: Raster,
  alpha: Uint8Array,
  box: PixelRect,
  colour: GroundingColourName,
  brightness: GroundingBrightnessModifier | undefined,
  dominantRgb: Rgb,
  smallMark = false,
): GroundingColourEvidence {
  const step = Math.max(1, Math.floor(Math.sqrt(box.width * box.height / 2048)));
  const rgb: [number, number, number] = [0, 0, 0];
  let count = 0;
  let matches = 0;
  let opposed = 0;
  for (let y = box.y; y < box.y + box.height; y += step) {
    for (let x = box.x; x < box.x + box.width; x += step) {
      const i = y * source.width + x;
      if (alpha[i]! < 224 || source.data[i * 4 + 3]! < 224) continue;
      rgb[0] = source.data[i * 4]!;
      rgb[1] = source.data[i * 4 + 1]!;
      rgb[2] = source.data[i * 4 + 2]!;
      const score = colourMatchScore(colour, brightness ?? null, rgb);
      count += 1;
      if (score >= COLOUR_MATCH) matches += 1;
      if (score <= COLOUR_CONTRADICTION) {
        const { chroma, s, luma } = rgbToHsv(rgb);
        // Neutral shadow and deep underexposure do not establish a different surface colour.
        if (chroma >= 35 && s >= 0.25 && luma >= 65
          && COLOURS.some(other => other !== colour && colourMatchScore(other, null, rgb) >= 0.8)) opposed += 1;
      }
    }
  }
  if (!smallMark && count >= MIN_COLOUR_SAMPLES && opposed >= count * STRONG_COLOUR_FRACTION) return 'contradicts';
  if (matches >= 5 && (matches >= count * (smallMark ? 0.05 : 0.55)
    || colourMatchScore(colour, brightness ?? null, dominantRgb) >= COLOUR_MATCH)) return 'matches';
  return 'unknown';
}

export interface GridItemInput {
  readonly partId: PartId;
  readonly pick?: number;
  readonly kind: string;
  readonly box: NormRect;
  readonly confidence?: number;
}

function medianNumber(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Indexes a set of 2+ similarly sized parts into an explicit 1-based `(row, col)` `PartGridIndex`.
 * Supports 1×N horizontal banks, N×1 vertical stacks, and R×C 2D grids (locker & mailbox banks).
 */
export function buildRegularGridIndex(
  items: readonly GridItemInput[],
  options: Readonly<{ gridId: string; kind: string }> = { gridId: 'grid:0', kind: 'product-subpart' },
): PartGridIndex | null {
  if (items.length < 2) return null;
  const enriched = items.map(item => {
    const w = Math.max(1, item.box.right - item.box.left);
    const h = Math.max(1, item.box.bottom - item.box.top);
    return {
      item,
      w,
      h,
      cx: (item.box.left + item.box.right) / 2,
      cy: (item.box.top + item.box.bottom) / 2,
      confidence: item.confidence ?? 0.85,
    };
  });

  const medW = medianNumber(enriched.map(e => e.w));
  const medH = medianNumber(enriched.map(e => e.h));
  if (medW < 50 || medH < 50) return null;

  const inliers = enriched.filter(
    e => e.w >= medW * 0.65 && e.w <= medW * 1.5 && e.h >= medH * 0.65 && e.h <= medH * 1.5,
  );
  if (inliers.length < 2) return null;

  // Cluster by Y into rows.
  const rowTol = Math.max(120, medH * 0.48);
  const byY = [...inliers].sort((a, b) => a.cy - b.cy);
  const rowClusters: { cy: number; items: (typeof inliers[number])[] }[] = [];
  for (const entry of byY) {
    let best: (typeof rowClusters)[number] | null = null;
    let bestDist = Infinity;
    for (const cluster of rowClusters) {
      const dist = Math.abs(entry.cy - cluster.cy);
      if (dist <= rowTol && dist < bestDist) {
        bestDist = dist;
        best = cluster;
      }
    }
    if (best) {
      best.items.push(entry);
      best.cy = best.items.reduce((acc, item) => acc + item.cy, 0) / best.items.length;
    } else {
      rowClusters.push({ cy: entry.cy, items: [entry] });
    }
  }
  rowClusters.sort((a, b) => a.cy - b.cy);

  // Cluster by X into columns.
  const colTol = Math.max(120, medW * 0.48);
  const byX = [...inliers].sort((a, b) => a.cx - b.cx);
  const colClusters: { cx: number; items: (typeof inliers[number])[] }[] = [];
  for (const entry of byX) {
    let best: (typeof colClusters)[number] | null = null;
    let bestDist = Infinity;
    for (const cluster of colClusters) {
      const dist = Math.abs(entry.cx - cluster.cx);
      if (dist <= colTol && dist < bestDist) {
        bestDist = dist;
        best = cluster;
      }
    }
    if (best) {
      best.items.push(entry);
      best.cx = best.items.reduce((acc, item) => acc + item.cx, 0) / best.items.length;
    } else {
      colClusters.push({ cx: entry.cx, items: [entry] });
    }
  }
  colClusters.sort((a, b) => a.cx - b.cx);

  const rows = rowClusters.length;
  const cols = colClusters.length;
  if (rows < 1 || cols < 1 || (rows === 1 && cols === 1)) return null;

  // Assign each inlier to its nearest (row, col) slot (1-based).
  const slotMap = new Map<string, { readonly row: number; readonly col: number; readonly entry: (typeof inliers[number]) }>();
  for (const entry of inliers) {
    let bestRow = 1;
    let bestRowDist = Infinity;
    for (let r = 0; r < rows; r += 1) {
      const d = Math.abs(entry.cy - rowClusters[r]!.cy);
      if (d < bestRowDist) { bestRowDist = d; bestRow = r + 1; }
    }
    let bestCol = 1;
    let bestColDist = Infinity;
    for (let c = 0; c < cols; c += 1) {
      const d = Math.abs(entry.cx - colClusters[c]!.cx);
      if (d < bestColDist) { bestColDist = d; bestCol = c + 1; }
    }
    const key = `${bestRow}:${bestCol}`;
    const existing = slotMap.get(key);
    if (!existing || entry.confidence > existing.entry.confidence) {
      slotMap.set(key, { row: bestRow, col: bestCol, entry });
    }
  }

  const totalSlots = rows * cols;
  const filled = slotMap.size;
  if (filled < 2) return null;
  // A dropped cell could shift every following ordinal, so require a complete lattice.
  if (filled !== totalSlots || filled !== inliers.length) return null;

  // Verify spacing regularity along any axis with >= 3 lines.
  if (cols >= 3) {
    const pitches: number[] = [];
    for (let c = 1; c < cols; c += 1) pitches.push(colClusters[c]!.cx - colClusters[c - 1]!.cx);
    const medPitch = medianNumber(pitches);
    if (medPitch <= 0 || pitches.some(p => p < medPitch * 0.7 || p > medPitch * 1.35)) return null;
  }
  if (rows >= 3) {
    const pitches: number[] = [];
    for (let r = 1; r < rows; r += 1) pitches.push(rowClusters[r]!.cy - rowClusters[r - 1]!.cy);
    const medPitch = medianNumber(pitches);
    if (medPitch <= 0 || pitches.some(p => p < medPitch * 0.7 || p > medPitch * 1.35)) return null;
  }

  const cells: PartGridCell[] = [...slotMap.values()]
    .sort((a, b) => (a.row - b.row) || (a.col - b.col))
    .map(({ row, col, entry }) =>
      Object.freeze({
        row,
        col,
        rows,
        cols,
        partId: entry.item.partId,
        ...(entry.item.pick !== undefined ? { pick: entry.item.pick } : {}),
        box: entry.item.box,
      }),
    );

  return Object.freeze({
    gridId: options.gridId,
    kind: options.kind,
    rows,
    cols,
    cells: Object.freeze(cells),
  });
}


export type GroundingCandidateInput = PartAtlasPartMeta & {
  readonly colourEvidence?: GroundingColourEvidence;
};

type GroundingDecision =
  | { readonly status: 'resolved'; readonly selected: readonly GroundingCandidateInput[]; readonly excluded: readonly PartId[] }
  | { readonly status: 'unconfirmed' }
  | { readonly status: 'contradicted'; readonly attribute: 'position' | 'colour'; readonly reason: string };

const centerX = ({ box }: GroundingCandidateInput) => (box.left + box.right) / 2;
const centerY = ({ box }: GroundingCandidateInput) => (box.top + box.bottom) / 2;

function indexedSlot(index: number, length: number): number {
  return index < 0 ? length + index + 1 : index;
}

/** Resolves an attribute only when its measurements distinguish the candidate from its peers. */
export function confirmGroundingCandidates(
  candidates: readonly GroundingCandidateInput[],
  attributes: Attributes,
  countMode: 'one' | 'all',
  grid: PartGridIndex | null,
): GroundingDecision {
  const unknown = { status: 'unconfirmed' as const };
  if (!hasGroundingAttributes(attributes)) return unknown;
  let pool = candidates.filter(candidate => candidate.reliable);
  if (pool.length === 0 || attributes.pick) return unknown;
  const excluded: PartId[] = [];
  const narrow = (matching: GroundingCandidateInput[]) => {
    const ids = new Set(matching.map(candidate => candidate.id));
    excluded.push(...pool.filter(candidate => !ids.has(candidate.id)).map(candidate => candidate.id));
    pool = matching;
  };
  const row = attributes.row ?? (attributes.col && attributes.item ? attributes.item : null);
  const col = attributes.col ?? (attributes.row && attributes.item
    ? (attributes.direction === 'right' && attributes.item > 0 ? -attributes.item : attributes.item) : null);
  const count = attributes.count ?? (countMode === 'one' ? 1 : null);
  if (row || col || attributes.item) {
    if (!grid) return unknown;
    let slots = grid.cells.filter(cell => (!row || cell.row === indexedSlot(row, grid.rows))
      && (!col || cell.col === indexedSlot(col, grid.cols)));
    if (!row && !col && attributes.item) {
      const vertical = attributes.direction === 'top' || attributes.direction === 'bottom';
      const reverse = attributes.direction === 'right' || attributes.direction === 'bottom';
      const index = reverse && attributes.item > 0 ? -attributes.item : attributes.item;
      const axis = vertical ? 'row' : 'col';
      const length = vertical ? grid.rows : grid.cols;
      const ordinal = slots[indexedSlot(index, slots.length) - 1];
      slots = attributes.direction
        ? slots.filter(cell => cell[axis] === indexedSlot(index, length))
        : ordinal ? [ordinal] : [];
    }
    if (slots.length === 0 || count !== null && count > slots.length) {
      return { status: 'contradicted', attribute: 'position', reason: COPY.groundingOutsideGrid(grid.rows, grid.cols) };
    }
    const eligible = new Set(slots.map(cell => cell.partId));
    const latticeParts = new Set(grid.cells.map(cell => cell.partId));
    // A detection outside the lattice does not describe one of its numbered cells.
    const matching = pool.filter(candidate => eligible.has(candidate.id));
    if (!matching.length) return unknown;
    narrow(pool.filter(candidate => eligible.has(candidate.id) || !latticeParts.has(candidate.id)));
    pool = matching;
  }

  const extreme = (measure: (item: GroundingCandidateInput) => number, tolerance: number) => {
    const best = Math.max(...pool.map(measure));
    const matching = pool.filter(item => best - measure(item) <= tolerance);
    if (matching.length === pool.length) return false;
    narrow(matching);
    return true;
  };
  if (attributes.horizontal || attributes.vertical || attributes.center) {
    const middle = (Math.min(...pool.map(centerX)) + Math.max(...pool.map(centerX))) / 2;
    const position = attributes.horizontal ? (item: GroundingCandidateInput) => attributes.horizontal! * centerX(item)
      : attributes.vertical ? (item: GroundingCandidateInput) => attributes.vertical! * centerY(item)
      : (item: GroundingCandidateInput) => -Math.abs(centerX(item) - middle);
    if (!extreme(position, 150)) return unknown;
  }
  if (attributes.colour) {
    const measured = pool.filter(candidate => candidate.colourEvidence !== 'contradicts');
    if (!measured.length) return { status: 'contradicted', attribute: 'colour', reason: COPY.groundingColourMismatch(attributes.colour) };
    narrow(measured);
    const matches = pool.filter(candidate => candidate.colourEvidence === 'matches');
    if (!matches.length) return unknown;
    pool = matches;
  }
  if (attributes.size) {
    const larger = attributes.size === 'large' || attributes.size === 'largest';
    const largest = Math.max(...pool.map(candidate => candidate.coverage));
    const smallest = Math.min(...pool.map(candidate => candidate.coverage));
    if (largest < smallest * 1.15 || !extreme(item => (larger ? 1 : -1) * item.coverage, largest * 0.08)) return unknown;
  }
  if (count !== null && pool.length !== count) return unknown;
  return { status: 'resolved', selected: pool, excluded };
}

/** Finds the positive target of a single-part edit, leaving exclusions and other operands intact. */
export function primaryGroundingRef(expr: MatteExpr): PartRef | null {
  if ('pick' in expr || 'part' in expr) return expr;
  if ('minus' in expr) return primaryGroundingRef(expr.minus[0]);
  if ('ring' in expr) return primaryGroundingRef(expr.ring);
  if ('holesOf' in expr) return primaryGroundingRef(expr.holesOf);
  return null;
}

export function replaceGroundingRef(expr: MatteExpr, replacement: PartRef): MatteExpr {
  if ('pick' in expr || 'part' in expr) return replacement;
  if ('minus' in expr) return { minus: [replaceGroundingRef(expr.minus[0], replacement), expr.minus[1]] };
  if ('ring' in expr) return { ...expr, ring: replaceGroundingRef(expr.ring, replacement) };
  if ('holesOf' in expr) return { holesOf: replaceGroundingRef(expr.holesOf, replacement) };
  return expr;
}

function toGroundingCandidate(candidate: GroundingCandidateInput): GroundingCandidate {
  return { partId: candidate.id, pick: candidate.pick, label: candidate.label, box: candidate.box };
}

/** Checks the target before matte algebra so holes and protected areas do not look like extra instances. */
export function confirmResolvedMatte(
  where: MatteExpr,
  atlas: PartAtlas,
  context: MatteGroundingContext,
): MatteGroundingConfirmation | null {
  const ref = primaryGroundingRef(where);
  const current = ref && atlas.getPartMeta?.(ref);
  if (context.confirmedQuery) return null;
  const unknown: MatteGroundingConfirmation = { status: 'unconfirmed', candidates: [], reason: 'The resolved target needs visual confirmation.' };
  if (!current || !atlas.listPartMeta) return unknown;
  const labelNoun = groundingNoun(current.label);
  const intentNoun = context.intent ? groundingNoun(context.intent) : null;
  const noun = labelNoun && labelNoun !== 'product' ? labelNoun : intentNoun;
  if (!noun) return unknown;
  const attributes = parseGroundingAttributes({ noun, goal: context.goal, intent: context.intent });
  if (!hasGroundingAttributes(attributes)) return unknown;
  const peers = atlas.listPartMeta().filter(candidate => candidate.reliable && (candidate.id === current.id
    || (groundingNoun(candidate.label) === noun && (!current.grid || candidate.grid?.gridId === current.grid.gridId))))
    .map(candidate => ({ ...candidate, colourEvidence: attributes.colour ? atlas.measureGroundingColour?.(candidate.id, attributes.colour, attributes.brightness) : undefined }));
  const grid = current.grid
    ? atlas.listGrids?.().find(item => item.gridId === current.grid?.gridId) ?? null
    : buildRegularGridIndex(peers.map(part => ({ partId: part.id, box: part.box, kind: part.kind })));
  const decision = confirmGroundingCandidates(peers, attributes, 'one', grid);
  const selected = decision.status === 'resolved' && decision.selected.length === 1 ? decision.selected[0] : undefined;
  if (selected?.id === current.id) return null;
  if (!selected || decision.status !== 'resolved' || !decision.excluded.includes(current.id)) {
    if (decision.status === 'contradicted' && decision.attribute === 'position') {
      return { status: 'mismatch', candidates: [], reason: decision.reason };
    }
    if (attributes.colour && peers.find(candidate => candidate.id === current.id)?.colourEvidence === 'contradicts') {
      return { status: 'mismatch', candidates: [], reason: COPY.groundingColourMismatch(attributes.colour) };
    }
    return unknown;
  }
  return {
    status: 'resolved-on-device',
    candidates: [toGroundingCandidate(selected)],
    reason: `The requested attributes match ${selected.label}.`,
    resolvedRef: { part: selected.id },
  };
}
