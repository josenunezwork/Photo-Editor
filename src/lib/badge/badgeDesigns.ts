import { shapePathFromRect, type VectorAnchor, type VectorPath, type VectorSubpath } from '@/model/VectorContent';
import type { Point, Size } from '@/model/types';

/** The four corners of a photo, in the order a tie is settled. */
export const PHOTO_CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type PhotoCorner = (typeof PHOTO_CORNERS)[number];

/** What a badge says until its own words are typed. */
export type BadgeWords = 'percent' | 'price' | 'new' | 'sale';

export interface BadgeDesign {
  readonly id: string;
  readonly name: string;
  readonly words: BadgeWords;
  readonly outlined?: true;
  /** `inset` keeps the margin on both sides, `side` lies against the left or right edge, `top` hangs from the top one, `corner` runs across the corner. */
  readonly seat: 'inset' | 'side' | 'top' | 'corner';
  /** As shares of the badge measure, a sixth of the photo's short side. */
  readonly w: number;
  readonly h: number;
}

export const BADGE_DESIGNS: readonly BadgeDesign[] = [
  { id: 'circle', name: 'Circle', words: 'percent', seat: 'inset', w: 1, h: 1 },
  { id: 'burst', name: 'Burst', words: 'sale', seat: 'inset', w: 1.12, h: 1.12 },
  { id: 'seal', name: 'Seal', words: 'new', seat: 'inset', w: 1.06, h: 1.06 },
  { id: 'ring', name: 'Outlined circle', words: 'percent', outlined: true, seat: 'inset', w: 1, h: 1 },
  { id: 'pill', name: 'Pill', words: 'new', seat: 'inset', w: 1.12, h: 0.5 },
  { id: 'price-tag', name: 'Price tag', words: 'price', seat: 'inset', w: 1.62, h: 0.6 },
  { id: 'block', name: 'Block', words: 'price', seat: 'inset', w: 1.36, h: 0.6 },
  { id: 'pill-line', name: 'Outlined pill', words: 'new', outlined: true, seat: 'inset', w: 1.12, h: 0.5 },
  { id: 'ribbon', name: 'Corner ribbon', words: 'sale', seat: 'corner', w: 1.56, h: 0.42 },
  { id: 'strip', name: 'Strip', words: 'sale', seat: 'side', w: 1.28, h: 0.48 },
  { id: 'flag', name: 'Hanging flag', words: 'percent', seat: 'top', w: 0.72, h: 1 },
  { id: 'price-tag-line', name: 'Outlined price tag', words: 'price', outlined: true, seat: 'inset', w: 1.62, h: 0.6 },
];

/** Where a badge goes: into a corner, or `slide` photo pixels from its seat there. */
export interface BadgePlace {
  readonly corner: PhotoCorner;
  readonly slide?: Point;
}

/** The clear space between a badge and the photo's edges, as a share of the badge measure. */
const MARGIN = 0.28;
const OUTLINE = 0.045;
/** Handle length of a quarter turn, as a share of its radius. */
const ROUND = 0.5523;

