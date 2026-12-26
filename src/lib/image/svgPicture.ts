/** Draws an SVG as a picture: for a brand kit, and for a drawing that a shape layer cannot hold (`svgShapes.ts`). */
import type { Rgba8Pixels } from '@/lib/export/pngWriter';

import { readSrgbExportBitmapPixels } from './readSrgbExportBitmapPixels';

export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** Elements an SVG may draw once every `<use>` is copied out; nested ones multiply, and a few lines can ask for billions. */
const MAX_SVG_ELEMENTS = 200_000;
/** The short namespace names older Illustrator files declare. A longer, nested or linked entity can expand without limit. */
const PLAIN_ENTITY = /<!ENTITY\s+[\w.-]+\s+(["'])[^"'&%<>]{0,100}\1\s*>/g;

/** The file as XML, or null when it is not an SVG. */
export function parseSvgText(text: string): Document | null {
  if ((text.match(/<!ENTITY/gi)?.length ?? 0) !== (text.match(PLAIN_ENTITY)?.length ?? 0)) return null;
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = parsed.documentElement;
  return root.localName !== 'svg' || root.namespaceURI !== SVG_NAMESPACE || parsed.querySelector('parsererror') ? null : parsed;
}

function drawnElements(document: Document): number {
  const counted = new Map<Element, number>();
  const count = (element: Element): number => {
    const known = counted.get(element);
    if (known !== undefined) return known;
    counted.set(element, 0);
    let total = 1;
    for (const child of element.children) total += count(child);
    if (element.localName === 'use') {
      const href = element.getAttribute('href') ?? element.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
      const target = href.startsWith('#') ? document.getElementById(href.slice(1)) : null;
      if (target) total += count(target);
    }
    counted.set(element, total);
    return total;
  };
  return count(document.documentElement);
}

const SVG_ABSOLUTE_UNITS: Readonly<Record<string, number>> = {
  '': 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96,
};

function readSvgLength(raw: string | null): number {
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(raw ?? '');
  if (!match) return 0;
  const scale = SVG_ABSOLUTE_UNITS[match[2]!.toLowerCase()];
  if (scale === undefined) return 0;
  const value = Number(match[1]) * scale;
  return Number.isFinite(value) ? value : 0;
}

interface SvgMatrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

const IDENTITY_MATRIX: SvgMatrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function multiplyMatrix(m: SvgMatrix, n: SvgMatrix): SvgMatrix {
  return {
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
    e: m.a * n.e + m.c * n.f + m.e,
    f: m.b * n.e + m.d * n.f + m.f,
  };
}

function parseSvgTransform(raw: string | null): SvgMatrix | null {
  if (!raw || raw.trim() === '' || raw.trim().toLowerCase() === 'none') return IDENTITY_MATRIX;
  let matrix = IDENTITY_MATRIX;
  let invalid = false;
  const rest = raw.replace(/([a-z]+)\s*\(([^)]*)\)[\s,]*/gi, (_, name: string, list: string) => {
    const values = list.trim().split(/[\s,]+/).filter(Boolean).map((entry) => Number(entry.replace(/(?:px|deg)$/i, '')));
    const kind = name.toLowerCase();
    if (values.length === 0 || !values.every(Number.isFinite)) {
      invalid = true;
      return '';
    }
    const [p = 0, q, r = 0] = values;
    const rad = (p * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    if (kind === 'matrix' && values.length === 6) {
      matrix = multiplyMatrix(matrix, { a: p, b: q!, c: r, d: values[3]!, e: values[4]!, f: values[5]! });
    } else if (kind === 'translate') {
      matrix = multiplyMatrix(matrix, { ...IDENTITY_MATRIX, e: p, f: q ?? 0 });
    } else if (kind === 'scale') {
      matrix = multiplyMatrix(matrix, { ...IDENTITY_MATRIX, a: p, d: q ?? p });
    } else if (kind === 'rotate') {
      const cx = q ?? 0;
      const cy = r;
      matrix = multiplyMatrix(matrix, multiplyMatrix({ a: cos, b: sin, c: -sin, d: cos, e: cx, f: cy }, { ...IDENTITY_MATRIX, e: -cx, f: -cy }));
    } else if (kind === 'skewx') {
      matrix = multiplyMatrix(matrix, { ...IDENTITY_MATRIX, c: Math.tan(rad) });
    } else if (kind === 'skewy') {
      matrix = multiplyMatrix(matrix, { ...IDENTITY_MATRIX, b: Math.tan(rad) });
    } else {
      invalid = true;
    }
    return '';
  });
  return invalid || rest.trim() !== '' ? null : matrix;
}

const NON_RENDERED_SVG_TAGS = new Set([
  'defs', 'pattern', 'clippath', 'mask', 'symbol', 'marker',
  'lineargradient', 'radialgradient', 'filter', 'metadata', 'title', 'desc', 'style', 'script',
]);

function readInlineStyleProperty(el: Element, prop: string): string | null {
  const style = el.getAttribute('style');
  if (!style) return null;
  let matched: string | null = null;
  for (const part of style.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    if (part.slice(0, colon).trim().toLowerCase() === prop) {
      matched = part.slice(colon + 1).replace(/!\s*important/i, '').trim();
    }
  }
  return matched;
}

function readPresentationProperty(el: Element, prop: string): string | null {
  return readInlineStyleProperty(el, prop) ?? el.getAttribute(prop);
}

function readFontSize(raw: string | null, inherited: number): number {
  if (!raw) return inherited;
  const trimmed = raw.trim().toLowerCase();
  const rel = /^([+-]?(?:\d+\.?\d*|\.\d+))(em|%)$/.exec(trimmed);
  if (rel) {
    const num = Number(rel[1]);
    if (Number.isFinite(num) && num > 0) return rel[2] === '%' ? inherited * (num / 100) : inherited * num;
  }
  const abs = readSvgLength(raw);
  return abs > 0 ? abs : inherited;
}

const PATH_NUM_RE = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;
const PATH_CMD_ARGS: Readonly<Record<string, number>> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

function includeSvgPathPoints(data: string, addPoint: (x: number, y: number) => void): boolean {
  let at = 0;
  let anyPoint = false;
  const skip = () => { while (at < data.length && /[\s,]/.test(data[at]!)) at += 1; };
  const readNum = (flag: boolean): number | null => {
    skip();
    if (flag) {
      const ch = data[at];
      if (ch !== '0' && ch !== '1') return null;
      at += 1;
      return Number(ch);
    }
    PATH_NUM_RE.lastIndex = at;
    const match = PATH_NUM_RE.exec(data);
    if (!match) return null;
    at = PATH_NUM_RE.lastIndex;
    const value = Number(match[0]);
    return Number.isFinite(value) ? value : null;
  };
  let cmd = '';
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  const record = (px: number, py: number) => {
    anyPoint = true;
    addPoint(px, py);
  };
  for (skip(); at < data.length; skip()) {
    if (/[a-z]/i.test(data[at]!)) {
      cmd = data[at]!;
      at += 1;
    } else if (!cmd || cmd === 'z' || cmd === 'Z') {
      break;
    }
    const kind = cmd.toLowerCase();
    const count = PATH_CMD_ARGS[kind];
    if (count === undefined) break;
    const vals: number[] = [];
    let ok = true;
    for (let i = 0; i < count; i += 1) {
      const v = readNum(kind === 'a' && (i === 3 || i === 4));
      if (v === null) { ok = false; break; }
      vals.push(v);
    }
    if (!ok) break;
    const rel = cmd === kind;
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    if (kind === 'm') {
      x = sx = ox + vals[0]!;
      y = sy = oy + vals[1]!;
      record(x, y);
      cmd = rel ? 'l' : 'L';
    } else if (kind === 'l') {
      x = ox + vals[0]!;
      y = oy + vals[1]!;
      record(x, y);
    } else if (kind === 'h') {
      x = ox + vals[0]!;
      record(x, y);
    } else if (kind === 'v') {
      y = oy + vals[0]!;
      record(x, y);
    } else if (kind === 'c') {
      record(ox + vals[0]!, oy + vals[1]!);
      record(ox + vals[2]!, oy + vals[3]!);
      x = ox + vals[4]!;
      y = oy + vals[5]!;
      record(x, y);
    } else if (kind === 's' || kind === 'q') {
      record(ox + vals[0]!, oy + vals[1]!);
      x = ox + vals[2]!;
      y = oy + vals[3]!;
      record(x, y);
    } else if (kind === 't') {
      x = ox + vals[0]!;
      y = oy + vals[1]!;
      record(x, y);
    } else if (kind === 'a') {
      const tx = ox + vals[5]!;
      const ty = oy + vals[6]!;
      let rx = Math.abs(vals[0]!);
      let ry = Math.abs(vals[1]!);
      if (rx > 0 && ry > 0 && (x !== tx || y !== ty)) {
        const phi = (vals[2]! * Math.PI) / 180;
        const cos = Math.cos(phi);
        const sin = Math.sin(phi);
        const dx = (x - tx) / 2;
        const dy = (y - ty) / 2;
        const xp = cos * dx + sin * dy;
        const yp = -sin * dx + cos * dy;
        const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
        if (lambda > 1) {
          const s = Math.sqrt(lambda);
          rx *= s;
          ry *= s;
        }
        const denom = rx * rx * yp * yp + ry * ry * xp * xp;
        const factor = denom > 0 ? Math.sqrt(Math.max(0, (rx * rx * ry * ry - denom) / denom)) : 0;
        const sign = (vals[3] === 1) === (vals[4] === 1) ? -1 : 1;
        const cxp = (sign * factor * rx * yp) / ry;
        const cyp = (-sign * factor * ry * xp) / rx;
        const cx = cos * cxp - sin * cyp + (x + tx) / 2;
        const cy = sin * cxp + cos * cyp + (y + ty) / 2;
        const a0 = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx);
        let span = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx) - a0;
        if (vals[4] === 1 && span < 0) span += 2 * Math.PI;
        if (vals[4] === 0 && span > 0) span -= 2 * Math.PI;
        for (let step = 1; step < 8; step += 1) {
          const ang = a0 + (span * step) / 8;
          const ux = rx * Math.cos(ang);
          const uy = ry * Math.sin(ang);
          record(cx + cos * ux - sin * uy, cy + sin * ux + cos * uy);
        }
      }
      x = tx;
      y = ty;
      record(x, y);
    } else if (kind === 'z') {
      x = sx;
      y = sy;
    }
  }
  return anyPoint;
}

