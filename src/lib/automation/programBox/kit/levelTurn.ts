/** Turns a picture until its own long straight lines stand upright and level. An angle that was read off a small picture is a few degrees wrong; the lines are not. */
import { outlineAngle } from './outlineAngle';
import { checkedPicture, resize, turn, type Picture } from './pictures';

/** Degrees to each side of the named angle that are tried, first and then finer; the longer side it is measured on; and the most edge points. Where the lines still come together better at the end of that, it goes on, up to so far from the named angle. */
const REACH = 10, FARTHEST = 20, STEP = 0.25, FINE = 0.05, EDGE = 700, POINTS = 24_000;
/** Whoever names no angle has not seen one: a thing whose outline is a rectangle is then tried all the way round to the next side, and one farther off is taken when its lines come together so many times better than any near. The lines alone do not say it: a cap, a fan of cards and a cloth with a pattern stand upright, and have long lines that do not. */
const HALFWAY = 43, FAR_BETTER = 1.3;
/** A line counts for an angle when it runs within so many degrees of upright or level there. */
const ALONG = 4;
/** The best angle is taken only when its lines come together so many times better than usual among those tried. */
const PLAIN = 1.25;

interface EdgePoint { readonly x: number; readonly y: number; /** Which way it gets lighter, in degrees. */ readonly way: number; readonly weight: number }

/** A photo with its four corners is the whole of a scene: its angle is seen well, and its lines are those of many things. */
const isWhole = ({ data, height, width }: Picture): boolean => [0, width - 1, (height - 1) * width, height * width - 1].every((p) => data[p * 4 + 3] === 255);
/** In a whole photo the edge of a table is faint, and a dark outline is worth no more than so much. */
const FAINT = 20, MOST = 120;

function edgePoints(picture: Picture): EdgePoint[] {
  const long = Math.max(picture.width, picture.height), { data, height, width } = long > EDGE ? resize(picture, { width: Math.max(1, Math.round((picture.width * EDGE) / long)) }) : picture;
  const [least, most] = isWhole(picture) ? [FAINT, MOST] : [60, 400];
  // The outline of a thing that was cut out is an edge, too, whatever its color.
  const light = Float32Array.from({ length: width * height }, (_, p) => { const a = data[p * 4 + 3]! / 255; return (data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11) * a - 255 * (1 - a); }), all: EdgePoint[] = [];
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const at = (dx: number, dy: number): number => light[(y + dy) * width + x + dx]!;
    const across = at(1, -1) + 2 * at(1, 0) + at(1, 1) - at(-1, -1) - 2 * at(-1, 0) - at(-1, 1), down = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - at(-1, -1) - 2 * at(0, -1) - at(1, -1), much = Math.hypot(across, down);
    if (much > least) all.push({ x: x - width / 2, y: y - height / 2, way: Math.atan2(down, across) * 180 / Math.PI, weight: Math.min(much, most) });
  }
  return all.length > POINTS ? all.sort((a, b) => b.weight - a.weight).slice(0, POINTS) : all;
}

/** How well the level and the upright lines come together at an angle: many points of one line then lie in one row or column. */
function linesAt(points: readonly EdgePoint[], degrees: number): readonly [number, number] {
  const cos = Math.cos(degrees * Math.PI / 180), sin = Math.sin(degrees * Math.PI / 180), half = EDGE, rows = new Float64Array(half * 2 + 2), columns = new Float64Array(half * 2 + 2);
  for (const { way, weight, x, y } of points) {
    const now = way + degrees, off = now - Math.round(now / 90) * 90;
    if (Math.abs(off) > ALONG) continue;
    const isUpright = Math.round(now / 90) % 2 === 0, place = (isUpright ? x * cos - y * sin : x * sin + y * cos) + half, cell = Math.floor(place), part = place - cell, into = isUpright ? columns : rows;
    into[cell]! += weight * (1 - part); into[cell + 1]! += weight * part;
  }
  const sum = (list: Float64Array): number => list.reduce((all, one) => all + one * one, 0);
  return [sum(rows), sum(columns)];
}
const together = (points: readonly EdgePoint[], degrees: number): number => { const [level, upright] = linesAt(points, degrees); return level + upright; };

