/**
 * Turns what a code holds into sharp shapes: one drawing counted in the code's own dots, so that it is the same at
 * every size.
 */
import { codeLogoShare } from '@/lib/vector/codeLogo';
import { CODE_BACK, CODE_FRAME, type QrEyeStyle, type VectorCodeSpec } from '@/model/VectorCode';
import {
  VECTOR_ELLIPSE_KAPPA,
  createVectorFill,
  createVectorStroke,
  type VectorContent,
  type VectorShape,
  type VectorSubpath,
} from '@/model/VectorContent';

import { encodeBarcode, formatQrPayload, type EncodedBarcode } from './barcodes';
import { letterLines } from './codeLetters';
import { encodeQr, type QrMatrix } from './qrEncode';

/** Where a code stands, its clear border included. The height follows from the width. */
export interface CodePlace {
  readonly x: number;
  readonly y: number;
  readonly w: number;
}

export interface BuiltCode {
  readonly content: VectorContent;
  /** What a phone or a shop's scanner should read. */
  readonly payload: string;
  /** Dots across, the clear border included. */
  readonly dots: number;
  /** Its height over its width. */
  readonly tall: number;
}

/** The clear border a phone needs around a QR code, in dots. */
const QR_BORDER = 4;
/** With a logo a code has at least this many rows of dots (version 4): in a smaller one it would hide too many. */
const SMALLEST_WITH_LOGO = 4;
/** How a barcode is laid out from top to bottom, in dots. The long bars reach down between the digits. */
const BARS = { top: 4, bottom: 37, longBottom: 41.5, letters: 38.5, letterHeight: 8.5, all: 50 };

function box(x: number, y: number, w: number, h: number): VectorSubpath {
  return { closed: true, anchors: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] };
}

/** A box with round corners; a circle when the corners take it all. */
function roundBox(x: number, y: number, size: number, corner: number): VectorSubpath {
  const far = size - corner, k = corner * VECTOR_ELLIPSE_KAPPA;
  return {
    closed: true,
    anchors: [
      { x: x + corner, y, hIn: { x: x + corner - k, y } },
      { x: x + far, y, hOut: { x: x + far + k, y } },
      { x: x + size, y: y + corner, hIn: { x: x + size, y: y + corner - k } },
      { x: x + size, y: y + far, hOut: { x: x + size, y: y + far + k } },
      { x: x + far, y: y + size, hIn: { x: x + far + k, y: y + size } },
      { x: x + corner, y: y + size, hOut: { x: x + corner - k, y: y + size } },
      { x, y: y + far, hIn: { x, y: y + far + k } },
      { x, y: y + corner, hOut: { x, y: y + corner - k } },
    ],
  };
}

/** Drawn the other way round, a shape is a hole in the one around it. */
function hole({ anchors }: VectorSubpath): VectorSubpath {
  return {
    closed: true,
    anchors: [...anchors].reverse().map(({ x, y, hIn, hOut }) => ({ x, y, ...(hOut ? { hIn: hOut } : {}), ...(hIn ? { hOut: hIn } : {}) })),
  };
}

const CORNER_ROUNDNESS: Readonly<Record<QrEyeStyle, number>> = { square: 0, rounded: 0.25, circle: 0.5 };

function cornerMark(x: number, y: number, dot: number, style: QrEyeStyle): VectorSubpath[] {
  const ring = (inset: number) => {
    const size = (7 - 2 * inset) * dot, roundness = CORNER_ROUNDNESS[style];
    return roundness ? roundBox(x + inset * dot, y + inset * dot, size, size * roundness) : box(x + inset * dot, y + inset * dot, size, size);
  };
  return [ring(0), hole(ring(1)), ring(2)];
}

function filled(id: string, color: string, subpaths: VectorSubpath[]): VectorShape {
  return { id, path: { subpaths }, fill: createVectorFill({ color }), stroke: createVectorStroke() };
}

const back = (spec: VectorCodeSpec, { x, y, w }: CodePlace, h: number): VectorShape[] =>
  spec.backgroundEnabled ? [filled(CODE_BACK, spec.background, [box(x, y, w, h)])] : [];

/** A logo hides dots, so the code around it carries the most spare ones. */
function encodeWithLogo(payload: string): QrMatrix | null {
  const qr = encodeQr(payload, { ecLevel: 'H' });
  return qr && qr.version < SMALLEST_WITH_LOGO ? encodeQr(payload, { ecLevel: 'H', version: SMALLEST_WITH_LOGO }) : qr;
}

