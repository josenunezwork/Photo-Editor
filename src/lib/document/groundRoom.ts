/**
 * Where words fit on a photo: how far each part of it is from the calm ground they were set on, what stands in front of
 * them, and how much of the thing in the photo a crop keeps. Pure arithmetic on a small picture of the ground.
 */
import { layerContentBounds, type ContentBox } from '@/lib/layer/layerContentBounds';
import type { LayerSetMap } from '@/lib/layer/layerSetTransform';
import { isTextMovedByHand } from '@/lib/text/readableInk';
import { readableStrengthFor, stylesWithReadableText, type ReadableText } from '@/lib/text/readableText';
import { faceOverlap, groundCost, subjectOverlap, type CalmMap, type Letters } from '@/lib/text/wordsOnPhoto/calmMap';
import { inkForWords } from '@/lib/text/wordsOnPhoto/wordsInk';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';

import { boxOfPieces, hasWords, mapped, parted, placedAt, shareOf, type Arrangement, type Piece, type Place } from './arrangeInSize';
import type { FrameSize, Rgb } from './canvasFrame';

/** A small picture of the ground alone, rows top down. */
export interface GroundLook {
  readonly width: number;
  readonly height: number;
  /** RGBA, 0 to 255. */
  readonly data: ArrayLike<number>;
  /** How much stands in front of the words put behind it, 0 to 1, in the same cells. */
  readonly front: ArrayLike<number> | null;
  /** The color of the room beside a photo shown whole. */
  readonly edge: Rgb | null;
  /** Shared Words on Photo calm map (with subject, person and face findings when available). */
  readonly calm?: CalmMap | null;
}

export interface GroundRoom {
  /** 0 where the ground is like the one the words stood on, 1 where it is a thing. A box in the picture's own pixels; outside it is the edge color. */
  readonly trouble: (box: ContentBox) => number;
  /** The share of a box that something stands in front of. */
  readonly hidden: (box: ContentBox) => number;
  /** The share of the things in the photo that lies inside a box. */
  readonly kept: (box: ContentBox) => number;
  readonly calm?: CalmMap | null;
}

/** A sum table: any box is read in four steps, so thousands of places can be tried. */
function sumOver(width: number, height: number, value: (cell: number) => number) {
  const row = width + 1, sums = new Float64Array(row * (height + 1));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0, line = 0; x < width; x += 1) {
      line += value(y * width + x);
      sums[(y + 1) * row + x + 1] = sums[y * row + x + 1]! + line;
    }
  }
  const at = (x: number, y: number) => {
    const left = Math.min(width - 1, Math.floor(x)), top = Math.min(height - 1, Math.floor(y)), u = x - left, v = y - top;
    const upper = sums[top * row + left]! * (1 - u) + sums[top * row + left + 1]! * u;
    return upper * (1 - v) + (sums[(top + 1) * row + left]! * (1 - u) + sums[(top + 1) * row + left + 1]! * u) * v;
  };
  return (x0: number, y0: number, x1: number, y1: number) => at(x1, y1) - at(x0, y1) - at(x1, y0) + at(x0, y0);
}

const clamp = (value: number, most: number) => Math.min(most, Math.max(0, value));