/**
 * Estimates a viewBox from rendered children when the root `<svg>` declares no `viewBox`, `width`, or `height`.
 * Keeps the SVG completely off the live DOM (no scripts, no external fetches, no layout engine exposure).
 */
function inferSvgContentBox(parsed: Document, root: Element): { x: number; y: number; width: number; height: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let hasDrawable = false;
  let hasUnmeasuredTransform = false;

  const includePoint = (x: number, y: number, m: SvgMatrix, pad = 0) => {
    const tx = m.a * x + m.c * y + m.e;
    const ty = m.b * x + m.d * y + m.f;
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return;
    const scaleX = Math.hypot(m.a, m.b);
    const scaleY = Math.hypot(m.c, m.d);
    minX = Math.min(minX, tx - pad * scaleX);
    minY = Math.min(minY, ty - pad * scaleY);
    maxX = Math.max(maxX, tx + pad * scaleX);
    maxY = Math.max(maxY, ty + pad * scaleY);
  };

  const includeRect = (x0: number, y0: number, x1: number, y1: number, m: SvgMatrix, pad = 0) => {
    if (![x0, y0, x1, y1].every(Number.isFinite)) return;
    includePoint(x0, y0, m, pad);
    includePoint(x1, y0, m, pad);
    includePoint(x0, y1, m, pad);
    includePoint(x1, y1, m, pad);
  };

  const strokePadding = (el: Element): number => {
    const stroke = readPresentationProperty(el, 'stroke')?.trim().toLowerCase();
    if (!stroke || stroke === 'none' || stroke === 'transparent') return 0;
    return Math.max(0, readSvgLength(readPresentationProperty(el, 'stroke-width')) || 1) / 2;
  };

  const walk = (
    el: Element,
    parentMatrix: SvgMatrix,
    parentFontSize: number,
    parentTextAnchor: 'start' | 'middle' | 'end',
    useDepth: number,
    activeUses: ReadonlySet<Element>,
    allowContainer: boolean,
  ) => {
    if (el.namespaceURI !== SVG_NAMESPACE) return;
    const tag = el.localName.toLowerCase();
    if (!allowContainer && NON_RENDERED_SVG_TAGS.has(tag)) return;
    if (readPresentationProperty(el, 'display')?.trim().toLowerCase() === 'none') return;

    const ownTransform = parseSvgTransform(el.getAttribute('transform') ?? readInlineStyleProperty(el, 'transform'));
    if (!ownTransform) {
      hasUnmeasuredTransform = true;
    }
    const matrix = ownTransform ? multiplyMatrix(parentMatrix, ownTransform) : parentMatrix;
    const fontSize = readFontSize(readPresentationProperty(el, 'font-size'), parentFontSize);
    const rawAnchor = readPresentationProperty(el, 'text-anchor')?.trim().toLowerCase();
    const textAnchor: 'start' | 'middle' | 'end' =
      rawAnchor === 'middle' || rawAnchor === 'end' || rawAnchor === 'start' ? rawAnchor : parentTextAnchor;
    const pad = strokePadding(el);

    if (tag === 'rect' || tag === 'image') {
      hasDrawable = true;
      const x = readSvgLength(el.getAttribute('x'));
      const y = readSvgLength(el.getAttribute('y'));
      const w = readSvgLength(el.getAttribute('width'));
      const h = readSvgLength(el.getAttribute('height'));
      if (w > 0 && h > 0) includeRect(x, y, x + w, y + h, matrix, pad);
    } else if (tag === 'circle') {
      hasDrawable = true;
      const cx = readSvgLength(el.getAttribute('cx'));
      const cy = readSvgLength(el.getAttribute('cy'));
      const r = readSvgLength(el.getAttribute('r'));
      if (r > 0) includeRect(cx - r, cy - r, cx + r, cy + r, matrix, pad);
    } else if (tag === 'ellipse') {
      hasDrawable = true;
      const cx = readSvgLength(el.getAttribute('cx'));
      const cy = readSvgLength(el.getAttribute('cy'));
      const rx = readSvgLength(el.getAttribute('rx'));
      const ry = readSvgLength(el.getAttribute('ry'));
      if (rx > 0 && ry > 0) includeRect(cx - rx, cy - ry, cx + rx, cy + ry, matrix, pad);
    } else if (tag === 'line') {
      hasDrawable = true;
      const linePad = Math.max(pad, 0.5);
      includePoint(readSvgLength(el.getAttribute('x1')), readSvgLength(el.getAttribute('y1')), matrix, linePad);
      includePoint(readSvgLength(el.getAttribute('x2')), readSvgLength(el.getAttribute('y2')), matrix, linePad);
    } else if (tag === 'polygon' || tag === 'polyline') {
      hasDrawable = true;
      const nums = (el.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
      for (let i = 0; i + 1 < nums.length; i += 2) includePoint(nums[i]!, nums[i + 1]!, matrix, pad);
    } else if (tag === 'path') {
      hasDrawable = true;
      const d = el.getAttribute('d');
      if (d) includeSvgPathPoints(d, (px, py) => includePoint(px, py, matrix, pad));
    } else if (tag === 'text') {
      hasDrawable = true;
      const x = readSvgLength(el.getAttribute('x'));
      const y = readSvgLength(el.getAttribute('y'));
      const effectiveSize = Math.max(12, fontSize);
      const chars = Math.max(1, (el.textContent ?? '').trim().length);
      const width = chars * effectiveSize * 0.65;
      const x0 = textAnchor === 'middle' ? x - width / 2 : textAnchor === 'end' ? x - width : x;
      includeRect(x0, y - effectiveSize, x0 + width, y + effectiveSize * 0.35, matrix, pad);
    } else if (tag === 'use') {
      hasDrawable = true;
      if (useDepth < 16) {
        const href = el.getAttribute('href') ?? el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
        const target = href.startsWith('#') ? parsed.getElementById(href.slice(1)) : null;
        if (target && !activeUses.has(target)) {
          const ux = readSvgLength(el.getAttribute('x'));
          const uy = readSvgLength(el.getAttribute('y'));
          const shifted = ux !== 0 || uy !== 0 ? multiplyMatrix(matrix, { ...IDENTITY_MATRIX, e: ux, f: uy }) : matrix;
          const nextUses = new Set(activeUses);
          nextUses.add(target);
          walk(target, shifted, fontSize, textAnchor, useDepth + 1, nextUses, true);
        }
      }
    } else {
      for (const child of el.children) {
        walk(child, matrix, fontSize, textAnchor, useDepth, activeUses, false);
      }
    }
  };

  walk(root, IDENTITY_MATRIX, 16, 'start', 0, new Set(), true);

  if (hasUnmeasuredTransform) {
    return hasDrawable ? { x: 0, y: 0, width: 300, height: 150 } : null;
  }
  if (Number.isFinite(minX) && maxX > minX && maxY > minY) {
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }
  // SVG2 / HTML intrinsic fallback viewport when drawable content carries no numeric coordinates (e.g. % sizes).
  return hasDrawable ? { x: 0, y: 0, width: 300, height: 150 } : null;
}

/**
 * The SVG with its size written out at `longestEdge`, or null when it says no size at all (unless
 * `allowUnsized` asks for an inferred content/intrinsic viewport) or would expand past what a logo
 * needs. An image element runs no script and loads nothing an SVG links to, so the drawing cannot
 * reach the network.
 */
export function sizedSvgText(
  text: string,
  longestEdge: number,
  options?: { readonly allowUnsized?: boolean },
): string | null {
  const parsed = parseSvgText(text);
  if (!parsed) return null;
  const root = parsed.documentElement;
  if (drawnElements(parsed) > MAX_SVG_ELEMENTS) return null;
  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0;
  let width = hasBox ? box[2]! : readSvgLength(root.getAttribute('width'));
  let height = hasBox ? box[3]! : readSvgLength(root.getAttribute('height'));
  let inferred: { x: number; y: number; width: number; height: number } | null = null;
  if (!(width > 0 && height > 0)) {
    if (!options?.allowUnsized) return null;
    inferred = inferSvgContentBox(parsed, root);
    if (!inferred) return null;
    width = inferred.width;
    height = inferred.height;
  }
  if (!hasBox) {
    root.setAttribute('viewBox', inferred ? `${inferred.x} ${inferred.y} ${inferred.width} ${inferred.height}` : `0 0 ${width} ${height}`);
  }
  const scale = longestEdge / Math.max(width, height);
  for (const [name, length] of [['width', width], ['height', height]] as const) {
    const size = String(Math.max(1, Math.round(length * scale)));
    root.setAttribute(name, size);
    // The file's own CSS would win over the attribute and could ask for any size.
    (root as unknown as SVGSVGElement).style.setProperty(name, `${size}px`, 'important');
  }
  return new XMLSerializer().serializeToString(parsed);
}

/** The drawing `longestEdge` pixels long, or null when it cannot be drawn. */
export async function drawSvgPicture(
  text: string,
  longestEdge: number,
  options?: { readonly allowUnsized?: boolean },
): Promise<Rgba8Pixels | null> {
  const sized = sizedSvgText(text, longestEdge, options);
  if (sized === null) return null;
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // Before any pixel is allocated: CSS such as min-width can still ask for more.
    if (Math.max(image.naturalWidth, image.naturalHeight) > longestEdge) return null;
    const bitmap = await createImageBitmap(image, { colorSpaceConversion: 'default', premultiplyAlpha: 'none' });
    try {
      return readSrgbExportBitmapPixels(bitmap);
    } finally {
      bitmap.close();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
