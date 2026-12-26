import { LEAVES_HIGH, LEAVES_LOW, LETTERS, MARKS, TAKES } from './letters';
import { curveThrough, diceFor, type PressedPoint } from './shape';
import type { HandPoint } from './snapPath';

/**
 * Writing by hand: a line of text becomes the strokes of a pen. No letter comes out twice alike, small ones are joined
 * where a hand joins them, and the same words at the same place are written the same way every time.
 */

/** Lengths are in units of a twelfth of a capital, angles in radians, the rest are shares. */
const HANDS = {
  friendly: { lean: 0.044, gap: 1, wide: 1, joins: 0.58, wave: 0.2, shake: 0.14, turn: 0.03, vary: 0.04, up: 0.84, joined: 0.66, pen: 0.096 },
  quick: { lean: 0.24, gap: 0.9, wide: 1.06, joins: 1, wave: 0.28, shake: 0.19, turn: 0.042, vary: 0.055, up: 0.74, joined: 0.56, pen: 0.088 },
  caps: { lean: 0.017, gap: 1.12, wide: 1.02, joins: 0, wave: 0.13, shake: 0.11, turn: 0.019, vary: 0.032, up: 0.9, joined: 0.8, pen: 0.094 },
} as const;
export type Handwriting = keyof typeof HANDS;
export const HANDWRITINGS = Object.keys(HANDS) as readonly Handwriting[];

/** Pairs that stand closer together. */
const CLOSER: readonly (readonly [pair: RegExp, by: number])[] = [
  [/A[VWYT]|[VWY]A/, 0.95], [/L[TVWY]/, 0.85], [/[TVWYFP][acegm-su-z]/, 0.75], [/T[AO]/, 0.6], [/r[acedgo]/, 0.45], [/f[aeou]/, 0.3], [/[ovw][aceo]/, 0.25],
];

export type Curve = readonly PressedPoint[];
/** The curves of `text`: one list for each stroke, whose curves meet in sharp turns. */
export const strokesOf = (text: string): Curve[][] => text.split('|').map((stroke) => stroke.split(';').map((curve) => curve.split(' ').map((point) => { const [x, y] = point.split(','); return { x: Number(x), y: Number(y) }; })));

/** One stroke of a pen through its curves, `place` putting each point on the photo. It is lighter where the pen comes down and lighter still where it leaves. */
export function inked(curves: readonly Curve[], place: (p: HandPoint) => HandPoint, step: number, up = 1): PressedPoint[] {
  const line: PressedPoint[] = [];
  for (const curve of curves) {
    const points = curve.map((p, i) => {
      const a = curve[Math.max(0, i - 1)]!, b = curve[Math.min(curve.length - 1, i + 1)]!, rise = (b.y - a.y) / (Math.hypot(b.x - a.x, b.y - a.y) || 1);
      return { ...place(p), press: Math.min(1, (p.press ?? 1) * (1 - (1 - up) * Math.max(0, rise))) };
    });
    // A curve that goes on from the last one begins where that ended.
    if (line.length && Math.hypot(points[0]!.x - line.at(-1)!.x, points[0]!.y - line.at(-1)!.y) > step / 4) points.unshift({ ...line.at(-1)!, press: line.at(-1)!.press ?? 1 });
    line.push(...curveThrough(points, false, step));
  }
  const n = line.length, end = Math.min(6, Math.max(2, n * 0.06)), eased = (k: number) => { const t = Math.min(1, k / end); return t * t * (3 - 2 * t); };
  return line.map((p, i) => ({ ...p, press: p.press! * (n < 4 ? 1 : (0.72 + 0.28 * eased(i)) * (0.58 + 0.42 * eased(n - 1 - i))), lifted: i === 0 }));
}

interface Letter { readonly base: string; readonly marks: readonly string[]; readonly small: boolean }

/** The text as letters with their accents; `missing` holds what this hand cannot write. */
function lettersOf(text: string, hand: Handwriting): { readonly letters: readonly Letter[]; readonly missing: readonly string[] } {
  const missing = new Set<string>();
  const letters = Array.from(text.replace(/…/gu, '...').replace(/\s+/gu, ' ').normalize('NFC').match(/.\p{M}*/gu) ?? [], (whole): Letter => {
    const [first, ...rest] = LETTERS[whole] ? [whole] : [...whole.normalize('NFD')], plain = first === 'ı' ? 'i' : first!;
    const small = hand === 'caps' && plain !== plain.toUpperCase() && LETTERS[plain.toUpperCase()] !== undefined, base = small ? plain.toUpperCase() : plain;
    if (!LETTERS[base] || rest.some((mark) => !MARKS[mark])) missing.add(whole);
    return { base, marks: first === 'ı' ? ['', ...rest] : rest, small };
  });
  return { letters, missing: [...missing] };
}

/** The letters of `text` that no hand here can write. */
export const missingLetters = (text: string, hand: Handwriting): readonly string[] => lettersOf(text, hand).missing;

