import type { StraightenSample } from './autoStraighten';

/**
 * Crop's Auto: the turn that levels a photo, or null when its lines do not settle it. A wrong turn costs more than
 * none, so one long line is not enough: the sides of a vase, a pen lying askew and the slopes of a box seen from a
 * corner are all long and straight. `proposeStraighten` (autoStraighten.ts) takes
 * the strongest line whatever it is, and still serves the engine.
 */

/** The longer side of the sample Crop's Auto and Ask both read, so that both find one angle. */
export const SURE_STRAIGHTEN_SAMPLE_EDGE = 512;

/** Radians as whole tenths of a degree, so that the figure shown is the angle kept. */
export const straightenTenths = (angle: number): number => Math.round(angle * 1800 / Math.PI) || 0;

/** A straight line in the photo. Lengths and places are shares of the photo's shorter side. */
export interface PhotoLine {
  /** Radians away from level (or from upright), positive clockwise on screen. */
  readonly lean: number;
  /** How much of the line is seen; gaps behind a product are not counted. */
  readonly seen: number;
  /** Its place across its own direction. */
  readonly place: number;
  /** It runs from one side of the photo to the other, as a table edge or a horizon does and a thing on the table does not. */
  readonly crosses: boolean;
  /** How strongly the photo changes across it, in levels a pixel. */
  readonly contrast: number;
  /** Radians its end leans away from its beginning: a horizon that runs on into a dune is no level. */
  readonly kink?: number;
  /** Width from first seen column to last, in shorter sides (gaps behind a person included). */
  readonly span?: number;
  /** Whether collinear same-side pieces across a gap were joined onto this line. */
  readonly joined?: boolean;
}
interface Piece { from: number; to: number; at: number; slope: number; sign: number; points: number[] }

const DEGREE = Math.PI / 180;
/** Lines this close in angle say the same thing. */
const SAME = 0.5 * DEGREE;
/** A line leaning further than this is a slope, not a photo held crooked. */
const STEEPEST = 14 * DEGREE, MAX_SLOPE = Math.tan(STEEPEST);
/** The most a fan of uprights may be off at the middle of the photo. */
const FAN = 0.3 * DEGREE;
/** The most the level and the upright lines of one square thing may differ. */
const SQUARE = 0.3 * DEGREE;
/** Fainter than this share of the strongest line right across, a line is texture. */
const TEXTURE = 0.5;
/** A lone edge that is half hidden and slopes more than this is as likely a wall seen from the side. */
const HALF_HIDDEN = 4 * DEGREE;
/** The two ends of one line further apart than this are two edges that happen to meet. */
const KINK = 0.4 * DEGREE;
const MIN_PIECE = 0.05, MIN_LINE = 0.1;

function luminance({ width, height, data }: StraightenSample): Float32Array {
  const grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i++) grey[i] = (data[i * 4]! * 0.2126 + data[i * 4 + 1]! * 0.7152 + data[i * 4 + 2]! * 0.0722) * data[i * 4 + 3]! / 255;
  return grey;
}

function transpose(source: Float32Array, width: number, height: number): Float32Array {
  const turned = new Float32Array(source.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) turned[x * height + y] = source[y * width + x]!;
  return turned;
}

/** Each row blurred by 1 4 6 4 1; the photo's own edge pixel stands in beyond it. */
function blurRows(source: Float32Array, width: number, height: number): Float32Array {
  const soft = new Float32Array(source.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const row = y * width, at = (dx: number) => source[row + Math.max(0, Math.min(width - 1, x + dx))]!;
    soft[row + x] = (at(-2) + at(2) + 4 * (at(-1) + at(1)) + 6 * at(0)) / 16;
  }
  return soft;
}

/** Least squares through points held as x, y, x, y… */
function fit(points: readonly number[]): { at: number; slope: number } {
  const n = points.length / 2;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < points.length; i += 2) { sx += points[i]!; sy += points[i + 1]!; }
  const mx = sx / n, my = sy / n;
  for (let i = 0; i < points.length; i += 2) { const dx = points[i]! - mx; sxx += dx * dx; sxy += dx * (points[i + 1]! - my); }
  const slope = sxx > 0 ? sxy / sxx : 0;
  return { at: my - slope * mx, slope };
}

