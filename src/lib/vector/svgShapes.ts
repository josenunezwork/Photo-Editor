/**
 * Reads an SVG as shapes, so that a logo is a shape layer like any other: it is drawn again at every size, saved with the
 * document and turned to pixels by Rasterize. Only geometry and paint are taken over; nothing of the file is ever run,
 * attached to the page or fetched. What a shape layer cannot hold makes the drawing a `picture`, never a wrong shape.
 */
import { parseColorText } from '@/lib/color/colorText';
import { parseSvgText, SVG_NAMESPACE } from '@/lib/image/svgPicture';
import type { Point } from '@/model/types';
import { createId } from '@/model/Layer';
import {
  VECTOR_GRADIENT_MAX_STOPS, VECTOR_STROKE_DASH_MAX_ENTRIES,
  type VectorContent, type VectorFill, type VectorGradient, type VectorGradientStop, type VectorShape, type VectorSubpath,
} from '@/model/VectorContent';

import { parseSvgPathData } from './svgPathData';
import { flattenVectorPath, vectorPathBounds, type FlattenedSubpath } from './vector';
import { vectorStrokeReach } from './vectorPaintHull';

/** Why a drawing cannot be shapes. */
export type SvgPictureReason = 'text' | 'image' | 'clip' | 'effect' | 'paint' | 'see-through' | 'detail' | 'style';
/** Why a file is not opened at all. */
export type SvgRefusalReason = 'script' | 'outside-file' | 'not-svg' | 'empty' | 'too-complex';

interface SvgBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export type SvgDrawing =
  | { readonly kind: 'shapes'; readonly shapes: readonly VectorShape[]; readonly box: SvgBox; readonly size: { readonly w: number; readonly h: number } }
  | { readonly kind: 'picture'; readonly reason: SvgPictureReason; readonly size: { readonly w: number; readonly h: number } | null }
  | { readonly kind: 'refused'; readonly reason: SvgRefusalReason };

/** A layer's shapes go into every recovery copy and every Undo step, so a map or an engraving stays a picture. */
const MAX_SHAPES = 1_500;
const MAX_ANCHORS = 6_000;
const MAX_VISITED = 20_000;
const MAX_DEPTH = 48;

const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';

class NeedsPicture extends Error {
  constructor(readonly reason: SvgPictureReason) { super(reason); }
}

const hrefOf = (element: Element): string | null => element.getAttribute('href') ?? element.getAttributeNS(XLINK_NAMESPACE, 'href');

