/**
 * A flat frame that a model drew around its picture by itself. Nobody asked for it, and a white strip along the photo's
 * border would be laid in as a change like any other.
 */
import type { LaidInRect } from './laidInReply';
import { asksForNewSurroundings } from './newPictureRequest';

const FRAME = Object.freeze({
  /** A side of a frame takes at most this share of the picture. */
  most: 0.12,
  /** The levels by which a frame's own pixels are apart after JPEG, and those past which a pixel is something else. */
  flat: 8,
  other: 14,
  /** This share of a line lies in the frame, and this share of the first line past it is something else: a plain backdrop ends first at the thing before it. */
  within: 0.98,
  past: 0.8,
  /** Where the frame meets the picture a few lines are both, on a photo whose long side is 800 px. */
  mixed: 1,
  /** A rim stays when the photo already has an edge on that line: this share jumps past `other`, and `edgePeak` times the lines beside it. */
  edgeShare: 0.5,
  edgePeak: 2,
});

interface Side { readonly depth: number; readonly ends: boolean; readonly stays: boolean; readonly tone: readonly number[] }

/** Whether `photo` already has a straight edge along `depth`, where `reply` leaves `tone`. */
function photoHasEdge(
  photo: Uint8Array,
  reply: Uint8Array,
  depth: number,
  tone: readonly number[],
  lines: number,
  length: number,
  mixed: number,
  at: (line: number, along: number) => number,
): boolean {
  const stride = Math.max(1, Math.floor(length / 600)), span = mixed + 1;
  const step = (first: number, second: number) => {
    let sum = 0, sharp = 0, looked = 0;
    for (let along = 0; along < length; along += stride) {
      const rep = at(depth + mixed, along);
      if (!tone.some((level, channel) => Math.abs(reply[rep + channel]! - level) > FRAME.other)) continue;
      const a = at(first, along), b = at(second, along);
      const gap = Math.max(Math.abs(photo[a]! - photo[b]!), Math.abs(photo[a + 1]! - photo[b + 1]!), Math.abs(photo[a + 2]! - photo[b + 2]!));
      sum += gap;
      if (gap > FRAME.other) sharp += 1;
      looked += 1;
    }
    return { mean: looked > 0 ? sum / looked : 0, sharp: looked > 0 ? sharp / looked : 0 };
  };
  let best = { mean: 0, sharp: 0 };
  for (let shift = -mixed; shift <= mixed; shift += 1) {
    const out = Math.max(0, depth - 1 + shift), inn = Math.min(lines - 1, depth + mixed + shift);
    if (inn <= out) continue;
    const here = step(out, inn);
    if (here.sharp > best.sharp || here.sharp === best.sharp && here.mean > best.mean) best = here;
  }
  if (best.sharp < FRAME.edgeShare || best.mean < FRAME.other) return false;
  const inStart = Math.min(lines - 1, depth + mixed + 1), inside = step(inStart, Math.min(lines - 1, inStart + span)).mean;
  const outEnd = depth - 2, outside = outEnd >= span ? step(outEnd - span, outEnd).mean : inside;
  return best.mean >= (inside + outside) / 2 * FRAME.edgePeak;
}

/** How many lines from one side of a picture are of one tone all along, and whether the picture begins right after them. */
function sideOf(rgba: Uint8Array, photo: Uint8Array | null, lines: number, length: number, mixed: number, at: (line: number, along: number) => number): Side {
  const stride = Math.max(1, Math.floor(length / 600));
  const tone = [0, 1, 2].map(channel => {
    const levels: number[] = [];
    for (let along = 0; along < length; along += stride) levels.push(rgba[at(0, along) + channel]!);
    return levels.sort((a, b) => a - b)[levels.length >> 1]!;
  });
  const shareApart = (line: number, by: number) => {
    let apart = 0, looked = 0;
    for (let along = 0; along < length; along += stride, looked += 1) {
      const from = at(line, along);
      if (tone.some((level, channel) => Math.abs(rgba[from + channel]! - level) > by)) apart += 1;
    }
    return apart / looked;
  };
  const most = Math.floor(lines * FRAME.most);
  let depth = 0;
  while (depth <= most && shareApart(depth, FRAME.flat) <= 1 - FRAME.within) depth += 1;
  const ends = depth > 0 && depth <= most && shareApart(depth + mixed, FRAME.other) >= FRAME.past;
  const stays = ends && photo !== null && photoHasEdge(photo, rgba, depth, tone, lines, length, mixed, at);
  return { depth, tone, ends: ends && !stays, stays };
}

