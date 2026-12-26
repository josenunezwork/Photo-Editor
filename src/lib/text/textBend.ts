import { flattenVectorPath } from '@/lib/vector/vector';
import { isTextBendActive, type ResolvedRunStyle, type TextBend, type TextContent, type TextPathBend } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { TextEditingLayout } from './text';

type BendCanvas = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Where one letter (or word) stands: its baseline middle, and how far it is turned, in radians. */
export interface TextBendPlace { readonly x: number; readonly y: number; readonly angle: number }

/** One line as the straight layout set it: `s` is each piece's middle, counted from the middle of the widest line. */
export interface TextBendLine {
  /** How far this line's baseline lies below the first line's. */
  readonly drop: number;
  readonly pieces: readonly { readonly s: number; readonly width: number }[];
}

const TAU = Math.PI * 2;
/** The letters' middle above the baseline, as a share of the size: gaps are even there, not at the foot or the head. */
const MIDDLE = 0.35;
/** The narrowest ring, at the letters' middle, as a share of the size: a smaller one turns a short word into a pinwheel. */
const SMALLEST_RING = 1.75;
/** Room left between the last letter of a closed ring and its first, as a share of the size: about one space. */
const CLOSING_GAP = 0.3;
/** Mid-thickness vertical offsets of underline and strikethrough from the baseline, matching `text.ts`. */
const UNDERLINE_CENTER_EM = 0.15;
const STRIKETHROUGH_CENTER_EM = -0.25;
/** Tiny overlap at interior bar joins so rotated segments meet seamlessly without anti-aliased cracks. */
const BAR_JOIN_OVERLAP_PX = 0.4;

/** The bend that paints, or null for straight text. */
export function activeTextBend({ bend }: Pick<TextContent, 'bend'>): TextBend | null {
  return isTextBendActive(bend) ? bend : null;
}

function lineLength(line: TextBendLine): number {
  if (!line.pieces.length) return 0;
  const first = line.pieces[0]!, last = line.pieces[line.pieces.length - 1]!;
  return last.s + last.width / 2 - (first.s - first.width / 2);
}

interface SampledPolyline {
  readonly points: readonly Point[];
  readonly cumulative: readonly number[];
  readonly total: number;
  readonly closed: boolean;
  readonly startTan: Point;
  readonly endTan: Point;
}

function samplePolyline(bend: TextPathBend): SampledPolyline | null {
  const subpaths = flattenVectorPath(bend.path, 0.25);
  let best: { points: Point[]; closed: boolean; length: number } | null = null;
  for (const sub of subpaths) {
    if (sub.points.length < 2) continue;
    const pts = sub.closed ? [...sub.points, sub.points[0]!] : [...sub.points];
    let length = 0;
    for (let i = 1; i < pts.length; i += 1) {
      length += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
    }
    if (length > 1e-3 && (!best || length > best.length)) {
      best = { points: pts, closed: sub.closed, length };
    }
  }
  if (!best) return null;
  const raw = bend.flip ? [...best.points].reverse() : best.points;
  const points: Point[] = [raw[0]!];
  const cumulative: number[] = [0];
  let total = 0;
  for (let i = 1; i < raw.length; i += 1) {
    const prev = points[points.length - 1]!;
    const next = raw[i]!;
    const seg = Math.hypot(next.x - prev.x, next.y - prev.y);
    if (seg < 1e-6) continue;
    total += seg;
    points.push(next);
    cumulative.push(total);
  }
  if (points.length < 2 || total <= 1e-3) return null;
  const firstSeg = Math.hypot(points[1]!.x - points[0]!.x, points[1]!.y - points[0]!.y);
  const startTan = { x: (points[1]!.x - points[0]!.x) / firstSeg, y: (points[1]!.y - points[0]!.y) / firstSeg };
  const lastA = points[points.length - 2]!, lastB = points[points.length - 1]!;
  const lastSeg = Math.hypot(lastB.x - lastA.x, lastB.y - lastA.y);
  const endTan = { x: (lastB.x - lastA.x) / lastSeg, y: (lastB.y - lastA.y) / lastSeg };
  return { points, cumulative, total, closed: best.closed, startTan, endTan };
}