/** In a whole photo: so far from the named angle at most, the more likely the nearer (its spread), with lines up to so far to both sides; and a line that stands upright itself counts so many times as much as a pair that leans. */
const NEAR = 5, SPREAD = 2.5, PAIRED = 10, ITSELF = 4;
/** The sides of a lampshade, of a vase, and the walls of a room lean both ways by the same: upright is the middle between them, not the one that is longest. */
function middleAngle(points: readonly EdgePoint[], degrees: number): number {
  const near = NEAR / STEP, paired = PAIRED / STEP, many = near + paired, lines = Array.from({ length: many * 2 + 1 }, (_, n) => linesAt(points, degrees + (n - many) * STEP));
  const strong = [0, 1].map((k) => { const all = lines.map((one) => Math.sqrt(one[k]!)), usual = [...all].sort((a, b) => a - b)[many]!; return all.map((one) => Math.max(0, one - usual)); });
  let best = { angle: degrees, much: 0 };
  for (let n = -near; n <= near; n += 1) {
    let much = 0;
    for (const list of strong) for (let d = 0; d <= paired; d += 1) much += Math.min(list[many + n + d]!, list[many + n - d]!) ** 2 * (d < 2 ? ITSELF : 1);
    much *= Math.exp(-((n * STEP / SPREAD) ** 2) / 2);
    if (much > best.much) best = { angle: degrees + n * STEP, much };
  }
  return best.angle;
}
/** That pull to the named angle also holds a photo back that leans farther than was said. Looked at again from the angle found, up to REACH from the named one, it comes to rest; and there it stays only if it is found from SIDE degrees to both sides as well, for the edges in a photo without straight lines pull anywhere. */
const TURNS = 5, RESTS = 0.3, SIDE = 3, SAME = 0.5;
function settledAngle(points: readonly EdgePoint[], degrees: number): number {
  const look = (from: number): number => finest(points, middleAngle(points, from)), first = look(degrees);
  let now = first;
  for (let turn = 1; turn < TURNS; turn += 1) { const next = look(now); if (Math.abs(next - degrees) > REACH || Math.abs(next - now) < RESTS) break; now = next; }
  return Math.abs(now - first) < RESTS || [-SIDE, SIDE].every((by) => Math.abs(look(now + by) - now) < SAME) ? now : first;
}

function finest(points: readonly EdgePoint[], near: number): number {
  const finer = Array.from({ length: Math.round(STEP * 2 / FINE) + 1 }, (_, n) => { const angle = near - STEP + n * FINE; return { angle, much: together(points, angle) }; }).reduce((most, one) => (one.much > most.much ? one : most));
  return Math.round(finer.angle * 100) / 100;
}

/** The angle near `degrees` at which its straight lines stand upright and level; `degrees` itself where it has none. */
export function levelAngle(picture: Picture, degrees: number): number {
  const own = isWhole(picture) ? null : outlineAngle(picture), byLines = lineAngle(picture, degrees, degrees === 0 && own !== null);
  // The lines of a pattern may come together at an angle that is not the one of the thing.
  if (own === null || Math.abs(own - byLines) <= REACH || Math.abs(own - byLines) >= 90 - REACH || (degrees !== 0 && Math.abs(own - degrees) > FARTHEST)) return byLines;
  const points = edgePoints(picture), near = Array.from({ length: ALONG * 2 / STEP + 1 }, (_, n) => own - ALONG + n * STEP).map((angle) => ({ angle, much: together(points, angle) })).reduce((most, one) => (one.much > most.much ? one : most));
  return finest(points, near.angle);
}
function lineAngle(picture: Picture, degrees: number, isAllRound: boolean): number {
  const points = edgePoints(checkedPicture(picture));
  if (isWhole(picture)) return points.length ? settledAngle(points, degrees) : degrees;
  let best = { angle: degrees, much: 0 };
  if (isAllRound && points.length) {
    const round = Array.from({ length: Math.round(HALFWAY * 2 / STEP) + 1 }, (_, n) => { const angle = n * STEP - HALFWAY; return { angle, much: together(points, angle) }; }), most = (some: typeof round): (typeof round)[number] => some.reduce((one, other) => (other.much > one.much ? other : one)), usual = round.map(({ much }) => much).sort((a, b) => a - b)[round.length >> 1]!, all = most(round);
    if (Math.abs(all.angle) > REACH && all.much > usual * PLAIN && all.much > FAR_BETTER * most(round.filter(({ angle }) => Math.abs(angle) <= REACH)).much) return finest(points, all.angle);
  }
  for (let middle = degrees; ; middle = best.angle) {
    const tried = Array.from({ length: Math.round(REACH * 2 / STEP) + 1 }, (_, n) => { const angle = middle - REACH + n * STEP; return { angle, much: together(points, angle) }; }).filter(({ angle }) => Math.abs(angle - degrees) <= FARTHEST);
    const usual = tried.map(({ much }) => much).sort((a, b) => a - b)[tried.length >> 1]!, now = tried.reduce((most, one) => (one.much > most.much ? one : most));
    if (!points.length || now.much <= usual * PLAIN) return degrees;
    const isEnd = now.angle !== best.angle && Math.abs(now.angle - middle) > REACH - ALONG && Math.abs(now.angle - degrees) < FARTHEST;
    best = now;
    if (!isEnd) break;
  }
  return finest(points, best.angle);
}

/** `turn` as a program has it. */
export function turnTo(picture: Picture, degrees: number, { level = false }: { readonly level?: boolean } = {}): Picture {
  return turn(picture, level && Number.isFinite(degrees) ? levelAngle(picture, degrees) : degrees);
}
