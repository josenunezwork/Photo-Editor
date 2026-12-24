import type { Point } from '@/model/types';
import type { VectorLineHeads, VectorStroke } from '@/model/VectorContent';

/** Both in stroke widths: a head is as long as it is wide. */
const HEAD_LENGTH = 4;
const HEAD_HALF_WIDTH = 2;
/** The line stops at this part of the head's length from the tip, where even a square end is inside the head. */
const LINE_STOPS_AT = 0.75;
/** How far a head's corner lies from the line, in stroke widths, with room for a curve that bends under it. */
export const LINE_HEAD_REACH = HEAD_HALF_WIDTH + 0.5;

type Polyline = Readonly<{ points: readonly Point[]; closed: boolean }>;

export interface HeadedLines {
  /** What is left of each line for its stroke. */
  readonly shafts: Point[][];
  /** Filled triangles, tip first. */
  readonly heads: [Point, Point, Point][];
}

export const lineHeadsWith = (start: boolean, end: boolean): VectorLineHeads | undefined => (
  start ? (end ? 'both' : 'start') : end ? 'end' : undefined
);

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

/** The part of a line between two lengths along it. */
function slice(points: readonly Point[], from: number, to: number): Point[] {
  const out: Point[] = [];
  let walked = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!, b = points[index]!;
    const length = distance(a, b);
    if (length === 0) continue;
    const at = (along: number): Point => ({ x: a.x + ((b.x - a.x) * along) / length, y: a.y + ((b.y - a.y) * along) / length });
    const start = Math.max(0, from - walked), end = Math.min(length, to - walked);
    if (start <= end) {
      if (out.length === 0) out.push(at(start));
      out.push(end === length ? { ...b } : at(end));
    }
    walked += length;
  }
  return out;
}

/** Pointing the way the line runs over the head's own length, so a head on a curve sits along it. */
function headAt(points: readonly Point[], length: number, width: number): [Point, Point, Point] {
  const tip = points[0]!;
  const back = slice(points, 0, length).at(-1)!;
  const reach = distance(tip, back) || 1;
  const x = (back.x - tip.x) / reach, y = (back.y - tip.y) / reach;
  const base = { x: tip.x + x * length, y: tip.y + y * length };
  return [{ ...tip }, { x: base.x - y * width, y: base.y + x * width }, { x: base.x + y * width, y: base.y - x * width }];
}

/**
 * The heads of a stroke and the line between them, or null when it has none: a closed outline has no ends to put one on.
 * A line too short for its heads is all head, so nothing of the line shows beside a small one.
 */
export function headedLines(lines: readonly Polyline[], stroke: Pick<VectorStroke, 'heads' | 'width'>): HeadedLines | null {
  const { heads: ends, width } = stroke;
  if (!ends || !(width > 0) || lines.length === 0 || lines.some(({ closed }) => closed)) return null;
  const result: HeadedLines = { shafts: [], heads: [] };
  for (const { points } of lines) {
    const total = points.reduce((sum, point, index) => sum + (index === 0 ? 0 : distance(points[index - 1]!, point)), 0);
    if (!(total > 0) || !Number.isFinite(total)) {
      result.shafts.push([...points]);
      continue;
    }
    const atStart = ends !== 'end', atEnd = ends !== 'start';
    const full = HEAD_LENGTH * width;
    const length = Math.min(full, total / (atStart && atEnd ? 2 : 1));
    const half = (HEAD_HALF_WIDTH * length) / HEAD_LENGTH;
    if (atStart) result.heads.push(headAt(points, length, half));
    if (atEnd) result.heads.push(headAt([...points].reverse(), length, half));
    const covered = length * LINE_STOPS_AT;
    if (length === full) result.shafts.push(slice(points, atStart ? covered : 0, total - (atEnd ? covered : 0)));
  }
  return result;
}