function pointAlong(poly: SampledPolyline, d: number): Point {
  const { points, cumulative, total, closed, startTan, endTan } = poly;
  if (closed) {
    d = ((d % total) + total) % total;
  } else if (d <= 0) {
    return { x: points[0]!.x + d * startTan.x, y: points[0]!.y + d * startTan.y };
  } else if (d >= total) {
    const extra = d - total;
    const end = points[points.length - 1]!;
    return { x: end.x + extra * endTan.x, y: end.y + extra * endTan.y };
  }
  let low = 0, high = cumulative.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (cumulative[mid]! <= d) low = mid; else high = mid;
  }
  const seg = cumulative[high]! - cumulative[low]!;
  const t = seg > 1e-9 ? (d - cumulative[low]!) / seg : 0;
  const a = points[low]!, b = points[high]!;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function poseAlong(poly: SampledPolyline, d: number, eps: number): TextBendPlace {
  const pos = pointAlong(poly, d);
  const before = pointAlong(poly, d - eps);
  const after = pointAlong(poly, d + eps);
  const dx = after.x - before.x, dy = after.y - before.y;
  const angle = Math.hypot(dx, dy) > 1e-6
    ? Math.atan2(dy, dx)
    : Math.atan2(d <= 0 ? poly.startTan.y : poly.endTan.y, d <= 0 ? poly.startTan.x : poly.endTan.x);
  return { x: pos.x, y: pos.y, angle };
}

/** Where the start handle sits on a path-bent text, in source-space pixels (`text.x`, `text.y` included). */
export function textPathStartHandle(bend: TextPathBend, origin: Point): TextBendPlace | null {
  const poly = samplePolyline(bend);
  if (!poly) return null;
  const pose = poseAlong(poly, bend.start * poly.total, Math.min(poly.total * 0.02, 2));
  return { x: origin.x + pose.x, y: origin.y + pose.y, angle: pose.angle };
}

/** Nearest 0..1 start share along the path for a pointer in source-space pixels. */
export function textPathNearestStart(bend: TextPathBend, origin: Point, sourcePoint: Point): number {
  const poly = samplePolyline(bend);
  if (!poly) return bend.start;
  const localX = sourcePoint.x - origin.x;
  const localY = sourcePoint.y - origin.y;
  let bestDistSq = Infinity;
  let bestD = bend.start * poly.total;
  const { points, cumulative, total } = poly;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!, b = points[i + 1]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, ((localX - a.x) * dx + (localY - a.y) * dy) / lenSq)) : 0;
    const px = a.x + dx * t, py = a.y + dy * t;
    const distSq = (localX - px) ** 2 + (localY - py) ** 2;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestD = cumulative[i]! + (cumulative[i + 1]! - cumulative[i]!) * t;
    }
  }
  return Math.max(0, Math.min(1, bestD / total));
}

/**
 * Places every piece of every line along a Pen path, with middle-height spacing so letters neither bunch in valleys
 * nor fan apart over crests. Closed paths cap long lines so the last letter stops before hitting the first.
 * `anchor` is the point of the words, counted from their middle like `s`, that stands at the bend's `start`.
 */
