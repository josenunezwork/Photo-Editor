import type { StraightenSample } from './autoStraighten';
import { CROP_TIP_FOCAL } from './cropOutput';
import { agreeing, mean, photoLines, proposeSureStraightenFromLines, total, type PhotoLine } from './sureStraighten';

/**
 * What many lines say together about how the camera was held. A room, a street or a door frame has few long lines and
 * many short ones: each upright of the scene, wherever it stands, leans by the turn of the camera and by its place times
 * the tip. So all of them vote for one turn and one tip at once, and the plainest answer that explains them wins: only
 * turned, only tipped, then both. A thing standing alone is asked for its own axis instead.
 */
interface LevelVote {
  /** Radians the photo leans, clockwise on screen, at its middle. */
  readonly turn: number;
  /** Radians the camera looked up or down. 0 where the uprights stand side by side. */
  readonly tip: number;
}

const DEGREE = Math.PI / 180;
/** How far a line may be off and still count, fading to nothing. */
const REACH = 0.8 * DEGREE;
/** Lines this close stand for one edge: the slats of a blind do not outvote a wall. */
const CROWD = 0.04, CROWD_MOST = 0.7;
const MAX_TURN = 14 * DEGREE, MAX_TIP = 24 * DEGREE;
/** Steeper than a turn may be: the outer walls of a tipped street lean the most. */
const MAX_UPRIGHT_SLOPE = Math.tan(22 * DEGREE);
/** Less tip than this is how people hold a camera, and stays. */
const MIN_TIP = 4.5 * DEGREE;
/** A photo this close to level is level: nobody sees it, and turning it would cost sharpness and an edge. */
const LEVEL = 0.3 * DEGREE;

interface Hypothesis { readonly turn: number; readonly k: number }
const leanAt = ({ turn, k }: Hypothesis, away: number): number => turn + Math.atan(k * away);

/** The length that agrees, each place counted once. */
function support(uprights: readonly PhotoLine[], middle: number, said: Hypothesis): number {
  let sum = 0, here = 0, start = -Infinity;
  for (const line of uprights) {
    const off = (line.lean - leanAt(said, line.place - middle)) / REACH;
    if (Math.abs(off) >= 1) continue;
    if (line.place - start > CROWD) { sum += Math.min(here, CROWD_MOST); here = 0; start = line.place; }
    here += line.seen * (1 - off * off);
  }
  return sum + Math.min(here, CROWD_MOST);
}

/** Moves a hypothesis onto the lines that agree with it. `free`: what may move. */
function settle(uprights: readonly PhotoLine[], middle: number, start: Hypothesis, free: 'turn' | 'tip' | 'both'): Hypothesis {
  let said = start;
  for (let round = 0; round < 6; round += 1) {
    let a = 0, b = 0, c = 0, p = 0, q = 0;
    for (const line of uprights) {
      const away = line.place - middle, off = line.lean - leanAt(said, away), share = off / REACH;
      if (Math.abs(share) >= 1) continue;
      const weight = line.seen * line.seen * (1 - share * share), g = away / (1 + (said.k * away) ** 2);
      a += weight; b += weight * g; c += weight * g * g; p += weight * off; q += weight * g * off;
    }
    if (!a) break;
    if (free === 'turn') said = { ...said, turn: said.turn + p / a };
    else if (free === 'tip') { if (c > 1e-9) said = { ...said, k: said.k + q / c }; } else {
      const det = a * c - b * b;
      if (det < 1e-9) break;
      said = { turn: said.turn + (p * c - q * b) / det, k: said.k + (a * q - b * p) / det };
    }
  }
  return said;
}

const agreeWith = (uprights: readonly PhotoLine[], middle: number, said: Hypothesis) => uprights.filter(line => Math.abs(line.lean - leanAt(said, line.place - middle)) < REACH);

/** The lines worth starting from: a busy photo has hundreds, and each pair is tried on all of them. */
const longest = (lines: readonly PhotoLine[]) => [...lines].sort((a, b) => b.seen - a.seen).slice(0, 40);