export interface BadgeSeat {
  readonly path: VectorPath;
  /** Where the middle of the words belongs, and how they are turned, in radians. */
  readonly center: Point;
  readonly angle: number;
  readonly outline: number;
  /** What the badge covers. */
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

const closed = (anchors: VectorAnchor[]): VectorSubpath => ({ closed: true, anchors });

/** A polygon whose corners are rounded by `radius`, each no further than its shorter side allows. */
function roundedPolygon(points: readonly Point[], radius: number): VectorSubpath {
  return closed(points.flatMap((corner, index): VectorAnchor[] => {
    const toward = (other: Point) => {
      const length = Math.hypot(other.x - corner.x, other.y - corner.y);
      const reach = Math.min(radius, length / 2) / length;
      const along = (share: number) => ({ x: corner.x + (other.x - corner.x) * reach * share, y: corner.y + (other.y - corner.y) * reach * share });
      return { cut: along(1), handle: along(1 - ROUND) };
    };
    const before = toward(points[(index + points.length - 1) % points.length]!), after = toward(points[(index + 1) % points.length]!);
    return [{ ...before.cut, hOut: before.handle }, { ...after.cut, hIn: after.handle }];
  }));
}

/** Drawn the other way round, a subpath inside another is a hole in it. */
function hole(cx: number, cy: number, radius: number): VectorSubpath {
  const [circle] = shapePathFromRect('ellipse', { x: cx - radius, y: cy - radius, w: 2 * radius, h: 2 * radius }).subpaths;
  return closed([...circle!.anchors].reverse().map(({ x, y, hIn, hOut }) => ({ x, y, ...(hOut ? { hIn: hOut } : {}), ...(hIn ? { hOut: hIn } : {}) })));
}

function burst(center: Point, radius: number): VectorSubpath {
  const points = 18;
  return roundedPolygon(Array.from({ length: points * 2 }, (_, index) => {
    const turn = (index / points) * Math.PI - Math.PI / 2, reach = index % 2 === 0 ? radius : radius * 0.87;
    return { x: center.x + Math.cos(turn) * reach, y: center.y + Math.sin(turn) * reach };
  }), radius * 0.03);
}

/** A wax seal's edge: round lobes that meet in valleys. */
function seal(center: Point, radius: number): VectorSubpath {
  const lobes = 14, half = Math.PI / lobes, valley = radius * 0.93;
  const lift = ((4 * radius) / (valley * Math.cos(half)) - 1) / 3;
  return closed(Array.from({ length: lobes }, (_, index) => {
    const turn = 2 * half * index - Math.PI / 2 - half;
    const at = (reach: number) => ({ x: center.x + Math.cos(turn) * reach, y: center.y + Math.sin(turn) * reach });
    return { ...at(valley), hIn: at(valley * lift), hOut: at(valley * lift) };
  }));
}

/** `design` on a photo of `frame` size, drawn for one place on it. `measure` is the length its shares are of. */
export function seatBadge(design: BadgeDesign, frame: Size, { corner, slide }: BadgePlace, measure: number): BadgeSeat {
  const right = corner.endsWith('right'), bottom = corner.startsWith('bottom');
  const outline = design.outlined ? Math.max(1.5, measure * OUTLINE) : 0;
  const whole = (value: number) => Math.max(1, Math.round(value));
  const w = whole(design.w * measure), h = whole(design.h * measure), margin = whole(MARGIN * measure);

  if (design.seat === 'corner') {
    // The band's far edge meets the photo `far` from the corner on both sides.
    const far = w, near = whole(w - h * Math.SQRT2);
    const place = (x: number, y: number): Point => ({ x: right ? frame.w - x : x, y: bottom ? frame.h - y : y });
    const points = [place(near, 0), place(far, 0), place(0, far), place(0, near)];
    const box = { x: right ? frame.w - far : 0, y: bottom ? frame.h - far : 0, w: far, h: far };
    return { path: { subpaths: [closed(points)] }, center: place((near + far) / 4, (near + far) / 4), angle: (right === bottom ? -1 : 1) * Math.PI / 4, outline, box };
  }

  const x = (design.seat === 'side' ? (right ? frame.w - w : 0) : right ? frame.w - margin - w : margin) + (slide?.x ?? 0);
  const y = (design.seat === 'top' ? 0 : bottom ? frame.h - margin - h : margin) + (slide?.y ?? 0);
  const box = { x, y, w, h };
  const middle = { x: x + w / 2, y: y + h / 2 };
  const seated = (path: VectorPath, center: Point = middle): BadgeSeat => ({ path, center, angle: 0, outline, box });
  switch (design.id) {
    case 'circle': case 'ring': return seated(shapePathFromRect('ellipse', box));
    case 'pill': case 'pill-line': return seated(shapePathFromRect('rect', box, undefined, { cornerRadius: h / 2 }));
    case 'block': return seated(shapePathFromRect('rect', box, undefined, { cornerRadius: h * 0.18 }));
    case 'burst': return seated({ subpaths: [burst(middle, w / 2)] });
    case 'seal': return seated({ subpaths: [seal(middle, w / 2)] });
    case 'strip': {
      const notch = h * 0.34, inner = right ? x : x + w, outer = right ? frame.w : 0, cut = right ? inner + notch : inner - notch;
      return seated({ subpaths: [closed([{ x: outer, y }, { x: inner, y }, { x: cut, y: middle.y }, { x: inner, y: y + h }, { x: outer, y: y + h }])] },
        { x: (outer + cut) / 2, y: middle.y });
    }
    case 'flag': {
      const notch = w * 0.24;
      return seated({ subpaths: [closed([{ x, y: 0 }, { x: x + w, y: 0 }, { x: x + w, y: h }, { x: middle.x, y: h - notch }, { x, y: h }])] },
        { x: middle.x, y: (h - notch) / 2 });
    }
    default: {
      const shoulder = h * 0.42, eye = h * 0.085, eyeX = x + h * 0.4;
      const body = roundedPolygon([{ x: x + shoulder, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x: x + shoulder, y: y + h }, { x, y: middle.y }], h * 0.12);
      return seated({ subpaths: [body, hole(eyeX, middle.y, eye)] }, { x: (eyeX + eye + x + w) / 2, y: middle.y });
    }
  }
}

/**
 * The places a design can take, best kind first: corners, then along the edges, then anywhere. A flag hangs from the
 * top edge, a strip keeps to a side, and a ribbon only runs across a corner.
 */
export function badgePlaces(design: BadgeDesign, frame: Size, measure: number): readonly (readonly BadgePlace[])[] {
  const corners = PHOTO_CORNERS.filter((corner) => design.seat !== 'top' || corner.startsWith('top')).map((corner): BadgePlace => ({ corner }));
  if (design.seat === 'corner') return [corners];
  const first = seatBadge(design, frame, { corner: 'top-left' }, measure).box, last = seatBadge(design, frame, { corner: 'bottom-right' }, measure).box;
  const steps = (room: number) => {
    const count = Math.max(1, Math.ceil(room / (measure / 2)));
    return room > 0 ? Array.from({ length: count + 1 }, (_, index) => Math.round((room * index) / count)) : [0];
  };
  const across = steps(last.x - first.x), down = steps(design.seat === 'top' ? 0 : last.y - first.y);
  const edges: BadgePlace[] = [], inner: BadgePlace[] = [];
  down.forEach((y, row) => across.forEach((x, column) => {
    const atSide = column === 0 || column === across.length - 1;
    // A strip is drawn for the side it lies against.
    if (design.seat === 'side') { if (atSide) edges.push({ corner: column === 0 ? 'top-left' : 'top-right', slide: { x: 0, y } }); return; }
    (atSide || row === 0 || row === down.length - 1 ? edges : inner).push({ corner: 'top-left', slide: { x, y } });
  }));
  return [corners, edges, inner];
}

/** A sixth of the photo's short side. */
export const badgeMeasure = (frame: Size): number => Math.max(12, Math.min(frame.w, frame.h) / 6);