export function placeTextOnPath(
  bend: TextPathBend,
  lines: readonly TextBendLine[],
  origin: Point,
  fontSize: number,
  anchor = 0,
): TextBendPlace[][] {
  const poly = samplePolyline(bend);
  if (!poly || !lines.length) {
    return lines.map((line) => line.pieces.map(({ s }) => ({ x: origin.x + s, y: origin.y + line.drop, angle: 0 })));
  }
  const eps = Math.min(poly.total * 0.02, Math.max(1, fontSize * 0.08));
  const step = Math.max(0.75, fontSize / 16);
  const middle = fontSize * MIDDLE;
  const d0 = bend.start * poly.total;

  return lines.map((line) => {
    if (!line.pieces.length) return [];
    const normalHeight = middle - line.drop;
    const middleAt = (d: number): Point => {
      const pose = poseAlong(poly, d, eps);
      return { x: pose.x + normalHeight * Math.sin(pose.angle), y: pose.y - normalHeight * Math.cos(pose.angle) };
    };
    let scale = 1;
    if (poly.closed) {
      let loopLen = 0;
      let prevM = middleAt(0);
      for (let d = step; d < poly.total; d += step) {
        const nextM = middleAt(d);
        loopLen += Math.max(step * 0.2, Math.hypot(nextM.x - prevM.x, nextM.y - prevM.y));
        prevM = nextM;
      }
      const rem = poly.total - Math.floor(poly.total / step) * step;
      if (rem > 1e-6) {
        const endM = middleAt(poly.total);
        loopLen += Math.max(rem * 0.2, Math.hypot(endM.x - prevM.x, endM.y - prevM.y));
      }
      const span = lineLength(line);
      const limit = Math.max(fontSize, loopLen - fontSize * CLOSING_GAP);
      if (span > limit) scale = limit / span;
    }

    const offsets = line.pieces.map((piece) => (piece.s - anchor) * scale);
    const order = line.pieces.map((_piece, index) => index).sort((a, b) => Math.abs(offsets[a]!) - Math.abs(offsets[b]!));
    const ds = new Array<number>(line.pieces.length);

    // One walk forward and one back from d0, nearest letters first: a long line costs its length once, not once per letter.
    const walker = (sign: 1 | -1) => {
      let d = d0;
      let walked = 0;
      let prevM = middleAt(d);
      return (goal: number): number => {
        if (goal <= walked) return d;
        for (;;) {
          const nextD = d + sign * step;
          const nextM = middleAt(nextD);
          const covered = Math.max(step * 0.35, Math.hypot(nextM.x - prevM.x, nextM.y - prevM.y));
          if (walked + covered >= goal) {
            return d + sign * step * ((goal - walked) / covered);
          }
          walked += covered;
          d = nextD;
          prevM = nextM;
        }
      };
    };
    const forward = walker(1);
    const backward = walker(-1);
    for (const index of order) {
      const target = offsets[index]!;
      ds[index] = target < 0 ? backward(-target) : forward(target);
    }
    return ds.map((d) => {
      const pose = poseAlong(poly, d, eps);
      return {
        x: origin.x + pose.x - line.drop * Math.sin(pose.angle),
        y: origin.y + pose.y + line.drop * Math.cos(pose.angle),
        angle: pose.angle,
      };
    });
  });
}

/**
 * Places every piece of every line on the bend. Arc and Circle put all lines on rings round one centre: below a hill's
 * first line they run inside, below a smile's outside, so lines never cross. Arc's 100 is a half circle, Circle's 100 a
 * closed ring with one space's gap. No line runs over itself.
 */
