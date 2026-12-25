/**
 * Where words fit on a photo: how far each part of it is from the calm ground they were set on, what stands in front of
 * them, and how much of the thing in the photo a crop keeps. Pure arithmetic on a small picture of the ground.
 */
import type { ContentBox } from '@/lib/layer/layerContentBounds';

import type { Rgb } from './canvasFrame';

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
}

export interface GroundRoom {
  /** 0 where the ground is like the one the words stood on, 1 where it is a thing. A box in the picture's own pixels; outside it is the edge color. */
  readonly trouble: (box: ContentBox) => number;
  /** The share of a box that something stands in front of. */
  readonly hidden: (box: ContentBox) => number;
  /** The share of the things in the photo that lies inside a box. */
  readonly kept: (box: ContentBox) => number;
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
export function groundRoom({ data, edge, front, height, width }: GroundLook, picture: { readonly width: number; readonly height: number }, words: readonly ContentBox[]): GroundRoom | null {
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
  };
}
