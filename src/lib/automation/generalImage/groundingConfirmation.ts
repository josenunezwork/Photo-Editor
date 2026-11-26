import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import type {
  GroundingCandidate,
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
} from './layerProgramTypes';

type GroundingColourName = 'red' | 'orange' | 'yellow' | 'tan' | 'brown' | 'green' | 'teal' | 'blue'
  | 'navy' | 'purple' | 'pink' | 'white' | 'black' | 'gray';
type GroundingBrightnessModifier = 'dark' | 'light' | 'bright';

const COLOURS = ['red', 'orange', 'yellow', 'tan', 'brown', 'green', 'teal', 'blue', 'navy',
  'purple', 'pink', 'white', 'black', 'gray'] as const;
const COLOUR_TERMS = [...COLOURS, 'grey', 'beige'].join('|');
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const ORDINAL = `(?:${ORDINALS.join('|')}|[1-9]\\d?(?:st|nd|rd|th)|last)`;
const TARGET = '(?:(?:door|drawer|cabinet) handles?|mailbox doors?|locker doors?|doors?|lockers?|mailboxes?|compartments?|panes?|drawers?|panels?|bench(?:es)?|cubb(?:y|ies)|bins?|stickers?|badges?|logos?|labels?|handles?|locks?|knobs?|marks?|signs?|products?|people|persons?)';
const MODIFIER = `(?:${ORDINAL}|${COLOUR_TERMS}|leftmost|rightmost|topmost|bottommost|left|right|top|bottom|upper|lower|middle|cent(?:er|re)|largest|biggest|smallest|large|small|dark|light|bright|both|one|two|three|four|five|[1-9]\\d?)`;
const TARGET_PHRASE = new RegExp(`\\b((?:${MODIFIER}[- ]+)*)(${TARGET})\\b([^.!?;,]*)`, 'i');