/** The nearly level lines of a picture given as rows. For the upright ones the caller hands in the picture transposed. */
function levelLines(soft: Float32Array, width: number, height: number, shorter: number, maxSlope = MAX_SLOPE, withJoined = false): { readonly lines: PhotoLine[]; readonly joined: PhotoLine[] } {
  // The change down each column, averaged over three columns; and how strong a change must be to stand out from grain.
  const change = new Float32Array(width * height);
  const counts = new Uint32Array(512);
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    const down = (soft[i + width - 1]! - soft[i - width - 1]! + 2 * (soft[i + width]! - soft[i - width]!) + soft[i + width + 1]! - soft[i - width + 1]!) / 8;
    change[i] = down;
    counts[Math.min(511, Math.floor(Math.abs(down) * 16))]!++;
  }
  let median = 0;
  for (let seen = 0; median < 511 && seen + counts[median]! < (width - 2) * (height - 2) / 2; median++) seen += counts[median]!;
  const least = Math.max(1.2, Math.min(6, median / 16 * 3));

  // Follow each edge from column to column: a chain is one height per column.
  const chains: { sign: number; points: number[] }[] = [];
  let open: { sign: number; points: number[] }[] = [];
  for (let x = 1; x < width - 1; x++) {
    const next: typeof open = [];
    const taken = new Set<(typeof open)[number]>();
    for (let y = 2; y < height - 2; y++) {
      const i = y * width + x, here = Math.abs(change[i]!), above = Math.abs(change[i - width]!), below = Math.abs(change[i + width]!);
      if (here < least || here < above || here <= below) continue;
      const bend = above + below - 2 * here;
      const place = y + (bend < 0 ? (above - below) / (2 * bend) : 0);
      const sign = Math.sign(change[i]!);
      let nearest: (typeof open)[number] | undefined, gap = 0.9;
      for (const chain of open) {
        const away = Math.abs(chain.points[chain.points.length - 1]! - place);
        if (chain.sign === sign && away < gap && !taken.has(chain)) { nearest = chain; gap = away; }
      }
      if (nearest) { nearest.points.push(x, place); taken.add(nearest); next.push(nearest); }
      else next.push({ sign, points: [x, place] });
    }
    for (const chain of open) if (!taken.has(chain)) chains.push(chain);
    open = next;
  }
  chains.push(...open);

  // Cut each chain where it stops being straight.
  const pieces: Piece[] = [];
  const cut = (points: number[], sign: number) => {
    if (points.length / 2 < MIN_PIECE * shorter) return;
    const line = fit(points);
    let worst = 0, where = 0;
    for (let i = 0; i < points.length; i += 2) {
      const off = Math.abs(points[i + 1]! - line.at - line.slope * points[i]!);
      if (off > worst) { worst = off; where = i; }
    }
    if (worst > 0.8) {
      const middle = Math.max(2, Math.min(points.length - 2, where));
      cut(points.slice(0, middle), sign);
      cut(points.slice(middle), sign);
    } else if (Math.abs(line.slope) <= maxSlope) {
      pieces.push({ ...line, sign, points, from: points[0]!, to: points[points.length - 2]! });
    }
  };
  for (const { sign, points } of chains) cut(points, sign);

  // Join pieces lying on one line: `lines` keeps the baseline join for scenes and tables; `joined` bridges wider
  // gaps across a person with strict collinearity so a stray tilted fragment or rising dune cannot pollute a horizon.
  pieces.sort((a, b) => b.points.length - a.points.length);
  const kinkOf = (group: readonly Piece[], lo: number, hi: number): number => {
    const first: number[] = [], last: number[] = [];
    for (const piece of group) for (let i = 0; i < piece.points.length; i += 2) {
      const along = (piece.points[i]! - lo) / (hi - lo);
      if (along < 0.4) first.push(piece.points[i]!, piece.points[i + 1]!); else if (along > 0.6) last.push(piece.points[i]!, piece.points[i + 1]!);
    }
    return first.length > 8 && last.length > 8 ? Math.atan(fit(last).slope) - Math.atan(fit(first).slope) : 0;
  };
  const toLine = (members: readonly Piece[], line: { at: number; slope: number }): PhotoLine | null => {
    const columns = new Set(members.flatMap(piece => piece.points.filter((_, i) => i % 2 === 0)));
    if (columns.size < MIN_LINE * shorter) return null;
    const from = Math.min(...columns), to = Math.max(...columns);
    let contrast = 0, points = 0;
    for (const piece of members) for (let i = 0; i < piece.points.length; i += 2, points++) contrast += Math.abs(change[Math.round(piece.points[i + 1]!) * width + piece.points[i]!]!);
    return {
      kink: kinkOf(members, from, to),
      lean: Math.atan(line.slope),
      seen: columns.size / shorter,
      span: (to - from) / shorter,
      joined: members.length > 1 && (to - from + 1) - columns.size >= 0.08 * shorter,
      contrast: contrast / points,
      place: (line.at + line.slope * width / 2) / shorter,
      crosses: columns.size > width * 0.4 && [from, to].every((x, end) => {
        const y = line.at + line.slope * x;
        return (end === 0 ? x < width * 0.06 : x > width * 0.94) || y < height * 0.04 || y > height * 0.96;
      }),
    };
  };
  const baseUsed = new Set<Piece>(), lines: PhotoLine[] = [];
  for (const seed of pieces) {
    if (baseUsed.has(seed)) continue;
    let line = { at: seed.at, slope: seed.slope }, members = [seed];
    for (let round = 0; round < 3; round++) {
      const from = Math.min(...members.map(piece => piece.from)), to = Math.max(...members.map(piece => piece.to));
      const slack = (x: number) => 1.2 + 0.006 * Math.max(0, from - x, x - to);
      const next = pieces.filter(piece => members.includes(piece) || (!baseUsed.has(piece) && piece.sign === seed.sign
        && [piece.from, piece.to].every(x => Math.abs(piece.at + piece.slope * x - line.at - line.slope * x) < slack(x))));
      if (next.length === members.length) break;
      members = next;
      line = fit(members.flatMap(piece => piece.points));
    }
    for (const piece of members) baseUsed.add(piece);
    const built = toLine(members, line);
    if (built) lines.push(built);
  }
  if (!withJoined) return { lines, joined: [] };
  const slopeTol = (piece: Piece): number => Math.min(1.5 * DEGREE, 0.2 * DEGREE + 0.65 / Math.max(16, piece.to - piece.from));
  const fitsJoint = (group: readonly Piece[], piece: Piece, candidate: { at: number; slope: number }, lo: number, hi: number): boolean => {
    if (Math.abs(candidate.slope) > maxSlope) return false;
    const lean = Math.atan(candidate.slope), pieceLean = Math.atan(piece.slope), pieceTol = slopeTol(piece);
    if (!group.every(member => {
      const memberLean = Math.atan(member.slope);
      return Math.abs(memberLean - lean) <= slopeTol(member)
        && (member === piece || Math.abs(memberLean - pieceLean) <= pieceTol + slopeTol(member))
        && [member.from, member.to].every(x => Math.abs(member.at + member.slope * x - candidate.at - candidate.slope * x) <= 0.85);
    })) return false;
    return Math.abs(kinkOf(group, lo, hi)) < KINK;
  };
  const overlaps = (members: readonly Piece[], piece: Piece): boolean =>
    members.some(member => Math.min(member.to, piece.to) - Math.max(member.from, piece.from) > 6);
  const gapUsed = new Set<Piece>(), joined: PhotoLine[] = [];
  for (const seed of pieces) {
    if (gapUsed.has(seed)) continue;
    let line = { at: seed.at, slope: seed.slope }, members = [seed], from = seed.from, to = seed.to;
    for (let round = 0; round < 3; round++) {
      let grew = false;
      for (const piece of pieces) {
        if (gapUsed.has(piece) || members.includes(piece) || piece.sign !== seed.sign || overlaps(members, piece)) continue;
        const reach = Math.min(0.018, 0.006 + 0.8 / Math.max(20, to - from));
        const slack = (x: number) => 1.2 + reach * Math.max(0, from - x, x - to);
        if (![piece.from, piece.to].every(x => Math.abs(piece.at + piece.slope * x - line.at - line.slope * x) < slack(x))) continue;
        const next = [...members, piece], nextFrom = Math.min(from, piece.from), nextTo = Math.max(to, piece.to);
        const candidate = fit(next.flatMap(member => member.points));
        if (!fitsJoint(next, piece, candidate, nextFrom, nextTo)) continue;
        members = next; line = candidate; from = nextFrom; to = nextTo; grew = true;
      }
      if (!grew) break;
    }
    for (const piece of members) gapUsed.add(piece);
    const built = toLine(members, line);
    if (built) joined.push(built);
  }
  return { lines, joined };
}