function buildQr(spec: VectorCodeSpec, place: CodePlace): BuiltCode | null {
  const payload = formatQrPayload(spec.qrType ?? 'url', spec.fields);
  const qr = payload ? (spec.logo ? encodeWithLogo(payload) : encodeQr(payload)) : null;
  if (!qr) return null;
  const { size } = qr, last = size - 7, dots = size + 2 * QR_BORDER;
  const dot = place.w / dots, left = place.x + QR_BORDER * dot, top = place.y + QR_BORDER * dot;

  // The logo stands on clear ground: every dot it touches, and a third of a dot more, is left out.
  const share = spec.logo && codeLogoShare(spec.logo.ratio);
  const reachX = share ? (share.w * size) / 2 + 0.3 : -1, reachY = share ? (share.h * size) / 2 + 0.3 : -1;
  const underLogo = (row: number, column: number) =>
    Math.abs(column + 0.5 - size / 2) < reachX + 0.5 && Math.abs(row + 0.5 - size / 2) < reachY + 0.5;
  const inCorner = (row: number, column: number) => (row < 7 && (column < 7 || column >= last)) || (row >= last && column < 7);
  const isDark = (row: number, column: number) =>
    column < size && qr.modules[row * size + column] === 1 && !inCorner(row, column) && !underLogo(row, column);

  const marks: VectorSubpath[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (!isDark(row, column)) continue;
      const x = left + column * dot, y = top + row * dot;
      if (spec.dotStyle === 'round') {
        marks.push(roundBox(x + 0.04 * dot, y + 0.04 * dot, 0.92 * dot, 0.46 * dot));
        continue;
      }
      const start = column;
      while (isDark(row, column + 1)) column += 1;
      // A hair taller than its row, so that no thin line shows between two rows.
      marks.push(box(x, y, (column - start + 1) * dot, 1.03 * dot));
    }
  }
  const style = spec.eyeStyle ?? 'square';
  const corners = [[0, 0], [last, 0], [0, last]].flatMap(([column, row]) => cornerMark(left + column! * dot, top + row! * dot, dot, style));
  return {
    content: {
      shapes: [...back(spec, place, place.w), filled(CODE_FRAME, spec.foreground, corners), filled('code-dots', spec.foreground, marks)],
      code: spec,
    },
    payload, dots, tall: 1,
  };
}

/** The words under the bars: `[character, dots from the first bar, width, share of the full height]`. */
function lettersUnder({ bars, displayText, kind }: EncodedBarcode): (readonly [string, number, number, number])[] {
  const characters = [...displayText];
  if (kind === 'ean13') return characters.map((digit, i) => [digit, i === 0 ? -8.5 : i < 7 ? i * 7 - 3.3 : i * 7 + 1.7, 5.6, 1]);
  if (kind === 'upca') {
    return characters.map((digit, i) => (i === 0 ? [digit, -7.5, 4.6, 0.82] : i === 11 ? [digit, 97.5, 4.6, 0.82] : [digit, i * 7 + (i < 6 ? 3.8 : 8.8), 5.4, 1]));
  }
  const width = Math.min(5.3, bars.length / (characters.length * 1.28)), step = width * 1.25;
  const start = (bars.length - step * characters.length + step - width) / 2;
  return characters.map((character, i) => [character, start + i * step, width, 1]);
}

function buildBarcode(spec: VectorCodeSpec, place: CodePlace): BuiltCode | null {
  const barcode = spec.kind === 'qr' ? null : encodeBarcode(spec.kind, spec.fields.value ?? '');
  if (!barcode) return null;
  const { bars, displayText, guardMask, quietLeft, quietRight } = barcode;
  const dots = quietLeft + bars.length + quietRight, dot = place.w / dots, h = BARS.all * dot, left = place.x + quietLeft * dot;

  const drawn: VectorSubpath[] = [];
  for (let start = 0, end = 0; start < bars.length; start = end) {
    while (end < bars.length && bars[end] === bars[start] && guardMask[end] === guardMask[start]) end += 1;
    const bottom = guardMask[start] ? BARS.longBottom : BARS.bottom;
    if (bars[start] === '1') drawn.push(box(left + start * dot, place.y + BARS.top * dot, (end - start) * dot, (bottom - BARS.top) * dot));
  }
  const letters = lettersUnder(barcode).flatMap(([character, across, width, tall]) => letterLines(
    character, left + across * dot, place.y + (BARS.letters + (1 - tall) * BARS.letterHeight) * dot, width * dot, tall * BARS.letterHeight * dot,
  ));
  const shapes = [...back(spec, place, h), filled(CODE_FRAME, spec.foreground, drawn), {
    id: 'code-letters', path: { subpaths: letters }, fill: createVectorFill({ enabled: false }),
    stroke: createVectorStroke({ color: spec.foreground, width: dot, enabled: true }),
  }];
  return { content: { shapes, code: { ...spec, fields: { value: displayText } } }, payload: displayText, dots, tall: BARS.all / dots };
}

/** Null when there is nothing to hold yet, or too much of it. */
export function buildCode(spec: VectorCodeSpec, place: CodePlace): BuiltCode | null {
  return spec.kind === 'qr' ? buildQr(spec, place) : buildBarcode(spec, place);
}

function frameOf(content: VectorContent): CodePlace | null {
  const points = content.shapes.find((shape) => shape.id === CODE_FRAME)?.path.subpaths.flatMap((subpath) => subpath.anchors);
  if (!points?.length) return null;
  const xs = points.map((point) => point.x), x = Math.min(...xs);
  return { x, y: Math.min(...points.map((point) => point.y)), w: Math.max(...xs) - x };
}

/** Where a kept code stands in its layer: its marks, against the same marks drawn at a known place. */
export function codePlaceOf(content: VectorContent): CodePlace | null {
  const known = content.code ? buildCode(content.code, { x: 0, y: 0, w: 1000 }) : null;
  const here = known && frameOf(known.content), there = frameOf(content);
  if (!here || !there || !(there.w > 0)) return null;
  const scale = there.w / here.w;
  return { x: there.x - here.x * scale, y: there.y - here.y * scale, w: 1000 * scale };
}
