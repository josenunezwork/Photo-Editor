/** The angle of a flat square thing by its outline: a card, a wallet, a book. A pattern or a print on it has lines of its own, and they say nothing of how it lies. */
interface Cover { readonly data: Uint8ClampedArray | Uint8Array; readonly width: number; readonly height: number }
type Point = readonly [number, number];

/** Of the smallest rectangle around it: a thing that fills so much of it is a rectangle, with round corners or a strap. */
const FILLS = 0.86;

/** The corners of the outline, going round: of each row the first and the last solid pixel is enough. */
function hullOf({ data, height, width }: Cover): { readonly hull: Point[]; readonly pixels: number } {
  const ends: Point[] = [];
  let pixels = 0;
  for (let y = 0; y < height; y += 1) {
    let first = -1, last = -1;
    for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! >= 128) { if (first < 0) first = x; last = x; pixels += 1; }
    if (first >= 0) ends.push([first, y], [last + 1, y], [first, y + 1], [last + 1, y + 1]);
  }
  const sorted = ends.sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (points: readonly Point[]): Point[] => {
    const out: Point[] = [];
    for (const point of points) {
      while (out.length > 1) { const [a, b] = [out.at(-2)!, out.at(-1)!]; if ((b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]) > 0) break; out.pop(); }
      out.push(point);
    }
    return out.slice(0, -1);
  };
  return { hull: [...half(sorted), ...half([...sorted].reverse())], pixels };
}

/** Degrees, clockwise, by which it is to be turned to lie level: from -45 to 45. Null when its outline is no rectangle. */
export function outlineAngle(cover: Cover): number | null {
  const { hull, pixels } = hullOf(cover);
  let best = { area: Infinity, angle: 0 };
  for (let n = 0; n < hull.length; n += 1) {
    const [ax, ay] = hull[n]!, [bx, by] = hull[(n + 1) % hull.length]!, long = Math.hypot(bx - ax, by - ay);
    if (long === 0) continue;
    const ux = (bx - ax) / long, uy = (by - ay) / long;
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const [x, y] of hull) { const along = x * ux + y * uy, across = y * ux - x * uy; left = Math.min(left, along); right = Math.max(right, along); top = Math.min(top, across); bottom = Math.max(bottom, across); }
    const area = (right - left) * (bottom - top);
    if (area < best.area) { const lies = Math.atan2(uy, ux) * 180 / Math.PI; best = { area, angle: Math.round(lies / 90) * 90 - lies }; }
  }
  return pixels > 0 && pixels / best.area >= FILLS ? best.angle : null;
}