export const total = (lines: readonly PhotoLine[]) => lines.reduce((sum, line) => sum + line.seen, 0);
export const mean = (lines: readonly PhotoLine[]) => lines.reduce((sum, line) => sum + line.seen * line.lean, 0) / total(lines);
const near = (lines: readonly PhotoLine[], lean: number) => lines.filter(line => Math.abs(line.lean - lean) <= SAME);

/** The largest group of lines that lean alike. */
export function agreeing(lines: readonly PhotoLine[]): PhotoLine[] {
  let best: PhotoLine[] = [];
  for (const line of lines) {
    const group = near(lines, line.lean);
    if (total(group) > total(best)) best = group;
  }
  return best.length ? near(lines, mean(best)) : best;
}

/** Lines at places of their own: the two edges of one pen are one witness. */
export function witnesses(lines: readonly PhotoLine[], gap = 0.05): number[] {
  const kept: number[] = [];
  // Each against the last one counted: against its neighbour, the close ribs of a vase would all be one.
  for (const place of lines.map(line => line.place).sort((a, b) => a - b)) if (!kept.length || place - kept[kept.length - 1]! > gap) kept.push(place);
  return kept;
}

/** Three or more lines side by side across the photo, and nearly all of its lines that way: shelves, boards, door frames. */
function isRow(group: readonly PhotoLine[], all: readonly PhotoLine[]): boolean {
  // Short ones are texture: the laces of a shoe run side by side too.
  const places = witnesses(group.filter(line => line.seen > 0.25));
  const apart = (places[places.length - 1] ?? 0) - (places[0] ?? 0);
  // The frame of one window or the ribs of one vase stand closer together, and make up for it in length.
  return places.length >= 3 && (apart > 0.25 || (apart > 0.12 && total(group) > 2.5)) && total(group) > 0.8 && total(group) > 0.65 * total(all);
}