export function placeTextOnBend(bend: TextBend, lines: readonly TextBendLine[], center: Point, fontSize: number): TextBendPlace[][] {
  if (bend.style === 'path') return placeTextOnPath(bend, lines, center, fontSize);
  const share = Math.min(1, Math.abs(bend.amount) / 100);
  const up = bend.amount > 0;
  if (!lines.length || share === 0) return lines.map((line) => line.pieces.map(({ s }) => ({ x: center.x + s, y: center.y + line.drop, angle: 0 })));
  const longest = Math.max(fontSize, ...lines.map(lineLength));
  if (bend.style === 'wave') return placeOnWave(lines, center, fontSize, share * fontSize * 0.5 * (up ? 1 : -1), longest);

  const middle = fontSize * MIDDLE;
  const sweep = share * (bend.style === 'circle' ? TAU : Math.PI);
  const close = bend.style === 'circle' ? fontSize * CLOSING_GAP : 0;
  // Each line's ring, at the letters' middle, is the first line's ring less (hill) or more (smile) its drop.
  const side = up ? -1 : 1;
  const deepest = Math.max(0, ...lines.map((line) => line.drop));
  // The widest line sets the sweep as if it ran on the first ring. A line on a smaller ring takes more of its circle, up
  // to a closed ring and no further; the innermost ring stays wide enough for upright letters. Past that point a text of
  // several lines bends no further, because its inner lines have no room left.
  const radius = Math.max(
    (longest + close) / sweep,
    fontSize * SMALLEST_RING + (up ? deepest : 0),
    ...lines.map((line) => (lineLength(line) + fontSize * CLOSING_GAP) / TAU - side * line.drop),
  );
  const middleY = center.y - middle;
  const centreY = up ? middleY + radius : middleY - radius;
  return lines.map((line) => {
    const ring = radius + side * line.drop;
    const foot = up ? ring - middle : ring + middle;
    return line.pieces.map(({ s }) => {
      const turn = s / ring;
      return up
        ? { x: center.x + foot * Math.sin(turn), y: centreY - foot * Math.cos(turn), angle: turn }
        : { x: center.x + foot * Math.sin(turn), y: centreY + foot * Math.cos(turn), angle: -turn };
    });
  });
}

function placeOnWave(lines: readonly TextBendLine[], center: Point, fontSize: number, height: number, longest: number): TextBendPlace[][] {
  const length = Math.max(fontSize * 6, longest / 1.2);
  const k = TAU / length;
  const rise = (x: number) => height * Math.sin(k * x);
  const slope = (x: number) => height * k * Math.cos(k * x);
  // How much the wave bends at x, positive over a crest, where the letters' heads fan out. Screen y runs down, so a
  // crest is where rise'' is positive and the sign is turned: the wrong sign doubles the gaps there instead of evening them.
  const curve = (x: number) => -height * k * k * Math.sin(k * x) / (1 + slope(x) ** 2) ** 1.5;
  const middle = fontSize * MIDDLE;
  const step = Math.max(0.5, fontSize / 16);
  // The distance the letters' middle covers over one step of the baseline: longer over a crest, shorter in a trough.
  const grow = (at: number) => Math.hypot(step, slope(at) * step) * Math.max(0.2, 1 + middle * curve(at));
  // One walk out from the middle each way per line, so a long line costs its length once, not once per letter.
  const walker = (sign: 1 | -1) => {
    let x = 0, walked = 0;
    return (goal: number): number => {
      for (;;) {
        const covered = grow(x + sign * step / 2);
        if (walked + covered >= goal) return x + sign * step * ((goal - walked) / covered);
        walked += covered;
        x += sign * step;
      }
    };
  };
  return lines.map((line) => {
    const xs = new Array<number>(line.pieces.length);
    const order = line.pieces.map((_piece, index) => index).sort((a, b) => Math.abs(line.pieces[a]!.s) - Math.abs(line.pieces[b]!.s));
    const right = walker(1), left = walker(-1);
    for (const index of order) {
      const s = line.pieces[index]!.s;
      xs[index] = s < 0 ? left(-s) : right(s);
    }
    return xs.map((x) => ({ x: center.x + x, y: center.y + line.drop + rise(x), angle: Math.atan(slope(x)) }));
  });
}

/** What a bend needs of its text: where it hangs, and by which side. */
type HungText = Pick<TextContent, 'align' | 'x' | 'y'>;