export function groundingNoun(label: string): string | null {
  const noun = TARGET_PHRASE.exec(label)?.[2]?.toLowerCase();
  if (!noun) return null;
  if (noun.endsWith(' handles') || noun.endsWith(' handle')) return 'handle';
  if (noun.endsWith(' doors') || noun.endsWith(' door')) return 'door';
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

function measureRequest(text: string, noun: string | null) {
  // A request may name several parts. Only use one unambiguous mention of this noun.
  const clauses = text.toLowerCase().split(/\b(?:and|while|but|except|keeping|preserving|without|leaving)\b|[.!?;,]/);
  const mentions = clauses.map(clause => TARGET_PHRASE.exec(clause))
    .filter(match => match && groundingNoun(match[2]!) === noun);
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

export function parseGroundingAttributes(input: { noun: string; intent?: string; goal?: string }) {
  const noun = groundingNoun(input.noun);
  const sources = [input.noun, input.intent, input.goal].flatMap(text => {
    const request = text && noun ? measureRequest(text, noun) : null;
    return request ? [request] : [];
  });
  return {
    noun,
    ...sources.find(request => request.row || request.col || request.item || request.pick || request.colour
      || request.count || request.horizontal || request.vertical || request.size || request.center),
  };
}

type Attributes = ReturnType<typeof parseGroundingAttributes>;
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

/** Returns a concise human-readable colour word for a measured sRGB triple (for plain-language mismatch notes). */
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
  readonly nearOverlap?: number;
  readonly nearIoU?: number;
};

type GroundingDecision =
  | { readonly status: 'resolved'; readonly selected: readonly GroundingCandidateInput[] }
  | { readonly status: 'ambiguous' | 'missing'; readonly candidates: readonly GroundingCandidateInput[]; readonly reason: string };

const centerX = ({ box }: GroundingCandidateInput) => (box.left + box.right) / 2;
const centerY = ({ box }: GroundingCandidateInput) => (box.top + box.bottom) / 2;

function extreme<T>(items: readonly T[], measure: (item: T) => number, direction: number, tolerance: number): T[] {
  const best = Math.max(...items.map(item => direction * measure(item)));
  return items.filter(item => best - direction * measure(item) <= tolerance);
}

function indexedSlot(index: number, length: number): number {
  return index < 0 ? length + index + 1 : index;
}

/** Uses measured support. Detector confidence does not distinguish two different plausible instances. */
export function confirmGroundingCandidates(
  candidates: readonly GroundingCandidateInput[],
  attributes: Attributes,
  countMode: 'one' | 'all',
  grid: PartGridIndex | null,
  hasNear = false,
): GroundingDecision {
  let pool = candidates.filter(candidate => candidate.reliable);
  const noun = attributes.noun ?? 'part';
  const missing = (reason: string): GroundingDecision => ({ status: 'missing', candidates: pool.slice(0, 8), reason });
  if (pool.length === 0) return missing(`I couldn’t find a reliable mask for the ${noun}.`);
  const cells = new Map(grid?.cells.map(cell => [cell.partId, cell]));
  const row = attributes.row ?? (attributes.col && attributes.item ? attributes.item : null);
  const col = attributes.col ?? (attributes.row && attributes.item
    ? (attributes.direction === 'right' && attributes.item > 0 ? -attributes.item : attributes.item) : null);
  if (row || col) {
    if (!grid) {
      return pool.length > 1
        ? { status: 'ambiguous', candidates: pool.slice(0, 8), reason: `I couldn’t verify the requested row or column for the ${noun}.` }
        : missing(`I couldn’t verify the requested row or column for the ${noun}.`);
    }
    const inSlot = pool.filter(candidate => {
      const cell = cells.get(candidate.id);
      return cell && (!row || cell.row === indexedSlot(row, grid.rows)) && (!col || cell.col === indexedSlot(col, grid.cols));
    });
    if (!inSlot.length) return missing(`I couldn’t find a ${noun} at that position in the ${grid.rows} × ${grid.cols} grid.`);
    pool = inSlot;
  } else if (attributes.item) {
    const vertical = attributes.direction === 'top' || attributes.direction === 'bottom';
    const reverse = attributes.direction === 'right' || attributes.direction === 'bottom';
    const compare = vertical ? (a: GroundingCandidateInput, b: GroundingCandidateInput) => centerY(a) - centerY(b)
      : (a: GroundingCandidateInput, b: GroundingCandidateInput) => centerX(a) - centerX(b);
    if (grid && attributes.direction) {
      const index = reverse && attributes.item > 0 ? -attributes.item : attributes.item;
      const slot = indexedSlot(index, vertical ? grid.rows : grid.cols);
      pool = pool.filter(candidate => (vertical ? cells.get(candidate.id)?.row : cells.get(candidate.id)?.col) === slot);
    } else {
      const ordered = (grid ? pool.filter(item => cells.has(item.id)) : [...pool]).sort(grid ? (a, b) => {
        const aa = cells.get(a.id)!;
        const bb = cells.get(b.id)!;
        return aa.row - bb.row || aa.col - bb.col;
      } : compare);
      if (reverse) ordered.reverse();
      const choice = ordered[indexedSlot(attributes.item, ordered.length) - 1];
      pool = choice ? [choice] : [];
      if (choice && !grid && attributes.direction) {
        pool = ordered.filter(candidate => Math.abs(compare(choice, candidate)) < 150);
      }
    }
    if (!pool.length) return missing(`I couldn’t find the requested ${noun} at that position.`);
  }

  if (attributes.pick && pool.some(candidate => candidate.pick !== undefined)) {
    const matching = pool.filter(candidate => candidate.pick === attributes.pick);
    if (!matching.length) return missing(`I couldn’t match number ${attributes.pick} to a ${noun}.`);
    pool = matching;
  }
  if (candidates.length === 1 && !grid && (attributes.horizontal || attributes.vertical || attributes.center)) {
    const candidate = candidates[0]!;
    const x = centerX(candidate);
    const y = centerY(candidate);
    if (attributes.horizontal && (x - 5000) * attributes.horizontal < 750
      || attributes.vertical && (y - 5000) * attributes.vertical < 750
) {
      return missing(`I couldn’t confirm the requested position of the ${noun}.`);
    }
  }
  if (attributes.horizontal) pool = extreme(pool, centerX, attributes.horizontal, 150);
  if (attributes.vertical) pool = extreme(pool, centerY, attributes.vertical, 150);
  if (attributes.center && pool.length > 1) {
    const middle = (Math.min(...pool.map(centerX)) + Math.max(...pool.map(centerX))) / 2;
    pool = extreme(pool, candidate => Math.abs(centerX(candidate) - middle), -1, 150);
  }
  if (attributes.colour) {
    const colour = attributes.colour;
    const matching = pool.filter(candidate => colourMatchScore(colour, attributes.brightness ?? null, candidate.dominantRgb) >= 0.6);
    if (!matching.length) return missing(`I couldn’t confirm a ${colour} ${noun} in that area.`);
    pool = matching;
  }
  if (attributes.size) {
    const size = attributes.size;
    const larger = size === 'large' || size === 'largest';
    const largest = Math.max(...pool.map(candidate => candidate.coverage));
    const smallest = Math.min(...pool.map(candidate => candidate.coverage));
    if (pool.length < 2 || largest < smallest * 1.15) {
      return missing(`I couldn’t distinguish the requested ${size} ${noun} by size.`);
    }
    pool = extreme(pool, candidate => candidate.coverage, larger ? 1 : -1, largest * 0.08);
  }

  const count = attributes.count ?? (countMode === 'one' ? 1 : null);
  if (count !== null && pool.length < count) return missing(`I could find only ${pool.length} matching parts for the requested ${count}.`);
  if (count === null || pool.length === count) {
    const candidate = pool[0]!;
    if (hasNear && !hasGroundingAttributes(attributes) && count === 1
      && (candidate.nearIoU ?? 0) < 0.35 && (candidate.nearOverlap ?? 0) < 0.55) {
      return missing(`The detected ${noun} extends beyond the indicated area.`);
    }
    return { status: 'resolved', selected: pool };
  }
  const score = (candidate: GroundingCandidateInput) => (candidate.nearIoU ?? 0) + (candidate.nearOverlap ?? 0);
  if (hasNear) {
    pool.sort((a, b) => score(b) - score(a));
    if (count === 1 && score(pool[0]!) >= 0.55 && score(pool[0]!) - score(pool[1]!) > 0.25) {
      return { status: 'resolved', selected: pool.slice(0, 1) };
    }
  }
  // One numbered choice cannot safely stand in for a missing group.
  if (count !== 1) return missing(`I couldn’t confirm which ${count} parts to use.`);
  return { status: 'ambiguous', candidates: pool.slice(0, 8), reason: COPY.groundingMultipleMatches(noun) };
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
  if (!current || !atlas.listPartMeta || context.confirmedQuery) return null;
  const labelNoun = groundingNoun(current.label);
  const intentNoun = context.intent ? groundingNoun(context.intent) : null;
  const noun = labelNoun && labelNoun !== 'product' ? labelNoun : intentNoun;
  if (!noun) return null;
  const attributes = parseGroundingAttributes({ noun, goal: context.goal, intent: context.intent });
  if (!hasGroundingAttributes(attributes)) return null;
  const peers = atlas.listPartMeta().filter(candidate => candidate.reliable && groundingNoun(candidate.label) === noun);
  const grid = current.grid
    ? atlas.listGrids?.().find(item => item.gridId === current.grid?.gridId) ?? null
    : buildRegularGridIndex(peers.map(part => ({ partId: part.id, box: part.box, kind: part.kind })));
  const decision = confirmGroundingCandidates(peers, attributes, 'one', grid);
  if (decision.status !== 'resolved') return {
    status: decision.status === 'missing' ? 'mismatch' : 'ambiguous',
    candidates: decision.candidates.map(toGroundingCandidate),
    reason: decision.reason,
  };
  if (decision.selected.length !== 1) return { status: 'mismatch', candidates: [], reason: 'I couldn’t match this mask to the requested number of parts.' };
  const selected = decision.selected[0]!;
  if (selected.id === current.id) return null;
  return {
    status: 'resolved-on-device',
    candidates: [toGroundingCandidate(selected)],
    reason: `The requested attributes match ${selected.label}.`,
    resolvedRef: { part: selected.id },
  };
}