/** What may not be in a file, whoever drew it: code, a web page, or anything that is not in the file itself. */
export function svgRefusal(parsed: Document): SvgRefusalReason | null {
  // CSS reads `u\72l(` as `url(`.
  const plain = (value: string) => value.replace(/\\([\da-f]{1,6})\s?/gi, (_, code: string) => String.fromCodePoint(Math.min(parseInt(code, 16), 0x10FFFF))).replace(/\\(.)/g, '$1');
  const outside = (value: string) => /\bimage-set\(/i.test(plain(value)) || [...plain(value).matchAll(/url\(\s*["']?\s*([^"')\s]*)/gi)]
    .some(([, target]) => !target!.startsWith('#') && !/^data:(?:font|application\/(?:x-)?font|image\/(?:png|jpe?g|gif|webp))/i.test(target!));
  for (const node of parsed.childNodes) if (node.nodeType === Node.PROCESSING_INSTRUCTION_NODE && node.nodeName === 'xml-stylesheet') return 'outside-file';
  for (const element of parsed.querySelectorAll('*')) {
    const name = element.localName.toLowerCase();
    if (name === 'script' || name === 'iframe' || (name === 'foreignobject' && !element.hasAttribute('requiredExtensions'))) return 'script';
    if (name === 'style' && (/@import/i.test(plain(element.textContent ?? '')) || outside(element.textContent ?? ''))) return 'outside-file';
    for (const attribute of element.attributes) {
      const value = attribute.value.trim();
      if ((!attribute.namespaceURI && /^on/i.test(attribute.localName)) || /^\s*javascript:/i.test(value)) return 'script';
      if (outside(value)) return 'outside-file';
      if ((attribute.localName === 'href' || attribute.localName === 'src') && name !== 'a'
        && !value.startsWith('#') && value !== '' && !/^data:image\/(?:png|jpe?g|gif|webp)[;,]/i.test(value)) return 'outside-file';
    }
  }
  return null;
}

// ── Matrices, lengths and colours ──

/** a c e / b d f, as SVG writes it. */
interface Matrix { readonly a: number; readonly b: number; readonly c: number; readonly d: number; readonly e: number; readonly f: number }
const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const times = (m: Matrix, n: Matrix): Matrix => ({
  a: m.a * n.a + m.c * n.b, b: m.b * n.a + m.d * n.b, c: m.a * n.c + m.c * n.d, d: m.b * n.c + m.d * n.d,
  e: m.a * n.e + m.c * n.f + m.e, f: m.b * n.e + m.d * n.f + m.f,
});
const moved = (m: Matrix, { x, y }: Point): Point => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });

/** How much the matrix enlarges, or null when it does not enlarge every direction alike. */
function evenScale({ a, b, c, d }: Matrix): number | null {
  const across = Math.hypot(a, b), down = Math.hypot(c, d);
  const largest = Math.max(across, down);
  return largest > 0 && Math.abs(across - down) <= 1e-3 * largest && Math.abs(a * c + b * d) <= 1e-3 * largest * largest ? (across + down) / 2 : null;
}

function readTransform(value: string | null): Matrix {
  let matrix = IDENTITY;
  if (!value || value.trim() === 'none') return matrix;
  const rest = value.replace(/([a-z]+)\s*\(([^)]*)\)[\s,]*/gi, (_, name: string, list: string) => {
    const v = list.trim().split(/[\s,]+/).map((entry) => Number(entry.replace(/(?:px|deg)$/i, '')));
    const known = name.toLowerCase();
    if (v.length === 0 || !v.every(Number.isFinite)) throw new NeedsPicture('style');
    const [p = 0, q, r = 0] = v;
    const radians = (p * Math.PI) / 180;
    const cos = Math.cos(radians), sin = Math.sin(radians);
    if (known === 'matrix' && v.length === 6) matrix = times(matrix, { a: p, b: q!, c: r, d: v[3]!, e: v[4]!, f: v[5]! });
    else if (known === 'translate') matrix = times(matrix, { ...IDENTITY, e: p, f: q ?? 0 });
    else if (known === 'scale') matrix = times(matrix, { ...IDENTITY, a: p, d: q ?? p });
    else if (known === 'rotate') matrix = times(matrix, times({ a: cos, b: sin, c: -sin, d: cos, e: q ?? 0, f: r }, { ...IDENTITY, e: -(q ?? 0), f: -r }));
    else if (known === 'skewx') matrix = times(matrix, { ...IDENTITY, c: Math.tan(radians) });
    else if (known === 'skewy') matrix = times(matrix, { ...IDENTITY, b: Math.tan(radians) });
    else throw new NeedsPicture('style');
    return '';
  });
  if (rest.trim()) throw new NeedsPicture('style');
  return matrix;
}

const UNITS: Readonly<Record<string, number>> = { '': 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };

/** In user units; null when the unit depends on something a drawing alone does not say. */
function readLength(value: string | null | undefined, whole?: number): number | null {
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(value ?? '');
  if (!match) return null;
  const unit = match[2]!.toLowerCase();
  const scale = unit === '%' ? (whole === undefined ? undefined : whole / 100) : UNITS[unit];
  return scale === undefined ? null : Number(match[1]) * scale;
}

function lengthOf(value: string | null | undefined, whole: number, missing = 0): number {
  if (value === null || value === undefined || value.trim() === '' || value.trim() === 'auto') return missing;
  const length = readLength(value, whole);
  if (length === null) throw new NeedsPicture('style');
  return length;
}

const fraction = (value: string | null | undefined, missing = 1): number => {
  const read = lengthOf(value, 1, missing);
  return Math.min(1, Math.max(0, read));
};

interface Paint { readonly color: string; readonly alpha: number }
const BLACK = '#000000';
function readColor(value: string, currentColor: string): Paint {
  const text = value.trim().toLowerCase();
  if (text === 'transparent') return { color: '#000000', alpha: 0 };
  if (text === 'currentcolor') return currentColor.trim().toLowerCase() === 'currentcolor' ? { color: '#000000', alpha: 1 } : readColor(currentColor, BLACK);
  const read = parseColorText(text, { alpha: true });
  if (!read) throw new NeedsPicture('paint');
  return { color: read.slice(0, 7), alpha: read.length === 9 ? parseInt(read.slice(7), 16) / 255 : 1 };
}

// ── Styles ──

interface StyleRule { readonly tag: string; readonly id: string; readonly classes: readonly string[]; readonly weight: number; readonly values: ReadonlyMap<string, string> }

function readDeclarations(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const part of text.split(';')) {
    const colon = part.indexOf(':');
    if (colon > 0) values.set(part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).replace(/!\s*important/i, '').trim());
  }
  return values;
}

