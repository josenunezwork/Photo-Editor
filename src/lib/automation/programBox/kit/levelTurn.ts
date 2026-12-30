/** Turns a picture until its own long straight lines stand upright and level. An angle that was read off a small picture is a few degrees wrong; the lines are not. */
import { checkedPicture, resize, turn, type Picture } from './pictures';

/** Degrees to each side of the named angle that are tried, first and then finer; the longer side it is measured on; and the most edge points. Where the lines still come together better at the end of that, it goes on, up to so far from the named angle. */
const REACH = 10, FARTHEST = 20, STEP = 0.25, FINE = 0.05, EDGE = 700, POINTS = 24_000;
/** A line counts for an angle when it runs within so many degrees of upright or level there. */
const ALONG = 4;
/** The best angle is taken only when its lines come together so many times better than usual among those tried. */
const PLAIN = 1.25;

interface EdgePoint { readonly x: number; readonly y: number; /** Which way it gets lighter, in degrees. */ readonly way: number; readonly weight: number }

function edgePoints(picture: Picture): EdgePoint[] {
  const long = Math.max(picture.width, picture.height), { data, height, width } = long > EDGE ? resize(picture, { width: Math.max(1, Math.round((picture.width * EDGE) / long)) }) : picture;
  // The outline of a thing that was cut out is an edge, too, whatever its color.
  const light = Float32Array.from({ length: width * height }, (_, p) => { const a = data[p * 4 + 3]! / 255; return (data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11) * a - 255 * (1 - a); }), all: EdgePoint[] = [];
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const at = (dx: number, dy: number): number => light[(y + dy) * width + x + dx]!;
    const across = at(1, -1) + 2 * at(1, 0) + at(1, 1) - at(-1, -1) - 2 * at(-1, 0) - at(-1, 1), down = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - at(-1, -1) - 2 * at(0, -1) - at(1, -1), much = Math.hypot(across, down);
    if (much > 60) all.push({ x: x - width / 2, y: y - height / 2, way: Math.atan2(down, across) * 180 / Math.PI, weight: Math.min(much, 400) });
  }
  return all.length > POINTS ? all.sort((a, b) => b.weight - a.weight).slice(0, POINTS) : all;
}

/** How well the lines come together at an angle: many points of one line then lie in one row or column. */
function together(points: readonly EdgePoint[], degrees: number): number {
  const cos = Math.cos(degrees * Math.PI / 180), sin = Math.sin(degrees * Math.PI / 180), half = EDGE, rows = new Float64Array(half * 2 + 2), columns = new Float64Array(half * 2 + 2);
  for (const { way, weight, x, y } of points) {
    const now = way + degrees, off = now - Math.round(now / 90) * 90;
    if (Math.abs(off) > ALONG) continue;
    const isUpright = Math.round(now / 90) % 2 === 0, place = (isUpright ? x * cos - y * sin : x * sin + y * cos) + half, cell = Math.floor(place), part = place - cell, into = isUpright ? columns : rows;
    into[cell]! += weight * (1 - part); into[cell + 1]! += weight * part;
  }
  return rows.reduce((sum, one) => sum + one * one, 0) + columns.reduce((sum, one) => sum + one * one, 0);
}

/** The angle near `degrees` at which its straight lines stand upright and level; `degrees` itself where it has none. */
export function levelAngle(picture: Picture, degrees: number): number {
  const points = edgePoints(checkedPicture(picture));
  let best = { angle: degrees, much: 0 };
  for (let middle = degrees; ; middle = best.angle) {
    const tried = Array.from({ length: Math.round(REACH * 2 / STEP) + 1 }, (_, n) => { const angle = middle - REACH + n * STEP; return { angle, much: together(points, angle) }; }).filter(({ angle }) => Math.abs(angle - degrees) <= FARTHEST);
    const usual = tried.map(({ much }) => much).sort((a, b) => a - b)[tried.length >> 1]!, now = tried.reduce((most, one) => (one.much > most.much ? one : most));
    if (!points.length || now.much <= usual * PLAIN) return degrees;
    const isEnd = now.angle !== best.angle && Math.abs(now.angle - middle) > REACH - ALONG && Math.abs(now.angle - degrees) < FARTHEST;
    best = now;
    if (!isEnd) break;
  }
  const finer = Array.from({ length: Math.round(STEP * 2 / FINE) + 1 }, (_, n) => { const angle = best.angle - STEP + n * FINE; return { angle, much: together(points, angle) }; }).reduce((most, one) => (one.much > most.much ? one : most));
  return Math.round(finer.angle * 100) / 100;
}

/** `turn` as a program has it. */
export function turnTo(picture: Picture, degrees: number, { level = false }: { readonly level?: boolean } = {}): Picture {
  return turn(picture, level && Number.isFinite(degrees) ? levelAngle(picture, degrees) : degrees);
}