/** The straight lines a bend starts from: the middle of the widest one, the first baseline, and how to place pieces. */
function straightLines(bend: TextBend, layout: TextEditingLayout, { align, x, y }: HungText) {
  const lines = layout.editingLines.slice(0, layout.maxLines);
  const left = Math.min(...lines.map((line) => line.left));
  const right = Math.max(...lines.map((line) => line.left + line.width));
  const middle = (left + right) / 2;
  const firstBaseline = layout.anchorY + (lines[0]?.baseline ?? 0);
  const drop = (index: number) => layout.anchorY + lines[index]!.baseline - firstBaseline;
  const place = (bent: readonly TextBendLine[]) => (bend.style === 'path'
    // As beside a point: words set to the left begin at the path's place, centered ones stand in its middle.
    ? placeTextOnPath(bend, bent, { x, y }, layout.effectiveFontSize, align === 'center' ? 0 : (align === 'right' ? right : left) - middle)
    : placeTextOnBend(bend, bent, { x: middle, y: firstBaseline }, layout.effectiveFontSize));
  return { drop, lines, middle, place };
}

/**
 * Places every caret stop of every visible line on the bend, using the exact same geometry `paintTextOnBend` uses so
 * the blinking cursor, click hit-testing and selection follow the letters on the curve.
 */
export function placeTextBendStops(bend: TextBend, layout: TextEditingLayout, text: HungText): TextBendPlace[][] {
  const { drop, lines, middle, place } = straightLines(bend, layout, text);
  return place(lines.map((line, index) => {
    const rtl = line.fragments.some((fragment) => textBendPieces(fragment.text).rightToLeft);
    return { drop: drop(index), pieces: line.caretStops.map((stop) => ({ s: line.left + (rtl ? line.width - stop.x : stop.x) - middle, width: 0 })) };
  }));
}

/** The box round the band that bent lines fill on their curve, from the text's own origin: the bent form of `textFrameBox`. */
export function bentTextFrameBox(bend: TextBend, layout: TextEditingLayout, text: HungText): { x: number; y: number; w: number; h: number } | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  placeTextBendStops(bend, layout, text).forEach((places, index) => {
    const { ascent, height } = layout.editingLines[index]!;
    for (const { angle, x, y } of places) {
      for (const up of [ascent, ascent - height]) {
        const at = { x: x - text.x + up * Math.sin(angle), y: y - text.y - up * Math.cos(angle) };
        left = Math.min(left, at.x); right = Math.max(right, at.x);
        top = Math.min(top, at.y); bottom = Math.max(bottom, at.y);
      }
    }
  });
  return left < right && top < bottom ? { x: left, y: top, w: right - left, h: bottom - top } : null;
}

/**
 * Half-spans of a decoration bar (underline or strikethrough) at vertical offset `yCenter` from a piece's baseline,
 * adjusted to the true chord distance to neighboring decorated pieces so smiles/troughs never split into dashes and
 * tight hills do not overhang.
 */
export function curvedDecorationSpan(
  rowPlaces: readonly TextBendPlace[],
  pieces: readonly { readonly width: number; readonly hasBar: boolean }[],
  index: number,
  yCenter: number,
): { readonly x: number; readonly width: number } {
  const piece = pieces[index]!;
  const half = piece.width / 2;
  if (half <= 0) return { x: 0, width: 0 };
  const place = rowPlaces[index]!;
  const barCenter = (pose: TextBendPlace) => ({ x: pose.x - yCenter * Math.sin(pose.angle), y: pose.y + yCenter * Math.cos(pose.angle) });
  const here = barCenter(place);
  const sideReach = (neighborIndex: number): number => {
    const nb = pieces[neighborIndex];
    const nbPose = rowPlaces[neighborIndex];
    if (!nb?.hasBar || !nbPose || nb.width <= 0) return half;
    const there = barCenter(nbPose);
    const dist = Math.hypot(here.x - there.x, here.y - there.y);
    const share = piece.width / (piece.width + nb.width);
    return Math.min(piece.width * 1.8, Math.max(half * 0.4, dist * share + BAR_JOIN_OVERLAP_PX));
  };
  const left = sideReach(index - 1);
  const right = sideReach(index + 1);
  return { x: -left, width: left + right };
}

/**
 * Paints a laid-out text on its bend, one upright piece at a time, through the same font, ink and decoration calls
 * the straight path uses. Each piece keeps its advance after the piece before it, kerning included.
 */