/** The uprights of a whole scene. Null where they are few, stand close together, or half of them say something else. */
export function voteOfScene(upright: readonly PhotoLine[], level: readonly PhotoLine[], size: { readonly width: number; readonly height: number }): LevelVote | null {
  const shorter = Math.min(size.width, size.height), middle = size.width / 2 / shorter, focal = CROP_TIP_FOCAL * Math.max(size.width, size.height) / shorter;
  const lines = upright.filter(line => line.seen >= 0.12).sort((a, b) => a.place - b.place);
  if (lines.length < 3) return null;
  const mostK = Math.tan(MAX_TIP) / focal;
  const seeds = longest(lines);
  const best = (free: 'turn' | 'tip' | 'both', starts: readonly Hypothesis[]) => {
    let top: Hypothesis = { turn: 0, k: 0 }, most = 0;
    for (const start of starts) {
      if (Math.abs(start.turn) > MAX_TURN || Math.abs(start.k) > mostK) continue;
      const found = support(lines, middle, start);
      if (found > most) { most = found; top = start; }
    }
    const said = settle(lines, middle, top, free);
    return { said, most: support(lines, middle, said) };
  };
  const turned = best('turn', seeds.map(line => ({ turn: line.lean, k: 0 })));
  const tipped = best('tip', seeds.filter(line => Math.abs(line.place - middle) > 0.15).map(line => ({ turn: 0, k: Math.tan(line.lean) / (line.place - middle) })));
  const both = best('both', seeds.flatMap((one, i) => seeds.slice(i + 1).filter(other => Math.abs(other.place - one.place) > 0.12).map(other => {
    const k = (Math.tan(other.lean) - Math.tan(one.lean)) / (other.place - one.place);
    return { turn: one.lean - Math.atan(k * (one.place - middle)), k };
  })));
  const most = Math.max(turned.most, tipped.most, both.most);
  const said = turned.most >= 0.88 * most ? turned.said : tipped.most >= 0.9 * most ? tipped.said : both.said;
  const agree = agreeWith(lines, middle, said), all = total(lines);
  const first = agree[0]?.place ?? 0, apart = (agree[agree.length - 1]?.place ?? 0) - first;
  if (support(lines, middle, said) < 1.1 || agree.length < (said.k ? 3 : 4) || total(agree) < 0.55 * all) return null;
  const tip = Math.atan(said.k * focal), small = Math.abs(tip) < MIN_TIP;
  // One thing with ribs or folds is no scene; and a fan is only a fan where it is seen from side to side, with something
  // between: the two sides of a bag lean apart too.
  const span = size.width / shorter;
  if (apart < (said.k ? 0.42 : 0.15) * span) return null;
  if (said.k && !agree.some(({ place }) => place - first >= 0.1 * span && first + apart - place >= 0.1 * span)) return null;
  const levels = total(level.filter(line => line.seen > 0.12 && Math.abs(line.lean - said.turn) < 1.2 * DEGREE));
  const other = Math.max(0, ...level.filter(line => line.seen > 0.7 && Math.abs(line.lean - said.turn) > 1.5 * DEGREE).map(line => line.seen));
  if (said.k ? levels < 0.18 || other > 1.5 * levels : other && levels < 0.6) return null;
  if (Math.abs(said.turn) > MAX_TURN || Math.abs(tip) > MAX_TIP) return null;
  return { turn: said.turn, tip: small ? 0 : tip };
}

/**
 * The axis of one thing that stands alone in the middle: a vase, a mug, a lamp shade. Its ribs or its two sides lean apart
 * and even out. Off the middle the camera's tip leans them too, which nothing in such a photo tells apart from a turn.
 */
export function voteOfThing(upright: readonly PhotoLine[], level: readonly PhotoLine[], size: { readonly width: number; readonly height: number }): LevelVote | null {
  const shorter = Math.min(size.width, size.height), middle = size.width / 2 / shorter;
  const lines = upright.filter(line => line.seen >= 0.12 && Math.abs(line.lean) < MAX_TURN).sort((a, b) => a.place - b.place), all = total(lines);
  const settled = (turn: number): LevelVote | null => (Math.abs(turn) > 10 * DEGREE || level.some(line => line.seen > 0.45 && Math.abs(line.lean - turn) > 1.5 * DEGREE) ? null : { turn, tip: 0 });
  const isInMiddle = (first: number, last: number) => Math.abs((first + last) / 2 - middle) < 0.05;
  // Ribs: many, close together, each leaning a little more than the one before.
  if (lines.length >= 7) {
    let top: Hypothesis | null = null, most = 0;
    const seeds = longest(lines);
    for (const one of seeds) for (const other of seeds) {
      if (other.place - one.place < 0.08) continue;
      const k = (Math.tan(other.lean) - Math.tan(one.lean)) / (other.place - one.place), said = { turn: one.lean - Math.atan(k * (one.place - middle)), k };
      const found = total(agreeWith(lines, middle, said));
      if (found > most) { most = found; top = said; }
    }
    if (top && most > 0.75 * all && most > 2) {
      const said = settle(lines, middle, top, 'both'), ribs = agreeWith(lines, middle, said), first = ribs[0]!.place, last = ribs[ribs.length - 1]!.place;
      const close = ribs.every((rib, i) => !i || rib.place - ribs[i - 1]!.place < 0.06);
      if (close && last - first > 0.12 && last - first < 0.5 && isInMiddle(first, last)) return settled(leanAt(said, (first + last) / 2 - middle));
    }
  }
  const [one, other] = longest(lines);
  if (!one || !other || Math.min(one.seen, other.seen) < 0.15 || other.seen < 0.5 * one.seen || one.seen + other.seen < 0.55 * all) return null;
  const apart = Math.abs(one.place - other.place), turn = (one.lean + other.lean) / 2;
  if (apart < 0.2 || !isInMiddle(one.place, other.place) || Math.abs(one.lean - other.lean) > 16 * DEGREE) return null;
  return settled(turn);
}