/** The plain rules drawing programs write: a tag, a class, an id, or a list of these. */
function readStyleRules(parsed: Document): StyleRule[] {
  const rules: StyleRule[] = [];
  for (const sheet of parsed.querySelectorAll('style')) {
    const text = (sheet.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--|-->/g, '');
    if (text.includes('@')) throw new NeedsPicture(/@font-face/i.test(text) ? 'text' : 'style');
    const rest = text.replace(/([^{}]+)\{([^{}]*)\}/g, (_, selectors: string, body: string) => {
      const values = readDeclarations(body);
      for (const selector of selectors.split(',')) {
        const match = /^(\*|[a-z][\w-]*)?((?:[.#][\w-]+)*)$/i.exec(selector.trim());
        if (!match || !selector.trim()) throw new NeedsPicture('style');
        const marks = match[2]!.match(/[.#][\w-]+/g) ?? [];
        const ids = marks.filter((mark) => mark.startsWith('#')), classes = marks.filter((mark) => mark.startsWith('.'));
        const tag = match[1] && match[1] !== '*' ? match[1] : '';
        if (ids.length > 1) throw new NeedsPicture('style');
        rules.push({ tag, id: ids[0]?.slice(1) ?? '', classes: classes.map((mark) => mark.slice(1)), weight: ids.length * 10_000 + classes.length * 100 + (tag ? 1 : 0), values });
      }
      return '';
    });
    if (rest.trim()) throw new NeedsPicture('style');
  }
  // Strongest first. The sort is stable, so of two equal rules the later one wins.
  return rules.reverse().sort((left, right) => right.weight - left.weight);
}

const INHERITED = [
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-opacity', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'color', 'visibility', 'paint-order',
] as const;
type Inherited = Readonly<Partial<Record<(typeof INHERITED)[number], string>>>;

// ── Reading ──

const boxOfPoints = (points: readonly Point[]): SvgBox => {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of points) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); }
  return { x: left, y: top, w: right - left, h: bottom - top };
};

function winding(lines: readonly FlattenedSubpath[], x: number, y: number): { readonly turns: number; readonly crossings: number } {
  let turns = 0, crossings = 0;
  for (const { points } of lines) {
    for (let index = 0; index < points.length; index += 1) {
      const from = points[index]!, to = points[(index + 1) % points.length]!;
      if ((from.y > y) === (to.y > y)) continue;
      if (from.x + ((y - from.y) / (to.y - from.y)) * (to.x - from.x) <= x) continue;
      turns += to.y > from.y ? 1 : -1;
      crossings += 1;
    }
  }
  return { turns, crossings };
}

function reversed({ closed, anchors }: VectorSubpath): VectorSubpath {
  return { closed, anchors: [...anchors].reverse().map(({ x, y, hIn, hOut }) => ({ x, y, ...(hOut ? { hIn: hOut } : {}), ...(hIn ? { hOut: hIn } : {}) })) };
}

const signedArea = (points: readonly Point[]) => points.reduce((sum, from, index) => {
  const to = points[(index + 1) % points.length]!;
  return sum + from.x * to.y - to.x * from.y;
}, 0);

/** A shape layer fills by winding alone: rings of an even-odd path are turned the other way at every second level. */
function woundAsEvenOdd(subpaths: readonly VectorSubpath[], error: number): VectorSubpath[] {
  const lines = subpaths.map((subpath) => flattenVectorPath({ subpaths: [subpath] }, error)[0] ?? { points: [], closed: false });
  const turned = subpaths.map((subpath, index) => {
    const at = lines[index]!.points[0];
    const depth = at ? lines.filter((other, place) => place !== index && winding([other], at.x, at.y).crossings % 2 === 1).length : 0;
    return (signedArea(lines[index]!.points) >= 0) === (depth % 2 === 0) ? subpath : reversed(subpath);
  });
  const wound = flattenVectorPath({ subpaths: turned }, error);
  const box = boxOfPoints(lines.flatMap(({ points }) => points));
  // Rings that cross each other cannot be told by winding: look at a grid of points, off the regular so none lies on an edge.
  for (let row = 0; row < 41; row += 1) {
    for (let column = 0; column < 41; column += 1) {
      const x = box.x + box.w * ((column + 0.4871) / 41), y = box.y + box.h * ((row + 0.5213) / 41);
      if ((winding(lines, x, y).crossings % 2 === 1) !== (winding(wound, x, y).turns !== 0)) throw new NeedsPicture('paint');
    }
  }
  return turned;
}

interface RampStop { readonly at: number; readonly rgba: readonly [number, number, number, number] }

function rampAt(stops: readonly RampStop[], at: number): RampStop['rgba'] {
  const next = stops.findIndex((stop) => stop.at > at);
  if (next === 0) return stops[0]!.rgba;
  if (next === -1) return stops.at(-1)!.rgba;
  const low = stops[next - 1]!, high = stops[next]!;
  const share = (at - low.at) / (high.at - low.at);
  return low.rgba.map((from, index) => from + (high.rgba[index]! - from) * share) as unknown as RampStop['rgba'];
}

/** A shape's gradient mixes in linear light and an SVG's does not, so points between the stops are written out. */
function gradientStops(stops: readonly RampStop[]): VectorGradientStop[] {
  const inside = stops.filter(({ at }) => at > 0 && at < 1);
  const knots: RampStop[] = [{ at: 0, rgba: rampAt(stops, 0) }, ...inside, { at: 1, rgba: rampAt(stops, 1 - 1e-9) }];
  if (knots.length > VECTOR_GRADIENT_MAX_STOPS) throw new NeedsPicture('paint');
  const gaps = knots.slice(1).map((knot, index) => {
    const from = knots[index]!;
    return { from, to: knot, pieces: 1, change: knot.at > from.at ? Math.hypot(...knot.rgba.map((value, channel) => value - from.rgba[channel]!)) : 0 };
  });
  for (let spare = VECTOR_GRADIENT_MAX_STOPS - knots.length; spare > 0; spare -= 1) {
    const widest = gaps.reduce((best, gap) => gap.change / gap.pieces > best.change / best.pieces ? gap : best);
    if (widest.change === 0) break;
    widest.pieces += 1;
  }
  const written = [knots[0]!, ...gaps.flatMap(({ from, to, pieces }) => Array.from({ length: pieces }, (_, index): RampStop => {
    const share = (index + 1) / pieces;
    return index === pieces - 1 ? to : { at: from.at + (to.at - from.at) * share, rgba: from.rgba.map((value, channel) => value + (to.rgba[channel]! - value) * share) as unknown as RampStop['rgba'] };
  }))];
  return written.map(({ at, rgba: [r, g, b, alpha] }) => ({
    offset: at, alpha, color: '#' + [r, g, b].map((value) => Math.round(value * 255).toString(16).padStart(2, '0')).join(''),
  }));
}

function readShapes(parsed: Document, frame: { readonly w: number; readonly h: number }): VectorShape[] {
  const rules = readStyleRules(parsed);
  const error = Math.max(frame.w, frame.h) * 5e-5;
  const diagonal = Math.hypot(frame.w, frame.h) / Math.SQRT2;
  let visited = 0, anchors = 0;

  const ownStyle = (element: Element) => {
    const inline = readDeclarations(element.getAttribute('style') ?? '');
    const classes = new Set((element.getAttribute('class') ?? '').split(/\s+/));
    const matching = rules.filter((rule) => (!rule.tag || rule.tag === element.localName) && (!rule.id || rule.id === element.id) && rule.classes.every((name) => classes.has(name)));
    return (name: string): string | null => {
      const value = inline.get(name) ?? matching.find((rule) => rule.values.has(name))?.values.get(name) ?? element.getAttribute(name);
      if (value?.includes('var(')) throw new NeedsPicture('style');
      return value ?? null;
    };
  };
  const target = (reference: string | null): Element | null => {
    const id = /^\s*(?:url\(\s*["']?)?#([^"')]+)/.exec(reference ?? '')?.[1];
    return id ? parsed.getElementById(id) : null;
  };

  /** A gradient's attribute, from itself or from the gradient it refers to. */
  const gradientChain = (gradient: Element): Element[] => {
    const chain: Element[] = [];
    for (let at: Element | null = gradient; at && !chain.includes(at); at = target(hrefOf(at))) chain.push(at);
    return chain;
  };

  const readGradient = (gradient: Element, local: readonly VectorSubpath[], placed: readonly VectorSubpath[], matrix: Matrix, currentColor: string): VectorGradient | Paint | null => {
    const chain = gradientChain(gradient);
    const attribute = (name: string) => chain.find((entry) => entry.hasAttribute(name))?.getAttribute(name) ?? null;
    if ((attribute('spreadMethod') ?? 'pad') !== 'pad') throw new NeedsPicture('paint');
    let last = 0;
    const stops = [...(chain.find((entry) => entry.querySelector(':scope > stop')) ?? gradient).children].filter(({ localName }) => localName === 'stop').map((stop): RampStop => {
      const own = ownStyle(stop);
      const { color, alpha } = readColor(own('stop-color') ?? BLACK, own('color') ?? currentColor);
      last = Math.max(last, fraction(stop.getAttribute('offset'), 0));
      return { at: last, rgba: [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16) / 255).concat(alpha * fraction(own('stop-opacity'))) as unknown as RampStop['rgba'] };
    });
    if (stops.length === 0) return null;
    const solid = (): Paint => {
      const [r, g, b, alpha] = stops.at(-1)!.rgba;
      return { color: '#' + [r, g, b].map((value) => Math.round(value * 255).toString(16).padStart(2, '0')).join(''), alpha };
    };
    const box = vectorPathBounds({ subpaths: [...placed] }, error);
    const own = vectorPathBounds({ subpaths: [...local] }, error);
    if (!box || !own || stops.length === 1) return solid();
    const ofBox = attribute('gradientUnits') !== 'userSpaceOnUse';
    if (ofBox && (own.w === 0 || own.h === 0)) return null;
    let space = times(matrix, ofBox ? { a: own.w, b: 0, c: 0, d: own.h, e: own.x, f: own.y } : IDENTITY);
    space = times(space, readTransform(attribute('gradientTransform')));
    const [wide, high, round] = ofBox ? [1, 1, 1] : [frame.w, frame.h, diagonal];
    const determinant = space.a * space.d - space.b * space.c;
    if (!(Math.abs(determinant) > 0)) return solid();
    if (gradient.localName === 'radialGradient') {
      const center = { x: lengthOf(attribute('cx'), wide, wide / 2), y: lengthOf(attribute('cy'), high, high / 2) };
      const radius = lengthOf(attribute('r'), round, round / 2);
      const scale = evenScale(space);
      if (Math.hypot(lengthOf(attribute('fx'), wide, center.x) - center.x, lengthOf(attribute('fy'), high, center.y) - center.y) > 1e-3 * radius
        || lengthOf(attribute('fr'), round) > 0 || scale === null) throw new NeedsPicture('paint');
      if (!(radius > 0) || box.w === 0 || box.h === 0) return solid();
      const at = moved(space, center);
      return { kind: 'radial', centerX: (at.x - box.x) / box.w, centerY: (at.y - box.y) / box.h, radiusScale: (2 * radius * scale) / Math.max(box.w, box.h), stops: gradientStops(stops) };
    }
    const from = { x: lengthOf(attribute('x1'), wide), y: lengthOf(attribute('y1'), high) };
    const to = { x: lengthOf(attribute('x2'), wide, wide), y: lengthOf(attribute('y2'), high) };
    const x = to.x - from.x, y = to.y - from.y, square = x * x + y * y;
    if (!(square > 0)) return solid();
    // How far along the gradient a point of the drawing lies is `slope · point + rest`, whatever the transform did to its axis.
    const slope = { x: (space.d * x - space.b * y) / determinant / square, y: (space.a * y - space.c * x) / determinant / square };
    const steep = Math.hypot(slope.x, slope.y);
    const origin = moved(space, from);
    const middle = slope.x * (box.x + box.w / 2 - origin.x) + slope.y * (box.y + box.h / 2 - origin.y);
    const reach = Math.abs(slope.x) * box.w + Math.abs(slope.y) * box.h;
    if (!(reach > 0) || !(steep > 0)) return solid();
    return { kind: 'linear', angleDeg: (Math.atan2(slope.y, slope.x) * 180) / Math.PI, stops: gradientStops(stops.map(({ at, rgba }) => ({ at: (at - middle) / reach + 0.5, rgba }))) };
  };

  const pathOf = (element: Element, own: (name: string) => string | null): VectorSubpath[] => {
    const length = (name: string, whole: number, missing = 0) => lengthOf(own(name), whole, missing);
    let data: string;
    switch (element.localName) {
      case 'path': data = element.getAttribute('d') ?? ''; break;
      case 'line': data = `M${length('x1', frame.w)} ${length('y1', frame.h)}L${length('x2', frame.w)} ${length('y2', frame.h)}`; break;
      case 'polyline':
      case 'polygon': {
        const points = element.getAttribute('points')?.trim() ?? '';
        data = points ? `M${points}${element.localName === 'polygon' ? 'Z' : ''}` : '';
        break;
      }
      case 'rect': {
        const x = length('x', frame.w), y = length('y', frame.h), w = length('width', frame.w), h = length('height', frame.h);
        if (!(w > 0 && h > 0)) return [];
        const round = [length('rx', frame.w, -1), length('ry', frame.h, -1)] as const;
        const rx = Math.min(w / 2, round[0] >= 0 ? round[0] : Math.max(0, round[1])), ry = Math.min(h / 2, round[1] >= 0 ? round[1] : Math.max(0, round[0]));
        const corner = `A${rx} ${ry} 0 0 1 `;
        data = rx > 0 && ry > 0
          ? `M${x + rx} ${y}H${x + w - rx}${corner}${x + w} ${y + ry}V${y + h - ry}${corner}${x + w - rx} ${y + h}H${x + rx}${corner}${x} ${y + h - ry}V${y + ry}${corner}${x + rx} ${y}Z`
          : `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
        break;
      }
      default: {
        const circle = element.localName === 'circle';
        const cx = length('cx', frame.w), cy = length('cy', frame.h);
        const rx = length(circle ? 'r' : 'rx', circle ? diagonal : frame.w), ry = circle ? rx : length('ry', frame.h);
        if (!(rx > 0 && ry > 0)) return [];
        data = `M${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}Z`;
      }
    }
    const subpaths = parseSvgPathData(data);
    if (!subpaths) throw new NeedsPicture('paint');
    return subpaths.filter((subpath) => subpath.anchors.length > 1);
  };

  const shapeOf = (element: Element, own: (name: string) => string | null, style: Inherited, matrix: Matrix, opacity: number): VectorShape[] => {
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return [];
    if (['marker', 'marker-start', 'marker-mid', 'marker-end'].some((name) => (own(name) ?? 'none') !== 'none')) throw new NeedsPicture('paint');
    const local = pathOf(element, own);
    if (local.length === 0) return [];
    const at = (point: Point) => moved(matrix, point);
    let placed: VectorSubpath[] = local.map((subpath) => ({ closed: subpath.closed, anchors: subpath.anchors.map((anchor) => ({
      ...at(anchor), ...(anchor.hIn ? { hIn: at(anchor.hIn) } : {}), ...(anchor.hOut ? { hOut: at(anchor.hOut) } : {}),
    })) }));
    const currentColor = style.color ?? BLACK;
    const paintOf = (value: string, mayRun: boolean): VectorGradient | Paint | null => {
      if (value.trim() === 'none') return null;
      if (!/^\s*url\(/i.test(value)) return readColor(value, currentColor);
      const reference = target(value);
      if (!reference) {
        const spare = value.replace(/^\s*url\([^)]*\)\s*/i, '');
        return spare && spare !== 'none' ? readColor(spare, currentColor) : null;
      }
      if (!mayRun || !/^(?:linear|radial)Gradient$/.test(reference.localName)) throw new NeedsPicture('paint');
      return readGradient(reference, local, placed, matrix, currentColor);
    };
    const paint = paintOf(style.fill ?? BLACK, true);
    const line = paintOf(style.stroke ?? 'none', false) as Paint | null;
    const fillAlpha = fraction(style['fill-opacity']) * opacity;
    const fill: VectorFill = !paint ? { color: '#000000', alpha: 1, enabled: false }
      : 'kind' in paint ? { color: paint.stops[0]!.color, alpha: fillAlpha, enabled: true, gradient: paint }
        : { color: paint.color, alpha: paint.alpha * fillAlpha, enabled: true };
    const width = lengthOf(style['stroke-width'], diagonal, 1);
    const strokes = line !== null && width > 0 && line.alpha > 0;
    if (!fill.enabled && !strokes) return [];
    const scale = evenScale(matrix);
    if (strokes && (scale === null || (own('vector-effect') ?? 'none') !== 'none')) throw new NeedsPicture('paint');
    if (strokes && fill.enabled && (opacity < 1 || (style['paint-order'] ?? 'normal') !== 'normal')) throw new NeedsPicture(opacity < 1 ? 'see-through' : 'paint');
    if (fill.enabled && style['fill-rule'] === 'evenodd') placed = woundAsEvenOdd(placed, error);
    const dashes = strokes && style['stroke-dasharray'] && style['stroke-dasharray'] !== 'none'
      ? style['stroke-dasharray'].trim().split(/[\s,]+/).map((step) => lengthOf(step, diagonal) * scale!) : [];
    if (dashes.length > VECTOR_STROKE_DASH_MAX_ENTRIES || dashes.some((step) => step < 0)) throw new NeedsPicture('paint');
    const cap = style['stroke-linecap'] ?? 'butt', join = style['stroke-linejoin'] ?? 'miter';
    anchors += placed.reduce((sum, subpath) => sum + subpath.anchors.length, 0);
    if (anchors > MAX_ANCHORS) throw new NeedsPicture('detail');
    return [{
      id: createId('shape'), path: { subpaths: placed }, fill,
      stroke: {
        color: line?.color ?? '#000000', alpha: line ? line.alpha * fraction(style['stroke-opacity']) * opacity : 1, enabled: strokes,
        width: strokes ? width * scale! : 1, align: 'center',
        cap: cap === 'round' || cap === 'square' ? cap : 'butt', join: join === 'round' || join === 'bevel' ? join : 'miter',
        miterLimit: Math.max(1, lengthOf(style['stroke-miterlimit'], 1, 4)),
        ...(dashes.some((step) => step > 0) ? { dash: { pattern: dashes, offset: lengthOf(style['stroke-dashoffset'], diagonal) * scale! } } : {}),
      },
    }];
  };

  const paintedBox = (shape: VectorShape): SvgBox => {
    const { x, y, w, h } = vectorPathBounds(shape.path, error) ?? { x: 0, y: 0, w: 0, h: 0 };
    const reach = vectorStrokeReach(shape);
    return { x: x - reach, y: y - reach, w: w + 2 * reach, h: h + 2 * reach };
  };
  const slack = Math.max(frame.w, frame.h) * 5e-3;
  const holds = (outer: SvgBox, shapes: readonly VectorShape[]) => shapes.every((shape) => {
    const box = paintedBox(shape);
    return box.x >= outer.x - slack && box.y >= outer.y - slack && box.x + box.w <= outer.x + outer.w + slack && box.y + box.h <= outer.y + outer.h + slack;
  });

  /** Drawing programs clip a whole drawing to its page: a clip that cuts nothing away can be left out. */
  const checkClip = (reference: string, matrix: Matrix, shapes: readonly VectorShape[]) => {
    const clip = target(reference);
    const child = clip?.children.length === 1 ? clip.children[0]! : null;
    if (!clip || !child || !['rect', 'path', 'polygon'].includes(child.localName) || clip.getAttribute('clipPathUnits') === 'objectBoundingBox') throw new NeedsPicture('clip');
    const own = ownStyle(child);
    const space = times(times(matrix, readTransform(clip.getAttribute('transform'))), readTransform(own('transform')));
    const path = pathOf(child, own);
    const points = path.flatMap((subpath) => subpath.anchors.map((anchor) => moved(space, anchor)));
    const box = boxOfPoints(points);
    const plain = path.length === 1 && points.length === 4 && path[0]!.anchors.every(({ hIn, hOut }) => !hIn && !hOut)
      && points.every(({ x, y }) => (Math.abs(x - box.x) < slack || Math.abs(x - box.x - box.w) < slack) && (Math.abs(y - box.y) < slack || Math.abs(y - box.y - box.h) < slack));
    if (!plain || !holds(box, shapes)) throw new NeedsPicture('clip');
  };

  const read = (element: Element, inherited: Inherited, outer: Matrix, opacity: number, depth: number): VectorShape[] => {
    visited += 1;
    if (visited > MAX_VISITED || depth > MAX_DEPTH) throw new NeedsPicture('detail');
    if (element.namespaceURI !== SVG_NAMESPACE) return [];
    const name = element.localName;
    if (['defs', 'symbol', 'title', 'desc', 'metadata', 'style', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'pattern', 'filter', 'marker', 'foreignObject', 'view'].includes(name)) return [];
    if (name === 'text') { if ((element.textContent ?? '').trim()) throw new NeedsPicture('text'); return []; }
    if (name === 'image') throw new NeedsPicture('image');
    if (/^(?:animate|set$|discard$)/.test(name)) throw new NeedsPicture('effect');
    const own = ownStyle(element);
    if (own('display') === 'none') return [];
    if ((own('mask') ?? 'none') !== 'none') throw new NeedsPicture('clip');
    if ((own('filter') ?? 'none') !== 'none' || (own('mix-blend-mode') ?? 'normal') !== 'normal') throw new NeedsPicture('effect');
    const style: Partial<Record<(typeof INHERITED)[number], string>> = { ...inherited };
    for (const property of INHERITED) {
      const value = own(property);
      if (value !== null && value !== '' && value !== 'inherit') style[property] = value;
    }
    const matrix = depth === 0 ? outer : times(outer, readTransform(own('transform')));
    const seen = fraction(own('opacity'));
    if (seen === 0) return [];
    let shapes: VectorShape[];
    if (['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'].includes(name)) shapes = shapeOf(element, own, style, matrix, opacity * seen);
    else if (name === 'use') {
      const reference = target(hrefOf(element));
      if (!reference) return [];
      if (reference.localName === 'svg' || (reference.localName === 'symbol' && reference.hasAttribute('viewBox'))) throw new NeedsPicture('clip');
      const inner = times(matrix, { ...IDENTITY, e: lengthOf(own('x'), frame.w), f: lengthOf(own('y'), frame.h) });
      shapes = reference.localName === 'symbol' ? [...reference.children].flatMap((child) => read(child, style, inner, opacity * seen, depth + 1))
        : read(reference, style, inner, opacity * seen, depth + 1);
    } else if (name === 'switch') {
      const shown = [...element.children].find((child) => child.localName !== 'foreignObject' && !child.hasAttribute('systemLanguage') && !child.hasAttribute('requiredExtensions'));
      shapes = shown ? read(shown, style, matrix, opacity * seen, depth + 1) : [];
    } else if (name === 'g' || name === 'a' || (name === 'svg' && depth === 0)) {
      shapes = [...element.children].flatMap((child) => read(child, style, matrix, opacity * seen, depth + 1));
    } else throw new NeedsPicture(name === 'svg' ? 'clip' : 'style');
    if (shapes.length > MAX_SHAPES) throw new NeedsPicture('detail');
    if (seen < 1 && shapes.length > 1) {
      // See-through together is not see-through one by one where two of them meet.
      const boxes = shapes.map(paintedBox);
      const meet = boxes.length > 200 || boxes.some((left, index) => boxes.slice(index + 1).some((right) => left.x < right.x + right.w && right.x < left.x + left.w && left.y < right.y + right.h && right.y < left.y + left.h));
      if (meet) throw new NeedsPicture('see-through');
    }
    const clip = own('clip-path');
    if (clip && clip !== 'none' && shapes.length > 0) checkClip(clip, matrix, shapes);
    return shapes;
  };

  return read(parsed.documentElement, {}, IDENTITY, 1, 0);
}

export function readSvgDrawing(text: string): SvgDrawing {
  const parsed = parseSvgText(text);
  if (!parsed) return { kind: 'refused', reason: 'not-svg' };
  const refused = svgRefusal(parsed);
  if (refused) return { kind: 'refused', reason: refused };
  const root = parsed.documentElement;
  const numbers = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const width = readLength(root.getAttribute('width')), height = readLength(root.getAttribute('height'));
  let box: SvgBox | null = numbers.length === 4 && numbers.every(Number.isFinite) && numbers[2]! > 0 && numbers[3]! > 0
    ? { x: numbers[0]!, y: numbers[1]!, w: numbers[2]!, h: numbers[3]! }
    : width && height && width > 0 && height > 0 ? { x: 0, y: 0, w: width, h: height } : null;
  const sized = (within: SvgBox) => {
    const scale = width && width > 0 ? width / within.w : height && height > 0 ? height / within.h : 1;
    return { w: within.w * scale, h: within.h * scale };
  };
  try {
    const shapes = readShapes(parsed, box ?? { w: 100, h: 100 });
    if (shapes.length === 0) return { kind: 'refused', reason: 'empty' };
    const reach = shapes.flatMap((shape) => {
      const at = vectorPathBounds(shape.path, 0.01), room = vectorStrokeReach(shape);
      return at ? [{ x: at.x - room, y: at.y - room }, { x: at.x + at.w + room, y: at.y + at.h + room }] : [];
    });
    const painted = boxOfPoints(reach);
    box ??= painted;
    if (!(box.w > 0 && box.h > 0)) return { kind: 'refused', reason: 'empty' };
    const slack = Math.max(box.w, box.h) * 5e-3;
    // The page cuts off what lies outside it.
    if (painted.x < box.x - slack || painted.y < box.y - slack || painted.x + painted.w > box.x + box.w + slack || painted.y + painted.h > box.y + box.h + slack) throw new NeedsPicture('clip');
    return { kind: 'shapes', shapes, box, size: sized(box) };
  } catch (error) {
    if (!(error instanceof NeedsPicture)) throw error;
    return { kind: 'picture', reason: error.reason, size: box ? sized(box) : null };
  }
}

/** The drawing's page laid on a box of the photo; `width` is how wide the page becomes there. */
export function placedSvgShapes({ shapes, box }: Extract<SvgDrawing, { kind: 'shapes' }>, at: Point, width: number): VectorContent {
  const scale = width / box.w;
  // A thousandth of a pixel is finer than anything drawn, and keeps the saved file small.
  const tidy = (value: number) => Math.round(value * 1000) / 1000 || 0;
  const put = ({ x, y }: Point): Point => ({ x: tidy(at.x + (x - box.x) * scale), y: tidy(at.y + (y - box.y) * scale) });
  return { shapes: shapes.map((shape) => ({
    ...shape,
    path: { subpaths: shape.path.subpaths.map((subpath) => ({ ...subpath, anchors: subpath.anchors.map((anchor) => ({
      ...put(anchor), ...(anchor.hIn ? { hIn: put(anchor.hIn) } : {}), ...(anchor.hOut ? { hOut: put(anchor.hOut) } : {}),
    })) })) },
    stroke: {
      ...shape.stroke, width: shape.stroke.width * scale,
      ...(shape.stroke.dash ? { dash: { pattern: shape.stroke.dash.pattern.map((step) => step * scale), offset: shape.stroke.dash.offset * scale } } : {}),
    },
  })) };
}