/** Null when the words stood on nothing that can be read. */
export function groundRoom({ calm: calmMap, data, edge, front, height, width }: GroundLook, picture: { readonly width: number; readonly height: number }, words: readonly ContentBox[]): GroundRoom | null {
  const across = width / picture.width, down = height / picture.height;
  const color = (cell: number): Rgb => [data[cell * 4]!, data[cell * 4 + 1]!, data[cell * 4 + 2]!];
  const apart = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const detail = Float64Array.from({ length: width * height }, (_, cell) => {
    const x = cell % width, y = Math.floor(cell / width), own = color(cell);
    return Math.max(x + 1 < width ? apart(own, color(cell + 1)) : 0, x > 0 ? apart(own, color(cell - 1)) : 0,
      y + 1 < height ? apart(own, color(cell + width)) : 0, y > 0 ? apart(own, color(cell - width)) : 0);
  });
  const under: number[] = [];
  for (const { h, w, x, y } of words) {
    for (let row = Math.floor(clamp(y * down, height - 1)); row < Math.min(height, (y + h) * down); row += 1) {
      for (let column = Math.floor(clamp(x * across, width - 1)); column < Math.min(width, (x + w) * across); column += 1) {
        const cell = row * width + column;
        if (!((front?.[cell] ?? 0) > 0.5)) under.push(cell);
      }
    }
  }
  if (under.length === 0) return null;
  // The middle one of each, so words that touched a thing a little still say what their ground was.
  const middle = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const calm: Rgb = [0, 1, 2].map((channel) => middle(under.map((cell) => color(cell)[channel]!))) as unknown as Rgb;
  const spread = middle(under.map((cell) => apart(color(cell), calm))), grain = middle(under.map((cell) => detail[cell]!));
  const unlike = (own: Rgb, change: number) => Math.max(clamp((apart(own, calm) - 1.5 * spread - 22) / 45, 1), clamp((change - 2 * grain - 10) / 30, 1));
  const outside = edge ? unlike(edge, 0) : 0;
  const troubles = Float64Array.from(detail, (change, cell) => Math.max(unlike(color(cell), change), front?.[cell] ?? 0));
  const troubled = sumOver(width, height, (cell) => troubles[cell]!);
  const inFront = sumOver(width, height, (cell) => front?.[cell] ?? 0);
  // Ground that only gets darker toward an edge is no thing: what counts is clearly another color, and most of all the
  // middle of it, so that a crop goes past a napkin sooner than through a face.
  const isThing = (cell: number) => troubles[cell]! > 0.6;
  const cells = troubles.reduce<number[]>((found, _, cell) => { if (isThing(cell)) found.push(cell); return found; }, []);
  const centerX = cells.reduce((sum, cell) => sum + cell % width, 0) / Math.max(1, cells.length), centerY = cells.reduce((sum, cell) => sum + Math.floor(cell / width), 0) / Math.max(1, cells.length);
  const reach = 2 * (0.2 * Math.max(width, height)) ** 2;
  const things = sumOver(width, height, (cell) => (isThing(cell) ? Math.exp(-((cell % width - centerX) ** 2 + (Math.floor(cell / width) - centerY) ** 2) / reach) : 0));
  const all = things(0, 0, width, height);
  const share = (sum: ReturnType<typeof sumOver>, { h, w, x, y }: ContentBox, beside: number) => {
    const x0 = clamp(x * across, width), x1 = clamp((x + w) * across, width), y0 = clamp(y * down, height), y1 = clamp((y + h) * down, height);
    const whole = w * across * h * down;
    return whole > 0 ? (sum(x0, y0, x1, y1) + beside * (whole - (x1 - x0) * (y1 - y0))) / whole : 0;
  };
  return {
    trouble: (box) => share(troubled, box, outside),
    hidden: (box) => share(inFront, box, 0),
    kept: (box) => (all > 0 ? share(things, box, 0) * box.w * across * box.h * down / all : 1),
    ...(calmMap ? { calm: calmMap } : {}),
  };
}

const fromBackBox = (box: ContentBox, { a, d, e, f }: LayerSetMap): ContentBox => ({ x: (box.x - e) / a, y: (box.y - f) / d, w: box.w / a, h: box.h / d });
const gridSteps = (count: number) => Array.from({ length: count + 1 }, (_, index) => index / count);

/** Mean of a CalmMap prefix-sum plane inside a photo-space box. */
function calmShareIn(sums: Float64Array, calm: CalmMap, box: ContentBox): number {
  const across = calm.columns / calm.width, down = calm.rows / calm.height;
  const left = Math.max(0, Math.min(calm.columns - 1, Math.floor(box.x * across)));
  const top = Math.max(0, Math.min(calm.rows - 1, Math.floor(box.y * down)));
  const rightCell = Math.max(left + 1, Math.min(calm.columns, Math.ceil((box.x + box.w) * across)));
  const bottomCell = Math.max(top + 1, Math.min(calm.rows, Math.ceil((box.y + box.h) * down)));
  const stride = calm.columns + 1;
  const total = sums[calm.rows * stride + calm.columns]!;
  if (total <= 1e-6) return 1;
  const inside = sums[bottomCell * stride + rightCell]! - sums[top * stride + rightCell]! - sums[bottomCell * stride + left]! + sums[top * stride + left]!;
  return Math.max(0, Math.min(1, inside / total));
}