/** What a frame leaves of the picture; null without one. It has at least two sides, or it is a stripe of the picture itself. */
function insideFrame(rgba: Uint8Array, photo: Uint8Array | null, width: number, height: number): LaidInRect | null {
  const mixed = Math.max(1, Math.round(FRAME.mixed * Math.max(width, height) / 800));
  const top = sideOf(rgba, photo, height, width, mixed, (line, along) => (line * width + along) * 4), bottom = sideOf(rgba, photo, height, width, mixed, (line, along) => ((height - 1 - line) * width + along) * 4);
  const left = sideOf(rgba, photo, width, height, mixed, (line, along) => (along * width + line) * 4), right = sideOf(rgba, photo, width, height, mixed, (line, along) => (along * width + width - 1 - line) * 4);
  const ending = [top, bottom, left, right].filter(side => side.ends), [first] = ending;
  if (!first || ending.length < 2 || ending.some(({ tone }) => tone.some((level, channel) => Math.abs(level - first.tone[channel]!) > FRAME.other))) return null;
  // Where a part of the picture has the tone of the frame, the frame ends there as far in as on its other sides.
  const deep = Math.max(...ending.map(({ depth }) => depth)), reach = ({ depth, ends, stays }: Side) => (stays ? 0 : ends ? depth : depth >= deep ? deep : 0);
  const past = (side: Side) => (reach(side) > 0 ? reach(side) + mixed : 0);
  return { left: past(left), top: past(top), right: width - past(right), bottom: height - past(bottom) };
}

/** Words that may want one: "make it look like a polaroid", "a wooden frame around it", "a white line on all sides". */
const NAMES_A_FRAME = /\b(?:fram(?:e[sd]?|ing)|border(?:s|ed)?|margins?|polaroids?|instax|postcards?|cards?|posters?|prints?|stamps?|covers?|passe-?partouts?|matt?e[ds]?|letterbox(?:ed)?|bars?)\b|\b(?:outlines?|edges?|strips?|lines?)\b.* (?:around|round (?:it|this|the|my)|all round|on all sides)\b/iu;
/** Words that want another wall around the thing: "paint the wall navy", "the clutter behind it". A clock on the wall does not. */
const NAMES_THE_WALL = /(?<!\b(?:on|off|from|to|at|against|by|near|over|above|in) (?:\S+ ){0,2})\bwalls?\b|\bstudio\b|\bbehind (?:it|them|him|her)\b/iu;

/**
 * The reply with its picture run on, mirrored, over a frame nobody asked for, and the rectangle that is the picture itself.
 * Null when it has no frame, when the `words` name one or want a backdrop as plain as one, or when the photo has one too. Both are RGBA of the same size.
 */
export function withoutFrame(reply: Uint8Array, photo: Uint8Array, width: number, height: number, words: string): Readonly<{ reply: Uint8Array; inside: LaidInRect }> | null {
  const inside = NAMES_A_FRAME.test(words) || NAMES_THE_WALL.test(words) || asksForNewSurroundings(words, false) ? null : insideFrame(reply, photo, width, height);
  if (!inside || insideFrame(photo, null, width, height)) return null;
  const { left, top, right, bottom } = inside, picture = new Uint8Array(reply);
  const mirrored = (at: number, first: number, end: number) => (at < first ? Math.min(end - 1, 2 * first - 1 - at) : at >= end ? Math.max(first, 2 * end - 1 - at) : at);
  for (let y = 0, to = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, to += 4) {
    const from = (mirrored(y, top, bottom) * width + mirrored(x, left, right)) * 4;
    if (from !== to) for (let channel = 0; channel < 3; channel += 1) picture[to + channel] = reply[from + channel]!;
  }
  return { reply: picture, inside };
}
