/**
 * Converts QR matrices and 1D barcodes into sharp, scalable `VectorContent`
 * shapes (with crisp geometric vector digits for barcodes and three corner-eye
 * styles + square/round modules + center logo clearance for QR codes).
 */
import {
  VECTOR_ELLIPSE_KAPPA,
  type QrDotStyle,
  type QrEcLevel,
  type QrEyeStyle,
  type VectorAnchor,
  type VectorCodeSpec,
  type VectorContent,
  type VectorShape,
  type VectorSubpath,
} from '@/model/VectorContent';

import { encodeBarcode, formatQrPayload, type EncodedBarcode } from './barcodes';
import { encodeQr, type QrMatrix } from './qrEncode';

export interface CodeBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const NO_STROKE = { color: '#000000', alpha: 1, width: 0, enabled: false } as const;
const NO_FILL = { color: '#000000', alpha: 1, enabled: false } as const;

function rectSubpath(x: number, y: number, w: number, h: number): VectorSubpath {
  return {
    closed: true,
    anchors: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}

function roundedRectSubpath(x: number, y: number, w: number, h: number, radius: number): VectorSubpath {
  const r = Math.min(radius, w / 2, h / 2);
  if (r <= 1e-4) return rectSubpath(x, y, w, h);
  const k = r * VECTOR_ELLIPSE_KAPPA;
  return {
    closed: true,
    anchors: [
      { x: x + r, y, hIn: { x: x + r - k, y } },
      { x: x + w - r, y, hOut: { x: x + w - r + k, y } },
      { x: x + w, y: y + r, hIn: { x: x + w, y: y + r - k } },
      { x: x + w, y: y + h - r, hOut: { x: x + w, y: y + h - r + k } },
      { x: x + w - r, y: y + h, hIn: { x: x + w - r + k, y: y + h } },
      { x: x + r, y: y + h, hOut: { x: x + r - k, y: y + h } },
      { x, y: y + h - r, hIn: { x, y: y + h - r + k } },
      { x, y: y + r, hOut: { x, y: y + r - k } },
    ],
  };
}

function circleSubpath(cx: number, cy: number, r: number): VectorSubpath {
  const k = r * VECTOR_ELLIPSE_KAPPA;
  return {
    closed: true,
    anchors: [
      { x: cx + r, y: cy, hIn: { x: cx + r, y: cy - k }, hOut: { x: cx + r, y: cy + k } },
      { x: cx, y: cy + r, hIn: { x: cx + k, y: cy + r }, hOut: { x: cx - k, y: cy + r } },
      { x: cx - r, y: cy, hIn: { x: cx - r, y: cy + k }, hOut: { x: cx - r, y: cy - k } },
      { x: cx, y: cy - r, hIn: { x: cx - k, y: cy - r }, hOut: { x: cx + k, y: cy - r } },
    ],
  };
}

/** Invert subpath winding (CW -> CCW) so nonzero fill punches clean holes on any background. */
function reverseSubpath(sub: VectorSubpath): VectorSubpath {
  const anchors: VectorAnchor[] = [...sub.anchors].reverse().map((a) => ({
    x: a.x,
    y: a.y,
    ...(a.hOut ? { hIn: { ...a.hOut } } : {}),
    ...(a.hIn ? { hOut: { ...a.hIn } } : {}),
  }));
  return { closed: sub.closed, anchors };
}

function eyeSubpaths(ox: number, oy: number, mod: number, style: QrEyeStyle): VectorSubpath[] {
  const s7 = 7 * mod;
  const s5 = 5 * mod;
  const s3 = 3 * mod;
  if (style === 'circle') {
    const cx = ox + 3.5 * mod;
    const cy = oy + 3.5 * mod;
    return [
      circleSubpath(cx, cy, 3.5 * mod),
      reverseSubpath(circleSubpath(cx, cy, 2.5 * mod)),
      circleSubpath(cx, cy, 1.5 * mod),
    ];
  }
  if (style === 'rounded') {
    return [
      roundedRectSubpath(ox, oy, s7, s7, 1.75 * mod),
      reverseSubpath(roundedRectSubpath(ox + mod, oy + mod, s5, s5, 1.15 * mod)),
      roundedRectSubpath(ox + 2 * mod, oy + 2 * mod, s3, s3, 0.75 * mod),
    ];
  }
  return [
    rectSubpath(ox, oy, s7, s7),
    reverseSubpath(rectSubpath(ox + mod, oy + mod, s5, s5)),
    rectSubpath(ox + 2 * mod, oy + 2 * mod, s3, s3),
  ];
}

function isFinderModule(r: number, c: number, size: number): boolean {
  return (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);
}

/** Effective error correction level: automatically raised to H when a center logo is attached. */
export function effectiveQrEcLevel(spec: Pick<VectorCodeSpec, 'ecLevel' | 'logo'>): QrEcLevel {
  return spec.logo ? 'H' : (spec.ecLevel ?? 'M');
}

export interface BuiltCodeResult {
  readonly content: VectorContent;
  readonly payload: string;
  readonly qr?: QrMatrix;
  readonly barcode?: EncodedBarcode;
  readonly modulePx: number;
  readonly quietModulesLeft: number;
  readonly quietModulesRight: number;
  readonly quietModulesTop: number;
  readonly quietModulesBottom: number;
  readonly totalModulesX: number;
  readonly totalModulesY: number;
}

/**
 * Complete 0..6 x 0..10 stroke glyph font for all printable ASCII (33..126):
 * digits, distinct uppercase and lowercase letters, and every ASCII symbol so
 * Code 128 captions always match what scanners read. Polylines are separated
 * by `;`, points by `,` as `x y` pairs in a 6×10 cell.
 */
const GLYPH_STROKES: Readonly<Record<string, string>> = {
  '0': '2 1,4 1,5.1 2.1,5.1 7.9,4 9,2 9,0.9 7.9,0.9 2.1,2 1',
  '1': '2 2.2,3.5 1,3.5 9;1.5 9,5.5 9',
  '2': '1 2.5,2 1,4.5 1,5.2 2.2,5.2 3.8,1 9,5.5 9',
  '3': '1 1.8,2.2 1,4.2 1,5.2 2,5.2 3.6,4 4.8,2.4 4.8;4 4.8,5.4 6,5.4 7.8,4.2 9,2 9,1 8.2',
  '4': '4.6 9,4.6 1,0.8 6.4,5.6 6.4',
  '5': '5.2 1,1.2 1,1.2 4.6,4 4.6,5.3 5.8,5.3 7.8,4.1 9,1.8 9,1 8.2',
  '6': '4.8 1.4,3.8 1,2 1,1 2.4,1 7.6,2 9,4.2 9,5.2 7.8,5.2 5.8,4.2 4.6,2 4.6,1 5.6',
  '7': '1 1,5.4 1,2.4 9',
  '8': '2 4.8,1 3.8,1 2,2 1,4.2 1,5.2 2,5.2 3.8,4.2 4.8,2 4.8,1 5.8,1 7.8,2 9,4.2 9,5.2 7.8,5.2 5.8,4.2 4.8',
  '9': '1.2 8.6,2.2 9,4 9,5.2 7.6,5.2 2.4,4.2 1,2 1,1 2.2,1 4.2,2 5.4,4.2 5.4,5.2 4.4',
  A: '0.8 9,3 1,5.2 9;1.6 6.4,4.4 6.4',
  B: '1 9,1 1,4 1,5 2,5 3.8,4 4.8,1 4.8;4 4.8,5.2 5.8,5.2 7.8,4.2 9,1 9',
  C: '5.2 2.2,4.2 1,2 1,1 2.2,1 7.8,2 9,4.2 9,5.2 7.8',
  D: '1 9,1 1,3.6 1,5.2 2.6,5.2 7.4,3.6 9,1 9',
  E: '5 1,1 1,1 9,5 9;1 4.8,4.2 4.8',
  F: '5 1,1 1,1 9;1 4.8,4.2 4.8',
  G: '5.2 2.2,4.2 1,2 1,1 2.2,1 7.8,2 9,4.2 9,5.2 7.8,5.2 5.4,3.2 5.4',
  H: '1 1,1 9;5 1,5 9;1 4.8,5 4.8',
  I: '1.8 1,4.2 1;3 1,3 9;1.8 9,4.2 9',
  J: '4.8 1,4.8 7.6,3.6 9,2 9,1 7.8',
  K: '1 1,1 9;5.2 1,1 5.2,5.2 9',
  L: '1 1,1 9,5.2 9',
  M: '0.8 9,0.8 1,3 5.5,5.2 1,5.2 9',
  N: '1 9,1 1,5 9,5 1',
  O: '2 1,4 1,5.2 2.2,5.2 7.8,4 9,2 9,0.8 7.8,0.8 2.2,2 1',
  P: '1 9,1 1,4 1,5.2 2.2,5.2 4,4 5.2,1 5.2',
  Q: '2 1,4 1,5.2 2.2,5.2 7.8,4 9,2 9,0.8 7.8,0.8 2.2,2 1;3.6 7,5.4 9.2',
  R: '1 9,1 1,4 1,5.2 2.2,5.2 4,4 5.2,1 5.2;3.4 5.2,5.2 9',
  S: '5.2 2,4.2 1,2 1,1 2,1 3.6,2 4.6,4.2 5.2,5.2 6.2,5.2 8,4.2 9,2 9,1 8',
  T: '0.6 1,5.4 1;3 1,3 9',
  U: '1 1,1 7.8,2.2 9,3.8 9,5 7.8,5 1',
  V: '0.8 1,3 9,5.2 1',
  W: '0.6 1,1.8 9,3 4.6,4.2 9,5.4 1',
  X: '0.8 1,5.2 9;5.2 1,0.8 9',
  Y: '0.8 1,3 5,5.2 1;3 5,3 9',
  Z: '0.8 1,5.2 1,0.8 9,5.2 9',
  a: '1.4 4.4,2.4 3.6,4.2 3.6,5 4.4,5 9;5 6,2 6,1 6.8,1 8.2,2 9,4.2 9,5 8.2',
  b: '1.2 1,1.2 9;1.2 4.8,2.2 3.6,4 3.6,5 4.8,5 7.8,4 9,2.2 9,1.2 7.8',
  c: '5 4.6,4 3.6,2.2 3.6,1.2 4.8,1.2 7.8,2.2 9,4 9,5 8',
  d: '4.8 1,4.8 9;4.8 4.8,3.8 3.6,2 3.6,1 4.8,1 7.8,2 9,3.8 9,4.8 7.8',
  e: '1.2 6.2,5 6.2,5 4.8,4 3.6,2.2 3.6,1.2 4.8,1.2 7.8,2.2 9,4.2 9,5 8.2',
  f: '4.6 1.2,3.6 1,2.8 1.8,2.8 9;1.4 4.2,4.4 4.2',
  g: '4.8 3.6,4.8 9.6,3.8 10.6,2 10.6,1.2 9.8;4.8 4.8,3.8 3.6,2 3.6,1 4.8,1 7.6,2 8.8,3.8 8.8,4.8 7.6',
  h: '1.2 1,1.2 9;1.2 5,2.2 3.6,4 3.6,4.8 4.6,4.8 9',
  i: '3 1.4,3 2;2.2 3.8,3 3.8,3 9;2 9,4.2 9',
  j: '3.8 1.4,3.8 2;2.8 3.8,3.8 3.8,3.8 9.6,2.8 10.6,1.6 10.6,1 9.8',
  k: '1.2 1,1.2 9;4.8 3.6,1.2 6.6,5 9',
  l: '2.2 1,3 1,3 9;2 9,4.2 9',
  m: '0.8 9,0.8 3.6;0.8 4.8,1.6 3.6,2.6 3.6,3 4.6,3 9;3 4.6,3.8 3.6,4.8 3.6,5.2 4.6,5.2 9',
  n: '1.2 9,1.2 3.6;1.2 4.8,2.2 3.6,4 3.6,4.8 4.6,4.8 9',
  o: '2.2 3.6,3.8 3.6,5 4.8,5 7.8,3.8 9,2.2 9,1 7.8,1 4.8,2.2 3.6',
  p: '1.2 3.6,1.2 10.6;1.2 4.8,2.2 3.6,4 3.6,5 4.8,5 7.6,4 8.8,2.2 8.8,1.2 7.6',
  q: '4.8 3.6,4.8 10.6;4.8 4.8,3.8 3.6,2 3.6,1 4.8,1 7.6,2 8.8,3.8 8.8,4.8 7.6',
  r: '1.6 9,1.6 3.6;1.6 5.2,2.6 3.6,4.2 3.6,4.8 4.2',
  s: '4.8 4.4,3.8 3.6,2 3.6,1.2 4.4,1.2 5.4,2.2 6,4 6.5,5 7.2,5 8.2,4 9,2 9,1.2 8.2',
  t: '2.8 1.6,2.8 8.2,3.6 9,4.6 9;1.4 3.8,4.4 3.8',
  u: '1.2 3.6,1.2 7.8,2 9,3.8 9,4.8 7.8,4.8 3.6;4.8 7.8,4.8 9',
  v: '1 3.6,3 9,5 3.6',
  w: '0.6 3.6,1.8 9,3 5.4,4.2 9,5.4 3.6',
  x: '1 3.6,5 9;5 3.6,1 9',
  y: '1 3.6,3 8.6;5 3.6,2.2 10.6,1.2 10.6',
  z: '1 3.6,5 3.6,1 9,5 9',
  '!': '3 1,3 6.6;3 8.4,3 9',
  '"': '2 1,2 3.2;4 1,4 3.2',
  '#': '2 1.5,1.4 8.5;4.4 1.5,3.8 8.5;0.8 3.6,5.2 3.6;0.6 6.4,5 6.4',
  '$': '4.8 2.4,3.8 1.6,2 1.6,1.2 2.6,1.2 4,2.2 4.8,4 5.2,5 6.2,5 7.6,4 8.4,2 8.4,1 7.6;3 0.6,3 9.4',
  '%': '1 8.5,5 1.5;1.4 1.8,2.2 1.8,2.2 2.8,1.4 2.8,1.4 1.8;3.8 7.2,4.6 7.2,4.6 8.2,3.8 8.2,3.8 7.2',
  '&': '5.2 9,1.4 4.2,1.4 2.2,2.4 1.2,3.8 1.2,4.6 2,4.6 3.4,1 6.2,1 8,2 9,3.6 9,5.2 6.6',
  "'": '3 1,2.6 3.2',
  '(': '4 1,2.2 3,2.2 7,4 9',
  ')': '2 1,3.8 3,3.8 7,2 9',
  '*': '3 2.4,3 7.6;1 3.8,5 6.2;5 3.8,1 6.2',
  '+': '3 2.8,3 7.2;1 5,5 5',
  ',': '3.2 8.2,2.4 10',
  '-': '1.2 5,4.8 5',
  '.': '2.8 8.4,3.2 8.4,3.2 9,2.8 9,2.8 8.4',
  '/': '1.2 9,4.8 1',
  ':': '3 3,3 3.4;3 7.6,3 8',
  ';': '3.2 3,3.2 3.4;3.2 7.6,2.4 9.8',
  '<': '4.8 2.4,1.2 5,4.8 7.6',
  '=': '1 3.8,5 3.8;1 6.4,5 6.4',
  '>': '1.2 2.4,4.8 5,1.2 7.6',
  '?': '1.4 2.6,2.2 1.2,4 1.2,5 2.2,5 3.6,3 5,3 6.6;3 8.4,3 9',
  '@': '4.4 8.8,2.2 9,1 7.6,1 2.8,2.4 1.2,4.2 1.2,5.2 2.6,5.2 6.4,4.4 7.2,3.8 6.4,3.8 3.6,2.4 3.6,1.8 4.4,1.8 6.4,2.6 7.2,3.8 6.4',
  '[': '4.2 1,2 1,2 9,4.2 9',
  '\\': '1.2 1,4.8 9',
  ']': '1.8 1,4 1,4 9,1.8 9',
  '^': '1.2 3.8,3 1.2,4.8 3.8',
  '_': '0.8 9.2,5.2 9.2',
  '`': '2.2 1,3.6 2.8',
  '{': '4.4 1,3.2 1.6,3.2 4.2,2 5,3.2 5.8,3.2 8.4,4.4 9',
  '|': '3 0.8,3 9.2',
  '}': '1.6 1,2.8 1.6,2.8 4.2,4 5,2.8 5.8,2.8 8.4,1.6 9',
  '~': '0.8 5.6,1.8 4.2,3 5,4.2 5.8,5.2 4.4',
};

function appendGlyphSubpaths(
  out: VectorSubpath[],
  ch: string,
  x: number,
  y: number,
  cellW: number,
  cellH: number,
): void {
  const def = GLYPH_STROKES[ch];
  if (!def) return;
  const sx = cellW / 6;
  const sy = cellH / 10;
  for (const stroke of def.split(';')) {
    const anchors: VectorAnchor[] = stroke.split(',').map((pt) => {
      const [px, py] = pt.trim().split(' ');
      return { x: x + Number(px) * sx, y: y + Number(py) * sy };
    });
    if (anchors.length >= 2) out.push({ closed: false, anchors });
  }
}

function buildQrVector(spec: VectorCodeSpec, box: CodeBox): BuiltCodeResult | null {
  const payload = formatQrPayload(spec.qrType ?? 'url', spec.fields);
  if (!payload) return null;
  const ecLevel = effectiveQrEcLevel(spec);
  const qr = encodeQr(payload, { ecLevel });
  if (!qr) return null;

  const qz = Math.max(0, Math.round(spec.quietZone ?? 4));
  const totalMods = qr.size + 2 * qz;
  const side = Math.min(box.w, box.h);
  const mod = side / totalMods;
  const originX = box.x + (box.w - side) / 2;
  const originY = box.y + (box.h - side) / 2;
  const matX = originX + qz * mod;
  const matY = originY + qz * mod;

  const shapes: VectorShape[] = [];
  if (spec.backgroundEnabled) {
    shapes.push({
      id: 'qr-bg',
      path: { subpaths: [rectSubpath(originX, originY, side, side)] },
      fill: { color: spec.background, alpha: 1, enabled: true },
      stroke: { ...NO_STROKE },
    });
  }

  // Three corner eyes in chosen style.
  const eyeStyle: QrEyeStyle = spec.eyeStyle ?? 'square';
  const eyePaths: VectorSubpath[] = [
    ...eyeSubpaths(matX, matY, mod, eyeStyle),
    ...eyeSubpaths(matX + (qr.size - 7) * mod, matY, mod, eyeStyle),
    ...eyeSubpaths(matX, matY + (qr.size - 7) * mod, mod, eyeStyle),
  ];
  shapes.push({
    id: 'qr-eyes',
    path: { subpaths: eyePaths },
    fill: { color: spec.foreground, alpha: 1, enabled: true },
    stroke: { ...NO_STROKE },
  });

  // Compute centered logo clearance window (in modules) when a logo is present.
  let logoMin = Infinity;
  let logoMax = -Infinity;
  let logoPadRect: { x: number; y: number; w: number; h: number } | null = null;
  if (spec.logo) {
    const scale = Math.min(0.24, Math.max(0.1, spec.logo.scale));
    const padSpan = Math.min(Math.floor(qr.size * scale) + 2, Math.floor(qr.size * 0.28));
    const half = Math.floor(padSpan / 2);
    const mid = Math.floor(qr.size / 2);
    logoMin = Math.max(8, mid - half);
    logoMax = Math.min(qr.size - 9, mid + half);
    if (logoMax >= logoMin) {
      const span = logoMax - logoMin + 1;
      logoPadRect = {
        x: matX + logoMin * mod - mod * 0.2,
        y: matY + logoMin * mod - mod * 0.2,
        w: span * mod + mod * 0.4,
        h: span * mod + mod * 0.4,
      };
    }
  }

  const inLogo = (r: number, c: number) => r >= logoMin && r <= logoMax && c >= logoMin && c <= logoMax;

  // Data, alignment, timing, format, and version modules.
  const dotStyle: QrDotStyle = spec.dotStyle ?? 'square';
  const dotPaths: VectorSubpath[] = [];
  if (dotStyle === 'round') {
    const radius = mod * 0.46;
    for (let r = 0; r < qr.size; r += 1) {
      for (let c = 0; c < qr.size; c += 1) {
        if (!qr.modules[r * qr.size + c] || isFinderModule(r, c, qr.size) || inLogo(r, c)) continue;
        dotPaths.push(circleSubpath(matX + (c + 0.5) * mod, matY + (r + 0.5) * mod, radius));
      }
    }
  } else {
    // Merge contiguous horizontal dark runs to avoid hairline anti-aliasing seams and keep paths compact.
    const bleed = Math.min(0.03 * mod, 0.25);
    for (let r = 0; r < qr.size; r += 1) {
      let c = 0;
      while (c < qr.size) {
        if (!qr.modules[r * qr.size + c] || isFinderModule(r, c, qr.size) || inLogo(r, c)) {
          c += 1;
          continue;
        }
        const start = c;
        while (c < qr.size && qr.modules[r * qr.size + c] && !isFinderModule(r, c, qr.size) && !inLogo(r, c)) {
          c += 1;
        }
        dotPaths.push(rectSubpath(
          matX + start * mod,
          matY + r * mod,
          (c - start) * mod,
          mod + bleed,
        ));
      }
    }
  }

  if (dotPaths.length > 0) {
    shapes.push({
      id: 'qr-dots',
      path: { subpaths: dotPaths },
      fill: { color: spec.foreground, alpha: 1, enabled: true },
      stroke: { ...NO_STROKE },
    });
  }

  if (logoPadRect && spec.backgroundEnabled) {
    shapes.push({
      id: 'qr-logo-pad',
      path: { subpaths: [roundedRectSubpath(logoPadRect.x, logoPadRect.y, logoPadRect.w, logoPadRect.h, mod * 0.8)] },
      fill: { color: spec.background, alpha: 1, enabled: true },
      stroke: { ...NO_STROKE },
    });
  }

  const normalizedSpec: VectorCodeSpec = {
    ...spec,
    ecLevel,
    dotStyle,
    eyeStyle,
    quietZone: qz,
  };

  return {
    content: { shapes, code: normalizedSpec },
    payload,
    qr,
    modulePx: mod,
    quietModulesLeft: qz,
    quietModulesRight: qz,
    quietModulesTop: qz,
    quietModulesBottom: qz,
    totalModulesX: totalMods,
    totalModulesY: totalMods,
  };
}

function buildBarcodeVector(spec: VectorCodeSpec, box: CodeBox): BuiltCodeResult | null {
  if (spec.kind === 'qr') return null;
  const barcode = encodeBarcode(spec.kind, spec.fields.value ?? '');
  if (!barcode) return null;

  const qLeft = spec.quietZone !== undefined ? Math.max(0, Math.round(spec.quietZone)) : barcode.quietLeft;
  const qRight = spec.quietZone !== undefined ? Math.max(0, Math.round(spec.quietZone)) : barcode.quietRight;
  const totalMods = qLeft + barcode.bars.length + qRight;
  const mod = box.w / totalMods;
  const padTop = Math.max(4, mod * 4);
  const padBottom = Math.max(4, mod * 3);
  const digitH = Math.max(10, Math.min(box.h * 0.22, mod * 11));
  const guardExtra = barcode.kind === 'code128' ? 0 : digitH * 0.48;
  const barTop = box.y + padTop;
  const barH = Math.max(16, box.h - padTop - padBottom - digitH - mod * 1.5);
  const barStartX = box.x + qLeft * mod;

  const shapes: VectorShape[] = [];
  if (spec.backgroundEnabled) {
    shapes.push({
      id: 'code-bg',
      path: { subpaths: [rectSubpath(box.x, box.y, box.w, box.h)] },
      fill: { color: spec.background, alpha: 1, enabled: true },
      stroke: { ...NO_STROKE },
    });
  }

  // Merge contiguous runs of dark bars that share the same guard height.
  const barSubpaths: VectorSubpath[] = [];
  let i = 0;
  while (i < barcode.bars.length) {
    if (barcode.bars[i] !== '1') {
      i += 1;
      continue;
    }
    const isGuard = barcode.guardMask[i] === 1;
    const start = i;
    while (i < barcode.bars.length && barcode.bars[i] === '1' && (barcode.guardMask[i] === 1) === isGuard) {
      i += 1;
    }
    barSubpaths.push(rectSubpath(
      barStartX + start * mod,
      barTop,
      (i - start) * mod,
      barH + (isGuard ? guardExtra : 0),
    ));
  }
  shapes.push({
    id: 'code-bars',
    path: { subpaths: barSubpaths },
    fill: { color: spec.foreground, alpha: 1, enabled: true },
    stroke: { ...NO_STROKE },
  });

  // Human-readable digits/characters drawn as crisp vector strokes below the bars.
  const textSubpaths: VectorSubpath[] = [];
  const textY = barTop + barH + mod * 1.4;
  const text = barcode.displayText;

  if (barcode.kind === 'ean13') {
    const cellW = 5.6 * mod;
    appendGlyphSubpaths(textSubpaths, text[0]!, barStartX - 8.5 * mod, textY, cellW, digitH);
    for (let d = 0; d < 6; d += 1) {
      appendGlyphSubpaths(textSubpaths, text[1 + d]!, barStartX + (3.7 + d * 7) * mod, textY, cellW, digitH);
    }
    for (let d = 0; d < 6; d += 1) {
      appendGlyphSubpaths(textSubpaths, text[7 + d]!, barStartX + (50.7 + d * 7) * mod, textY, cellW, digitH);
    }
  } else if (barcode.kind === 'upca') {
    const cellW = 5.4 * mod;
    const outerH = digitH * 0.82;
    const outerY = textY + digitH * 0.16;
    appendGlyphSubpaths(textSubpaths, text[0]!, barStartX - 7.5 * mod, outerY, cellW * 0.85, outerH);
    for (let d = 0; d < 5; d += 1) {
      appendGlyphSubpaths(textSubpaths, text[1 + d]!, barStartX + (10.8 + d * 7) * mod, textY, cellW, digitH);
    }
    for (let d = 0; d < 5; d += 1) {
      appendGlyphSubpaths(textSubpaths, text[6 + d]!, barStartX + (50.8 + d * 7) * mod, textY, cellW, digitH);
    }
    appendGlyphSubpaths(textSubpaths, text[11]!, barStartX + 97.5 * mod, outerY, cellW * 0.85, outerH);
  } else {
    const maxW = barcode.bars.length * mod;
    const cellW = Math.min(digitH * 0.62, maxW / Math.max(1, text.length * 1.28));
    const step = cellW * 1.25;
    const totalW = step * text.length - (step - cellW);
    const startX = barStartX + (maxW - totalW) / 2;
    for (let k = 0; k < text.length; k += 1) {
      appendGlyphSubpaths(textSubpaths, text[k]!, startX + k * step, textY, cellW, digitH);
    }
  }

  if (textSubpaths.length > 0) {
    shapes.push({
      id: 'code-digits',
      path: { subpaths: textSubpaths },
      fill: { ...NO_FILL },
      stroke: {
        color: spec.foreground,
        alpha: 1,
        width: Math.max(1, digitH * 0.12),
        enabled: true,
        cap: 'round',
        join: 'round',
      },
    });
  }

  const normalizedSpec: VectorCodeSpec = {
    ...spec,
    fields: { value: barcode.displayText },
  };

  return {
    content: { shapes, code: normalizedSpec },
    payload: barcode.displayText,
    barcode,
    modulePx: mod,
    quietModulesLeft: qLeft,
    quietModulesRight: qRight,
    quietModulesTop: Math.round(padTop / Math.max(0.5, mod)),
    quietModulesBottom: Math.round(padBottom / Math.max(0.5, mod)),
    totalModulesX: totalMods,
    totalModulesY: Math.round(box.h / Math.max(0.5, mod)),
  };
}

/** Build `VectorContent` for any QR code or 1D barcode inside `box`. */
export function buildCodeVectorContent(spec: VectorCodeSpec, box: CodeBox): BuiltCodeResult | null {
  return spec.kind === 'qr' ? buildQrVector(spec, box) : buildBarcodeVector(spec, box);
}

function shapeAnchorBounds(shape: VectorShape | undefined): CodeBox | null {
  if (!shape) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const sub of shape.path.subpaths) {
    for (const a of sub.anchors) {
      if (a.x < minX) minX = a.x;
      if (a.y < minY) minY = a.y;
      if (a.x > maxX) maxX = a.x;
      if (a.y > maxY) maxY = a.y;
    }
  }
  return maxX > minX && maxY > minY ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null;
}