/** True when any text layer inside `pieces` was placed or dragged by hand, so reflow preserves its relative position. */
export function wordsMovedByHand(pieces: readonly Piece[], document?: Document): boolean {
  if (!document) return pieces.some((piece) => piece.items.some(({ id, kind }) => kind === 'words' && isTextMovedByHand(id)));
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const children = new Map<string, Layer[]>();
  for (const layer of document.layers) {
    if (layer.parentId) children.set(layer.parentId, [...children.get(layer.parentId) ?? [], layer]);
  }
  const layerMoved = (id: string, depth = 0): boolean => {
    if (depth > 32) return false;
    const layer = byId.get(id);
    if (!layer) return isTextMovedByHand(id);
    if (layer.text && isTextMovedByHand(layer.id, layer.offset)) return true;
    for (const child of children.get(id) ?? []) if (layerMoved(child.id, depth + 1)) return true;
    return false;
  };
  return pieces.some((piece) => piece.items.some(({ id, kind }) => kind === 'words' && layerMoved(id)));
}

function sourceFontSizeOf(pieces: readonly Piece[], document: Document | undefined, fallback: number): number {
  if (!document) return fallback;
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const children = new Map<string, Layer[]>();
  for (const layer of document.layers) {
    if (layer.parentId) children.set(layer.parentId, [...children.get(layer.parentId) ?? [], layer]);
  }
  let largest = 0;
  const visit = (id: string, depth = 0): void => {
    if (depth > 32) return;
    const layer = byId.get(id);
    if (!layer) return;
    if (layer.text) {
      const drawn = layer.size.h / Math.max(1, layerSourceSize(layer).h);
      largest = Math.max(largest, layer.text.fontSize * drawn);
    }
    for (const child of children.get(id) ?? []) visit(child.id, depth + 1);
  };
  for (const piece of pieces) for (const item of piece.items) if (item.kind === 'words') visit(item.id);
  return largest > 0 ? largest : fallback;
}

/**
 * Places words on the calmest part of the photo near their wanted spot (a corner, the top, the lower third — off faces
 * and the main thing), reusing Words on Photo's CalmMap and ink contrast engine.
 */