/**
 * A horizon with nothing but sky or wall above it: confirmed either by posts and masts standing square on it (so a
 * receding promenade below cannot sway it), or by pieces joined across a gap behind a person when no second long line
 * contradicts it.
 */
export function voteOfHorizon(
  upright: readonly PhotoLine[],
  level: readonly PhotoLine[],
  size: { readonly width: number; readonly height: number },
): LevelVote | null {
  const shorter = Math.min(size.width, size.height), widthSpan = size.width / shorter, heightSpan = size.height / shorter;
  const candidates = level.filter(line => line.seen > 0.35 && line.place > 0.1).sort((a, b) => a.place - b.place);
  const highest = candidates[0];
  if (!highest) return null;
  // Pick the longest straight line in the top band so a short pier or roof just above the sea does not hide it.
  const top = candidates.filter(line => line.place - highest.place < 0.05 && Math.abs(line.kink ?? 0) <= 0.5 * DEGREE)
    .sort((a, b) => b.seen - a.seen)[0];
  if (!top || level.some(line => line.seen > 0.15 && line.place < top.place - 0.05)) return null;
  const same = level.filter(line => Math.abs(line.place - top.place) < 0.05 && Math.abs(line.lean - top.lean) < 0.7 * DEGREE
    && Math.abs(line.kink ?? 0) <= 0.5 * DEGREE);
  const seen = total(same), turn = mean(same);
  if (Math.abs(turn) >= 10 * DEGREE) return null;
  const posts = upright.filter(line => Math.abs(line.lean) < MAX_TURN), square = posts.filter(line => Math.abs(line.lean - turn) < 3 * DEGREE);
  const squareSeen = total(square), squareMean = squareSeen > 0 ? mean(square) : turn;
  const mainPosts = agreeing(posts);
  if (seen >= 0.65 && squareSeen > 0.8 && squareSeen > 0.55 * total(posts)
    && Math.abs(squareMean - turn) < 1.8 * DEGREE) return { turn, tip: 0 };
  // Without confirming posts, a joined horizon must sit in the upper part of the frame, cross edge to edge,
  // stand out against stronger foreground lines, and face no contradicting long line or upright group.
  const others = level.filter(line => !same.includes(line) && Math.abs(line.lean - turn) > 1.2 * DEGREE);
  const contradicts = others.some(line => line.crosses || line.seen > Math.max(0.45, 0.55 * top.seen));
  const strongestOther = Math.max(0, ...others.filter(line => line.seen > 0.3).map(line => line.contrast));
  const faint = top.contrast < 3 || top.contrast < strongestOther * 0.25;
  // A coherent upright group (walls, bottles, frames) leaning another way vetoes a postless horizon;
  // scattered hair and clothing folds in a portrait do not form a coherent disagreeing group.
  const uprightDisagrees = total(mainPosts) >= 0.5 && total(mainPosts) >= 0.3 * total(posts)
    && Math.abs(mean(mainPosts) - turn) >= 1.5 * DEGREE;
  // A lone edge that is half hidden and slopes past 4° is as likely a receding table edge or wall (as in sureStraighten).
  const steepHalfHidden = Math.abs(turn) > 4 * DEGREE && top.seen < 0.6 * widthSpan;
  if (top.joined && top.crosses && top.place <= 0.6 * heightSpan && (top.span ?? top.seen) >= 0.72 * widthSpan
    && seen >= 0.38 * widthSpan && !steepHalfHidden && !faint
    && Math.abs(top.kink ?? 0) <= 0.4 * DEGREE && !contradicts && !uprightDisagrees) return { turn, tip: 0 };
  return null;
}

/** What Crop's Auto and Ask do to a photo: turn it by `angle`, tip it by `tip` (`cropMapPoint`), or null when nothing in it settles how it was held. */
export function proposeSureAutoLevel(sample: StraightenSample): { readonly angle: number; readonly tip: number } | null {
  if (Math.min(sample.width, sample.height) < 32) return null;
  const { level, upright, joinedLevel } = photoLines(sample, { maxUprightSlope: MAX_UPRIGHT_SLOPE });
  const vote = voteOfScene(upright, level, sample) ?? voteOfHorizon(upright, joinedLevel, sample);
  const line = vote ? null : proposeSureStraightenFromLines({ level, upright: upright.filter(({ lean }) => Math.abs(lean) <= MAX_TURN) }, sample);
  const found = vote ?? (line ? { turn: -line.angle, tip: 0 } : voteOfThing(upright, level, sample));
  return found && { angle: !found.tip && Math.abs(found.turn) < LEVEL ? 0 : -found.turn || 0, tip: found.tip };
}
