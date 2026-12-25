import type { Point } from '@/model/types';
import type { VectorAnchor, VectorPath, VectorSubpath } from '@/model/VectorContent';

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;
const COUNTS: Readonly<Record<string, number>> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

/** The arc as cubic curves of at most a quarter turn each (SVG 1.1, appendix F.6). */
function arcCurves(from: Point, radiusX: number, radiusY: number, turn: number, large: boolean, sweep: boolean, to: Point): [Point, Point, Point][] {
  let rx = Math.abs(radiusX), ry = Math.abs(radiusY);
  if (from.x === to.x && from.y === to.y) return [];
  if (rx === 0 || ry === 0) return [[from, to, to]];
  const cos = Math.cos((turn * Math.PI) / 180), sin = Math.sin((turn * Math.PI) / 180);
  const dx = (from.x - to.x) / 2, dy = (from.y - to.y) / 2;
  const x = cos * dx + sin * dy, y = -sin * dx + cos * dy;
  const over = (x * x) / (rx * rx) + (y * y) / (ry * ry);
  if (over > 1) { rx *= Math.sqrt(over); ry *= Math.sqrt(over); }
  const part = rx * rx * y * y + ry * ry * x * x;
  const reach = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - part) / part));
  const cx = (reach * rx * y) / ry, cy = (-reach * ry * x) / rx;
  const start = Math.atan2((y - cy) / ry, (x - cx) / rx);
  let span = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - start;
  if (sweep && span < 0) span += 2 * Math.PI;
  if (!sweep && span > 0) span -= 2 * Math.PI;
  const steps = Math.max(1, Math.ceil(Math.abs(span) / (Math.PI / 2) - 1e-9));
  const step = span / steps, handle = (4 / 3) * Math.tan(step / 4);
  const middle = { x: cos * cx - sin * cy + (from.x + to.x) / 2, y: sin * cx + cos * cy + (from.y + to.y) / 2 };
  const placed = (u: number, v: number): Point => ({ x: middle.x + cos * rx * u - sin * ry * v, y: middle.y + sin * rx * u + cos * ry * v });
  return Array.from({ length: steps }, (_, index): [Point, Point, Point] => {
    const a = start + index * step, b = a + step;
    return [
      placed(Math.cos(a) - handle * Math.sin(a), Math.sin(a) + handle * Math.cos(a)),
      placed(Math.cos(b) + handle * Math.sin(b), Math.sin(b) - handle * Math.cos(b)),
      index === steps - 1 ? { ...to } : placed(Math.cos(b), Math.sin(b)),
    ];
  });
}