export function placeWordsOnCalmPhoto(
  pieces: readonly Piece[],
  from: FrameSize,
  to: FrameSize,
  seen: ContentBox,
  room: ContentBox,
  most: number,
  photos: readonly { readonly map: LayerSetMap; readonly cost: number }[],
  calm: CalmMap,
  clear: (places: readonly Place[]) => boolean,
  side: 0 | 1 | null,
  offMargin: number,
  keepHandPlace: boolean,
  laid: readonly Arrangement[] = [],
  document?: Document,
): { readonly score: number; readonly places: readonly Place[]; readonly photo: LayerSetMap } | null {
  const words = pieces.filter(hasWords);
  if (words.length === 0) return null;
  const allWords = words.length === pieces.length;
  const box = boxOfPieces(pieces);
  const was = { x: side ?? shareOf(box.x, box.w, from.width), y: shareOf(box.y, box.h, from.height) };
  const maxScale = Math.min(most, room.w / box.w, room.h / box.h);
  if (!(maxScale > 0)) return null;

  // Keep headlines readable at phone size instead of crushing them to micro-type; never lock scale above 82% of
  // maxScale so wide text still has room to step off a face or peak, and prefer a photo-tinted soft shade over micro-type.
  const shortTo = Math.min(to.width, to.height);
  const sourceFont = sourceFontSizeOf(words, document, box.h * 0.5);
  const minFontInTarget = Math.max(shortTo * 0.042, to.width * 0.025);
  const minReadableScale = Math.min(maxScale * 0.82, Math.max(maxScale * 0.52, minFontInTarget / Math.max(1, sourceFont)));

  // Score each crop by how much of the main subject and faces stays visible in the target frame.
  const scoredPhotos = photos.map(({ cost, map }) => {
    const visible = fromBackBox(seen, map);
    const keptThing = calmShareIn(calm.things, calm, visible);
    const keptFaces = calm.faces ? calmShareIn(calm.faces, calm, visible) : 1;
    return { map, cropCost: cost * 0.35 + (1 - keptThing) * 6 + (1 - keptFaces) * 18 };
  });

  const topCandidates: { readonly score: number; readonly places: readonly Place[]; readonly photo: LayerSetMap; readonly letters: readonly Letters[] }[] = [];
  let floorScore = -Infinity;

  const evaluatePlaces = (places: readonly Place[], baseGain: number) => {
    if (!clear(places)) return;
    const wordMappings: { readonly piece: Piece; readonly map: LayerSetMap }[] = [];
    for (const [part, map] of places) {
      for (const piece of part) if (hasWords(piece)) wordMappings.push({ piece, map });
    }
    if (wordMappings.length === 0) return;
    // Pick the single best crop for this placement first so 17 crops of one spot never evict calmer spots before ink scoring.
    let bestForSpot: { readonly score: number; readonly places: readonly Place[]; readonly photo: LayerSetMap; readonly letters: readonly Letters[] } | null = null;
    for (const { cropCost, map: photo } of scoredPhotos) {
      if (bestForSpot && baseGain - cropCost <= bestForSpot.score) continue;
      if (topCandidates.length >= 24 && baseGain - cropCost <= floorScore) continue;
      const letters: Letters[] = wordMappings.map(({ map, piece }) => {
        const boxOnCanvas = mapped(piece.box, map);
        return { lines: [fromBackBox(boxOnCanvas, photo)], isSmall: boxOnCanvas.h < shortTo * 0.12 };
      });
      const face = faceOverlap(calm, letters);
      const subj = subjectOverlap(calm, letters);
      const groundPenalty = groundCost(calm, letters);
      const score = baseGain - cropCost - face * 45 - Math.sqrt(subj) * 3.8 - groundPenalty * 1.8;
      if (!bestForSpot || score > bestForSpot.score) {
        bestForSpot = { score, places, photo, letters };
      }
    }
    if (bestForSpot && (topCandidates.length < 24 || bestForSpot.score > floorScore)) {
      topCandidates.push(bestForSpot);
      topCandidates.sort((a, b) => b.score - a.score);
      if (topCandidates.length > 24) topCandidates.pop();
      floorScore = topCandidates[topCandidates.length - 1]!.score;
    }
  };

  if (allWords) {
    const xs = keepHandPlace ? [was.x] : [...new Set([...gridSteps(8), was.x])];
    const ys = keepHandPlace ? [was.y] : [...new Set([...gridSteps(10), was.y])];
    const scales: number[] = [];
    if (keepHandPlace) {
      // Allow scaling down at the hand-placed spot so corner pins never trigger a full relocation.
      for (let scale = maxScale; scale >= maxScale * 0.44; scale *= 0.9) scales.push(scale);
    } else {
      for (let scale = maxScale; scale >= minReadableScale * 0.99; scale *= 0.9) scales.push(scale);
    }
    if (scales.length === 0) scales.push(maxScale);

    for (const scale of scales) {
      const sizeCost = 1.35 * Math.abs(Math.log(Math.max(1e-4, scale / maxScale)));
      for (const x of xs) {
        for (const y of ys) {
          const map = placedAt(box, scale, room.x + (room.w - box.w * scale) * x, room.y + (room.h - box.h * scale) * y);
          const moveCost = 0.2 * Math.hypot(x - was.x, (y - was.y) * 0.6) + (x === was.x ? 0 : offMargin * 0.4);
          evaluatePlaces([[pieces, map]], -sizeCost - moveCost);
        }
      }
    }

    // For split multi-piece text layouts (e.g., top headline + bottom caption), also try compacting large vertical gaps
    // and scoring independent reflow arrangements so the middle subject does not trap rigid separated lines.
    if (!keepHandPlace && words.length > 1) {
      for (const arrangement of laid) {
        evaluatePlaces(arrangement.places, arrangement.gain);
      }
      const rows = parted(words, 'y');
      if (rows.length > 1) {
        const rowBoxes = rows.map(boxOfPieces);
        const totalRowH = rowBoxes.reduce((sum, rowBox) => sum + rowBox.h, 0);
        if (box.h > totalRowH * 1.45) {
          const tightGap = Math.min(...rowBoxes.map((rowBox) => rowBox.h)) * 0.35;
          let cursorY = rowBoxes[0]!.y;
          const offsets = rows.map((row, index) => {
            const dy = cursorY - rowBoxes[index]!.y;
            cursorY += rowBoxes[index]!.h + tightGap;
            return { row, dy };
          });
          const compactH = cursorY - tightGap - rowBoxes[0]!.y;
          const compactBox: ContentBox = { x: box.x, y: rowBoxes[0]!.y, w: box.w, h: compactH };
          const compactMax = Math.min(most, room.w / compactBox.w, room.h / compactBox.h);
          const compactMin = Math.min(compactMax, Math.max(compactMax * 0.58, minFontInTarget / Math.max(1, sourceFont)));
          for (let scale = compactMax; scale >= compactMin * 0.99; scale *= 0.88) {
            const sizeCost = 2.2 * Math.abs(Math.log(Math.max(1e-4, scale / Math.max(maxScale, compactMax)))) + 0.25;
            for (const x of [0, 0.5, 1, was.x]) {
              for (const y of [0, 0.25, 0.5, 0.75, 1, was.y]) {
                const baseMap = placedAt(compactBox, scale, room.x + (room.w - compactBox.w * scale) * x, room.y + (room.h - compactBox.h * scale) * y);
                const places: Place[] = offsets.map(({ dy, row }) => [row, { ...baseMap, f: baseMap.f + dy * scale }]);
                const moveCost = 0.32 * Math.hypot(x - was.x, (y - was.y) * 0.6);
                evaluatePlaces(places, -sizeCost - moveCost);
              }
            }
          }
        }
      }
    }
  } else {
    // Mixed pieces (words alongside a non-pinned shape/logo): score every non-overlapping arrangement on the calm map.
    for (const arrangement of laid) {
      evaluatePlaces(arrangement.places, arrangement.gain);
    }
  }
  if (topCandidates.length === 0) return null;

  // Among the calmest spots, prefer one where the words read cleanly without needing a heavy shade.
  let best = topCandidates[0]!;
  let bestFinal = -Infinity;
  for (const candidate of topCandidates) {
    const ink = inkForWords(calm, candidate.letters, null);
    const finalScore = candidate.score - ink.veil * 1.4;
    if (finalScore > bestFinal) {
      bestFinal = finalScore;
      best = { ...candidate, score: finalScore };
    }
  }
  return { score: best.score, places: best.places, photo: best.photo };
}