/**
 * Long level lines that agree: a table's far and near edge, the lid of a box seen from the front. Seen from the side they
 * would run together, so lines apart that lean alike are level in the room too.
 */
function longLevels(level: readonly PhotoLine[], upright: readonly PhotoLine[]): PhotoLine[] | null {
  const far = level.filter(line => line.seen > 0.7), strongest = Math.max(0, ...far.map(line => line.contrast)) * TEXTURE;
  const long = far.filter(line => line.contrast >= strongest), lean = long.length ? mean(long) : 0;
  const places = witnesses(long);
  if (total(long) < 2 || places.length < 2 || places[places.length - 1]! - places[0]! < 0.12) return null;
  if (long.some(line => Math.abs(line.lean - lean) > SQUARE)) return null;
  const sides = upright.filter(line => line.contrast >= strongest && line.seen > 0.3 && Math.abs(line.lean - lean) < 5 * DEGREE);
  return total(sides) > 0.6 && Math.abs(mean(sides) - lean) > DEGREE ? null : long;
}

/**
 * How far upright lines miss plumb because the camera looked up or down: they fan out, and only one through the middle
 * of the photo is plumb. The fan of the lines in hand is carried on to the middle.
 */
function fanAtMiddle(lines: readonly PhotoLine[], middle: number): number {
  const all = total(lines), lean = mean(lines), place = lines.reduce((sum, line) => sum + line.seen * line.place, 0) / all;
  let spread = 0, together = 0;
  for (const line of lines) { spread += line.seen * (line.place - place) ** 2; together += line.seen * (line.place - place) * (line.lean - lean); }
  return spread / all > 0.0004 ? Math.abs(together / spread * (middle - place)) : 0;
}

export function photoLines(
  sample: StraightenSample,
  options?: { readonly maxUprightSlope?: number },
): { readonly level: PhotoLine[]; readonly upright: PhotoLine[]; readonly joinedLevel: PhotoLine[] } {
  const { width, height } = sample, shorter = Math.min(width, height);
  const turned = transpose(luminance(sample), width, height);
  const soft = blurRows(transpose(blurRows(turned, height, width), height, width), width, height);
  const level = levelLines(soft, width, height, shorter, MAX_SLOPE, true);
  return {
    level: level.lines,
    joinedLevel: level.joined,
    upright: levelLines(transpose(soft, width, height), height, width, shorter, options?.maxUprightSlope).lines.map(line => ({ ...line, lean: -line.lean })),
  };
}