/** All strokes of a line of text in letter units, y upwards, and how long the line got. */
function laidOut(text: string, hand: Handwriting, dice: () => number): { readonly strokes: readonly Curve[][]; readonly long: number } {
  const { gap, wide, joins, wave, shake, turn, vary, joined } = HANDS[hand], bell = () => dice() + dice() - 1, phase = dice() * 6.3, strokes: Curve[][] = [];
  let x = 0, last = '', open: Curve[] | null = null, leaves = 0;
  for (const [n, { base, marks, small }] of lettersOf(text, hand).letters.entries()) {
    const [width, drawn, flags = 0] = LETTERS[base]!;
    if (base === ' ') { x += width * gap * (0.94 + 0.12 * dice()); last = ''; open = null; continue; }
    x -= CLOSER.find(([pair]) => pair.test(last + base))?.[1] ?? 0;
    const sx = (small ? 0.84 : 1) * wide * (1 + bell() * vary), sy = (small ? 0.76 : 1) * (1 + bell() * vary), t = bell() * turn, middle = width / 2, drift = Math.sin(n * 0.85 + phase) * wave + bell() * wave * 0.55;
    const placed = (p: PressedPoint, dx: number, dy: number, calm: number): PressedPoint => {
      const u = (p.x - middle) * sx, v = (p.y - 4) * sy;
      return { x: x + dx + u * Math.cos(t) - v * Math.sin(t) + middle * sx + bell() * shake * calm, y: drift + dy + u * Math.sin(t) + v * Math.cos(t) + 4 * sy + bell() * shake * calm };
    };
    // Under an accent, i and j lose their dot.
    const dotless = marks.some((mark) => !mark || MARKS[mark]?.[0]) && (base === 'i' || base === 'j');
    const own = strokesOf(drawn).slice(0, dotless ? 1 : undefined).map((stroke) => {
      const dx = bell() * shake * 0.8, dy = bell() * shake * 0.65;
      return stroke.map((curve) => curve.map((p, i) => placed(p, dx, dy, i === 0 || i === curve.length - 1 ? 0.45 : 1)));
    });
    const from: PressedPoint | undefined = open?.at(-1)?.at(-1), to = own[0]![0]![0]!;
    // Never draw a high bridge from r into a stem letter (n, m, i, r, u, p) so "rn" never reads as "m".
    const blurs = last === 'r' && leaves === LEAVES_HIGH && 'nmirup'.includes(base);
    if (open && from && leaves && !blurs && flags & TAKES && (to.y < 9 || hand === 'quick') && dice() < joins && to.x - from.x > -1.2 && to.x - from.x < 6.5) {
      const over = leaves === LEAVES_HIGH ? { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 0.65 } : { x: from.x + (to.x - from.x) * 0.55, y: from.y + (to.y - from.y) * 0.36 };
      open.push([{ ...from, press: joined }, { ...over, press: joined }, { ...to, press: joined }], ...own[0]!);
    } else strokes.push(open = own[0]!);
    strokes.push(...own.slice(1));
    const heights = own.flat(2).map((p) => p.y);
    let above = Math.max(8, ...heights) + 0.75, below = Math.min(drift, ...heights) - 0.2;
    for (const mark of marks) if (MARKS[mark]) {
      const [up, shape] = MARKS[mark], cx = x + middle * sx + bell() * 0.22, cy = up ? above : below;
      strokes.push(...strokesOf(shape).map((stroke) => stroke.map((curve) => curve.map((p) => ({ x: cx + p.x * (small ? 0.88 : 1) + bell() * shake / 2, y: cy + p.y * (small ? 0.88 : 1) + bell() * shake / 2 })))));
      if (up) above += 2.6; else below -= 2.4;
    }
    leaves = joins ? flags & (LEAVES_LOW | LEAVES_HIGH) : 0;
    if (!leaves) open = null;
    x += width * sx * gap + bell() * 0.14;
    last = base;
  }
  return { strokes, long: x };
}

/** A place at some length along a line, and the direction there; past its ends the line goes on straight. */
function alongLine(line: readonly HandPoint[]): (s: number) => { readonly x: number; readonly y: number; readonly dx: number; readonly dy: number } {
  const at = [0];
  for (let i = 1; i < line.length; i += 1) at.push(at[i - 1]! + Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.y - line[i - 1]!.y));
  return (s) => {
    let i = 1;
    while (i < line.length - 1 && at[i]! < s) i += 1;
    const a = line[i - 1]!, b = line[i] ?? { x: a.x + 1, y: a.y }, long = Math.hypot(b.x - a.x, b.y - a.y) || 1, dx = (b.x - a.x) / long, dy = (b.y - a.y) / long;
    return { x: a.x + dx * (s - at[i - 1]!), y: a.y + dy * (s - at[i - 1]!), dx, dy };
  };
}

/**
 * Writes `text` on the line `path`, from its first point to its last. A capital is `height` high at most; the words get
 * smaller where the line is too short for them, and without a height they fill it.
 */
export function writtenPath(text: string, hand: Handwriting, path: readonly HandPoint[], height: number): { readonly path: readonly PressedPoint[]; readonly height: number; readonly pen: number } {
  const line = path.length > 2 ? curveThrough(path, false, 4) : path, { strokes, long } = laidOut(text, hand, diceFor(text + hand, path[0]!));
  const room = line.reduce((sum, p, i) => sum + (i ? Math.hypot(p.x - line[i - 1]!.x, p.y - line[i - 1]!.y) : 0), 0), unit = Math.min(height > 0 ? height / 12 : Infinity, room > 0 ? room / long : Infinity);
  const spot = alongLine(line), { lean, up, pen } = HANDS[hand];
  const place = (p: HandPoint): HandPoint => { const { x, y, dx, dy } = spot((p.x + p.y * lean) * unit); return { x: x + dy * p.y * unit, y: y - dx * p.y * unit }; };
  return { path: strokes.flatMap((stroke) => inked(stroke, place, unit / 4, up)), height: unit * 12, pen: unit * 12 * pen };
}