export function isNeutralHex(color: string): boolean {
  const value = Number.parseInt(color.slice(1), 16);
  if (!Number.isFinite(value)) return true;
  const channels = [value >> 16 & 255, value >> 8 & 255, value & 255];
  return Math.max(...channels) - Math.min(...channels) <= 24;
}

const canRedrawTextColor = (layer: Layer, map: LayerSetMap | undefined): boolean =>
  !layer.hasMask && !layer.quad && Boolean(map) && Math.abs(map!.a - map!.d) <= 1e-6;

/**
 * Ensures text layers on a photo in another size can be read cleanly: switches neutral ink to deep photo-ink where
 * light ground reads better (keeping sibling layers in a Words on Photo group or close stack in one coherent ink),
 * skips re-inking layers whose raster pixels cannot be redrawn cleanly, and adds a soft photo-tinted shade where needed.
 */
export function restyleWordsForAnotherSize(
  document: Document,
  maps: ReadonlyMap<string, LayerSetMap>,
  groundIds: ReadonlySet<string>,
  calm: CalmMap | null | undefined,
  onlyLayerIds?: ReadonlySet<string>,
): Document {
  if (!calm) return document;
  let photoMap: LayerSetMap | null = null;
  for (const id of groundIds) {
    const candidate = maps.get(id);
    if (candidate) { photoMap = candidate; break; }
  }
  if (!photoMap) return document;
  const short = Math.min(document.width, document.height);

  interface TextEntry {
    readonly index: number;
    readonly layer: Layer;
    readonly box: ContentBox;
    readonly letters: Letters;
    readonly scale: number;
    readonly canAutoInk: boolean;
  }

  const entries: TextEntry[] = [];
  for (const [index, layer] of document.layers.entries()) {
    if (layer.type !== 'raster' || !layer.text || !layer.visible) continue;
    if (onlyLayerIds && !onlyLayerIds.has(layer.id)) continue;
    const box = layerContentBounds(layer);
    if (!(box.w > 0 && box.h > 0)) continue;
    const onPhoto = fromBackBox(box, photoMap);
    const scale = Math.sqrt((layer.size.w * layer.size.h) / Math.max(1, layerSourceSize(layer).w * layerSourceSize(layer).h));
    const em = layer.text.fontSize * scale;
    const letters: Letters = { lines: [onPhoto], isSmall: em < short * 0.06 };
    const hasCustomRuns = Boolean(layer.text.runs?.some(({ style }) => style.color !== undefined && style.color !== layer.text!.color));
    const canAutoInk = !hasCustomRuns && isNeutralHex(layer.text.color) && canRedrawTextColor(layer, maps.get(layer.id));
    entries.push({ index, layer, box, letters, scale, canAutoInk });
  }
  if (entries.length === 0) return document;

  // Group sibling layers inside the same parent group, or adjacent top-level text layers sharing the same auto-ink pool.
  const groups: TextEntry[][] = [];
  const byParent = new Map<string, TextEntry[]>();
  const topLevel: TextEntry[] = [];
  for (const entry of entries) {
    if (entry.layer.parentId) {
      const list = byParent.get(entry.layer.parentId) ?? [];
      list.push(entry);
      byParent.set(entry.layer.parentId, list);
    } else {
      topLevel.push(entry);
    }
  }
  for (const list of byParent.values()) groups.push(list);
  const gapBetween = (a: ContentBox, b: ContentBox) =>
    Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)));
  for (const entry of topLevel) {
    const match = groups.find((group) => group[0]!.layer.parentId === null
      && entry.canAutoInk && group.every((other) => other.canAutoInk && other.layer.text!.color.toLowerCase() === entry.layer.text!.color.toLowerCase())
      && group.some((other) => gapBetween(other.box, entry.box) <= short * 0.15));
    if (match) match.push(entry);
    else groups.push([entry]);
  }

  const updated = new Map<number, Layer>();
  const applyInkAndShade = (entry: TextEntry, nextColor: string, rawShade: ReadableText | null, groupVeil: number) => {
    const shade: ReadableText | null = rawShade
      ? { strength: Math.max(rawShade.strength, readableStrengthFor(Math.min(1, groupVeil * 1.75))), ...(rawShade.color ? { color: rawShade.color } : {}) }
      : null;
    const nextText = nextColor !== entry.layer.text!.color ? { ...entry.layer.text!, color: nextColor } : entry.layer.text!;
    const nextStyles = stylesWithReadableText(entry.layer.styles, nextText, shade, entry.scale);
    const stylesChanged = nextStyles.length !== entry.layer.styles.length
      || !nextStyles.every((s, i) => s.type === entry.layer.styles[i]?.type && s.params.readable === entry.layer.styles[i]?.params.readable && s.params.color === entry.layer.styles[i]?.params.color);
    if (nextText !== entry.layer.text || stylesChanged) {
      updated.set(entry.index, { ...entry.layer, text: nextText, styles: nextStyles });
    }
  };
  for (const group of groups) {
    const autoEntries = group.filter((entry) => entry.canAutoInk);
    const fixedEntries = group.filter((entry) => !entry.canAutoInk);
    if (autoEntries.length > 0) {
      const ink = inkForWords(calm, autoEntries.map((entry) => entry.letters), null);
      for (const [at, entry] of autoEntries.entries()) {
        applyInkAndShade(entry, ink.color, ink.shades[at] ?? null, ink.veil);
      }
    }
    for (const entry of fixedEntries) {
      const ink = inkForWords(calm, [entry.letters], entry.layer.text!.color);
      applyInkAndShade(entry, entry.layer.text!.color, ink.shades[0] ?? null, ink.veil);
    }
  }
  if (updated.size === 0) return document;
  return { ...document, layers: document.layers.map((layer, index) => updated.get(index) ?? layer) };
}