/**
 * Recover the full `CodeBox` (including quiet zones) in the layer's source
 * coordinate space so editing a rotated, flipped, or borderless code never
 * collapses or shrinks it.
 */
export function sourceBoxFromCodeVector(content: VectorContent): CodeBox | null {
  const spec = content.code;
  if (!spec) return null;

  const bg = shapeAnchorBounds(content.shapes.find((s) => s.id === 'qr-bg' || s.id === 'code-bg'));
  if (bg) return bg;

  if (spec.kind === 'qr') {
    const eyes = shapeAnchorBounds(content.shapes.find((s) => s.id === 'qr-eyes'));
    if (!eyes) return null;
    const payload = formatQrPayload(spec.qrType ?? 'url', spec.fields);
    const qr = payload ? encodeQr(payload, { ecLevel: effectiveQrEcLevel(spec) }) : null;
    const qz = Math.max(0, Math.round(spec.quietZone ?? 4));
    if (!qr || qz === 0) return eyes;
    const matSide = Math.min(eyes.w, eyes.h);
    const mod = matSide / qr.size;
    const fullSide = (qr.size + 2 * qz) * mod;
    return {
      x: eyes.x + (eyes.w - matSide) / 2 - qz * mod,
      y: eyes.y + (eyes.h - matSide) / 2 - qz * mod,
      w: fullSide,
      h: fullSide,
    };
  }

  const bars = shapeAnchorBounds(content.shapes.find((s) => s.id === 'code-bars'));
  if (!bars) return null;
  const barcode = encodeBarcode(spec.kind, spec.fields.value ?? '');
  if (!barcode) return bars;
  const qLeft = spec.quietZone !== undefined ? Math.max(0, Math.round(spec.quietZone)) : barcode.quietLeft;
  const qRight = spec.quietZone !== undefined ? Math.max(0, Math.round(spec.quietZone)) : barcode.quietRight;
  const mod = bars.w / barcode.bars.length;
  const padTop = Math.max(4, mod * 4);
  const padBottom = Math.max(4, mod * 3);
  const digitCoeff = barcode.kind === 'code128' ? 1 : 0.52;
  const baseH = bars.h + padTop + padBottom + mod * 1.5;
  // Invert buildBarcodeVector's `digitH = Math.max(10, Math.min(h * 0.22, mod * 11))`.
  const maxDigitH = Math.max(10, mod * 11);
  const hMax = baseH + digitCoeff * maxDigitH;
  const hMin = baseH + digitCoeff * 10;
  const hProp = baseH / (1 - digitCoeff * 0.22);
  let fullH = hProp;
  if (hMax * 0.22 >= maxDigitH) fullH = hMax;
  else if (hMin * 0.22 <= 10) fullH = hMin;
  return {
    x: bars.x - qLeft * mod,
    y: bars.y - padTop,
    w: (qLeft + barcode.bars.length + qRight) * mod,
    h: Math.max(bars.h + padTop + padBottom, fullH),
  };
}