export function proposeSureStraightenFromLines(
  { level, upright }: { readonly level: readonly PhotoLine[]; readonly upright: readonly PhotoLine[] },
  size: { readonly width: number; readonly height: number },
): { readonly angle: number } | null {
  const levelGroup = agreeing(level), uprightGroup = agreeing(upright);
  const turn = (lines: readonly PhotoLine[]) => ({ angle: -mean(lines) || 0 });
  // The grain of a table top runs across the photo too, much fainter than the table's edge.
  const edge = Math.max(0, ...level.filter(line => line.crosses).map(line => line.contrast)) * TEXTURE;
  const crossing = level.filter(line => line.crosses && line.contrast >= edge && Math.abs(line.kink ?? 0) < KINK);

  const middle = size.width / 2 / Math.min(size.width, size.height);
  const longest = Math.max(0, ...upright.map(line => line.seen));
  const solid = upright.filter(line => line.seen > longest / 2 && Math.abs(line.lean - mean(uprightGroup)) < 5 * DEGREE);
  const fans = solid.length > 1 && fanAtMiddle(solid, middle) > FAN;

  // Uprights stay plumb when the camera looks at a wall from the side; its level lines all slope. Level lines square with
  // the uprights and at odds with a line right across are a picture hung crooked above a skirting board.
  if (isRow(uprightGroup, upright) && fanAtMiddle(uprightGroup, middle) <= FAN) {
    const lean = mean(uprightGroup), square = near(level, lean);
    if (total(square) > 0.25 && crossing.some(line => !square.includes(line))) return null;
    return turn([...uprightGroup, ...square]);
  }
  // Level and upright lines that agree: a door, a sign, a cupboard.
  const both = agreeing([...level, ...upright]);
  const bothLevel = both.filter(line => level.includes(line)), bothUpright = both.filter(line => upright.includes(line));
  // A box seen from a corner has one pair of level lines that agrees with its uprights by chance, and another that does not.
  const squareLongest = Math.max(0, ...bothLevel.map(line => line.seen));
  const skewed = level.some(line => !both.includes(line) && line.seen > 0.65 * squareLongest && Math.abs(line.lean - mean(both)) < 5 * DEGREE);
  if (!fans && !skewed && total(bothLevel) > 0.25 && total(bothUpright) > 0.25 && Math.abs(mean(bothLevel) - mean(bothUpright)) < SQUARE
    && total(both) > 0.55 * total([...level, ...upright]) && crossing.every(line => both.includes(line))) return turn(both);
  const long = longLevels(level, upright);
  if (long) return turn(long);
  if (crossing.length > 0) {
    const lean = mean(crossing), same = near(level, lean), strongest = Math.max(...crossing.map(line => line.seen));
    if (crossing.some(line => Math.abs(line.lean - lean) > SQUARE)) return null;
    if (Math.abs(lean) > HALF_HIDDEN && total(same) < 0.6 * size.width / Math.min(size.width, size.height)) return null;
    if (level.some(line => !same.includes(line) && line.contrast >= edge && (line.crosses || line.seen > 0.65 * strongest))) return null;
    // Uprights that lean another way: a table edge or a floor running away from the camera, not a crooked photo. The two
    // sides of a vase lean apart, and even out; a side whose twin would lean too far to be seen here proves nothing.
    const sides = upright.filter(line => line.contrast >= edge && Math.abs(2 * lean - line.lean) < STEEPEST);
    if (total(sides) > 0.35 && Math.abs(mean(sides) - lean) > DEGREE) return null;
    if (total(uprightGroup) > 1 && Math.abs(mean(uprightGroup) - lean) > FAN) return null;
    return turn(same);
  }
  if (isRow(levelGroup, level) && total(uprightGroup) < 0.3) return turn(levelGroup);
  return null;
}

export function proposeSureStraighten(sample: StraightenSample): { readonly angle: number } | null {
  if (Math.min(sample.width, sample.height) < 32) return null;
  return proposeSureStraightenFromLines(photoLines(sample), sample);
}