export function paintTextOnBend(
  ctx: BendCanvas,
  bend: TextBend,
  layout: TextEditingLayout,
  text: HungText,
  applyStyle: (style: ResolvedRunStyle) => void,
  decorate: (style: ResolvedRunStyle, x: number, baselineY: number, width: number) => void,
): void {
  const { drop, lines, middle, place: placeLines } = straightLines(bend, layout, text);
  type Piece = { text: string; style: ResolvedRunStyle; s: number; width: number };
  const laid: Piece[][] = lines.map((line) => line.fragments.flatMap((fragment) => {
    applyStyle(fragment.style);
    const { pieces, rightToLeft } = textBendPieces(fragment.text);
    const spacing = fragment.style.letterSpacing;
    // A piece's advance is the pair it makes with the one before, less that one alone: kerning stays, and the cost
    // stays one short measure per piece instead of the whole line again for each.
    const widths = pieces.map((piece, index) => {
      const before = index ? pieces[index - 1]! : '';
      return ctx.measureText(before + piece).width - (before ? ctx.measureText(before).width : 0) + spacing;
    });
    // A right-to-left run reads from its right end: its first word stands rightmost.
    const order = rightToLeft ? pieces.map((_piece, index) => pieces.length - 1 - index) : pieces.map((_piece, index) => index);
    let cursor = line.left + fragment.x - middle;
    return order.map((index) => {
      const piece = { text: pieces[index]!, style: fragment.style, s: cursor + widths[index]! / 2, width: widths[index]! };
      cursor += widths[index]!;
      return piece;
    });
  }));
  const places = placeLines(laid.map((pieces, index) => ({ drop: drop(index), pieces })));

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  laid.forEach((pieces, row) => {
    const rowPlaces = places[row]!;
    const underlined = pieces.map((piece) => ({ width: piece.width, hasBar: piece.style.underline }));
    const struck = pieces.map((piece) => ({ width: piece.width, hasBar: piece.style.strikethrough }));
    pieces.forEach((piece, index) => {
      const place = rowPlaces[index]!;
      applyStyle(piece.style);
      ctx.fillStyle = piece.style.color;
      const ink = piece.width - piece.style.letterSpacing;
      ctx.save();
      ctx.translate(place.x, place.y);
      ctx.rotate(place.angle);
      // A space paints no letter, but an underline or strikethrough runs on under it.
      if (piece.text.trim()) ctx.fillText(piece.text, -ink / 2, -piece.style.baselineShift);
      const em = Math.max(1, piece.style.fontSize);
      if (piece.style.underline) {
        const span = curvedDecorationSpan(rowPlaces, underlined, index, -piece.style.baselineShift + em * UNDERLINE_CENTER_EM);
        decorate({ ...piece.style, strikethrough: false }, span.x, -piece.style.baselineShift, span.width);
      }
      if (piece.style.strikethrough) {
        const span = curvedDecorationSpan(rowPlaces, struck, index, -piece.style.baselineShift + em * STRIKETHROUGH_CENTER_EM);
        decorate({ ...piece.style, underline: false }, span.x, -piece.style.baselineShift, span.width);
      }
      ctx.restore();
    });
  });
}

/** Scripts whose letters join or reorder: these bend whole words, so the joins hold. */
const JOINED_SCRIPT = /[\u0590-\u08ff\u0900-\u0dff\u0f00-\u0fff\u1000-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufeff]/u;
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/u;

/** The pieces one run of text bends as: letters, or for joined scripts whole words with their spaces apart. */
export function textBendPieces(value: string): { readonly pieces: string[]; readonly rightToLeft: boolean } {
  if (JOINED_SCRIPT.test(value)) {
    return { pieces: value.split(/(\s+)/u).filter((piece) => piece.length > 0), rightToLeft: RIGHT_TO_LEFT.test(value) };
  }
  const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  return { pieces: segmenter ? Array.from(segmenter.segment(value), (part) => part.segment) : Array.from(value), rightToLeft: false };
}