/** Reads a `d` attribute, or null when it is not one. A browser draws a broken path up to its fault; here nothing of it is drawn. */
export function parseSvgPathData(data: string): VectorSubpath[] | null {
  const subpaths: VectorSubpath[] = [];
  let at = 0;
  const skip = () => { while (at < data.length && /[\s,]/.test(data[at]!)) at += 1; };
  const number = (flag: boolean): number | null => {
    skip();
    if (flag) {
      const digit = data[at];
      if (digit !== '0' && digit !== '1') return null;
      at += 1;
      return Number(digit);
    }
    NUMBER.lastIndex = at;
    const match = NUMBER.exec(data);
    if (!match) return null;
    at = NUMBER.lastIndex;
    return Number(match[0]);
  };
  let current: VectorSubpath | null = null;
  let point: Point = { x: 0, y: 0 }, start: Point = point;
  let curveHandle: Point | null = null, quadHandle: Point | null = null;
  let command = '';
  const open = (): VectorSubpath => {
    if (!current) subpaths.push(current = { closed: false, anchors: [{ ...point }] });
    return current;
  };
  const line = (to: Point) => { open().anchors.push({ ...to }); point = to; };
  const curve = (first: Point, second: Point, to: Point) => {
    const { anchors } = open();
    anchors.at(-1)!.hOut = { ...first };
    anchors.push({ ...to, hIn: { ...second } });
    point = to;
  };
  for (skip(); at < data.length; skip()) {
    if (/[a-z]/i.test(data[at]!)) { command = data[at]!; at += 1; }
    else if (!command || command === 'z' || command === 'Z') return null;
    const kind = command.toLowerCase(), count = COUNTS[kind];
    if (count === undefined || (subpaths.length === 0 && !current && kind !== 'm')) return null;
    const values: number[] = [];
    for (let index = 0; index < count; index += 1) {
      const value = number(kind === 'a' && (index === 3 || index === 4));
      if (value === null || !Number.isFinite(value)) return null;
      values.push(value);
    }
    const from = command === kind ? point : { x: 0, y: 0 };
    const pair = (index: number): Point => ({ x: from.x + values[index]!, y: from.y + values[index + 1]! });
    const mirrored = (handle: Point | null): Point => handle ? { x: 2 * point.x - handle.x, y: 2 * point.y - handle.y } : point;
    let nextCurve: Point | null = null, nextQuad: Point | null = null;
    const quad = (handle: Point, to: Point) => {
      const third = (end: Point): Point => ({ x: end.x + (2 / 3) * (handle.x - end.x), y: end.y + (2 / 3) * (handle.y - end.y) });
      curve(third(point), third(to), to);
      nextQuad = handle;
    };
    if (kind === 'm') {
      point = start = pair(0);
      current = null;
      open();
      command = command === 'm' ? 'l' : 'L';
    } else if (kind === 'l') line(pair(0));
    else if (kind === 'h') line({ x: from.x + values[0]!, y: point.y });
    else if (kind === 'v') line({ x: point.x, y: from.y + values[0]! });
    else if (kind === 'c') { nextCurve = pair(2); curve(pair(0), nextCurve, pair(4)); }
    else if (kind === 's') { nextCurve = pair(0); curve(mirrored(curveHandle), nextCurve, pair(2)); }
    else if (kind === 'q') quad(pair(0), pair(2));
    else if (kind === 't') quad(mirrored(quadHandle), pair(0));
    else if (kind === 'a') {
      const to = pair(5);
      for (const [first, second, end] of arcCurves(point, values[0]!, values[1]!, values[2]!, values[3] === 1, values[4] === 1, to)) curve(first, second, end);
      point = to;
    } else {
      const { anchors } = open();
      current!.closed = true;
      const last = anchors.at(-1)!, first = anchors[0]!;
      // A path that comes back to its start before it closes would have two points there.
      if (anchors.length > 2 && Math.hypot(last.x - first.x, last.y - first.y) < 1e-6 * (1 + Math.hypot(first.x, first.y))) {
        anchors.pop();
        if (last.hIn) first.hIn = last.hIn;
      }
      current = null;
      point = start;
    }
    curveHandle = nextCurve;
    quadHandle = nextQuad;
  }
  return subpaths;
}

/** A number as short as it can be at a thousandth of a pixel. */
export function svgNumber(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Number.isFinite(rounded) ? (rounded || 0).toString() : '0';
}

export const svgPoint = ({ x, y }: Point): string => `${svgNumber(x)} ${svgNumber(y)}`;

/** The path as a `d` attribute. */
export function svgPathData({ subpaths }: VectorPath): string {
  return subpaths.flatMap(({ anchors, closed }) => {
    const first = anchors[0];
    if (!first) return [];
    const segment = (from: VectorAnchor, to: VectorAnchor) => from.hOut || to.hIn
      ? `C${svgPoint(from.hOut ?? from)} ${svgPoint(to.hIn ?? to)} ${svgPoint(to)}` : `L${svgPoint(to)}`;
    const parts = anchors.slice(1).map((to, index) => segment(anchors[index]!, to));
    const last = anchors.at(-1)!;
    if (closed && (last.hOut || first.hIn)) parts.push(segment(last, first));
    return [`M${svgPoint(first)}${parts.join('')}${closed ? 'Z' : ''}`];
  }).join('');
}
