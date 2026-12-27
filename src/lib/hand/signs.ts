import { diceFor, type PressedPoint } from './shape';
import type { HandPoint } from './snapPath';
import { inked, strokesOf } from './write';

/** Signs as strokes in a box of 10 by 10, y upwards, written like the letters in `letters.ts`. */
const IN_BOX = {
  // Close the box cleanly at top-left so frames and boxes never leave a large open corner gap.
  box: '-0.1,10.15 5,10.15 10.1,10.1;10.13,5 10.1,-0.1;5,-0.14 -0.1,-0.1;-0.14,5 -0.1,10.15',
  check: '0.9,4.8 2.4,2.9 3.7,1.3;6.2,5.4 9.5,8.9',
  cross: '1.3,8.7 5,4.9 8.7,1.2|8.7,8.8 4.9,5.1 1.2,1.3',
  star: '2.3,1.1 3.6,5.3 5,9.4;6.4,5.2 7.7,1.1;4.2,3.7 0.6,6.2;5,6.3 9.4,6.2;5.8,3.6 2.7,1.4',
  heart: '5,6.9 3.1,9 0.9,7.1 1.6,4.1 5,0.9;8.3,4.1 9.1,7 6.9,9.1 5.1,6.7',
  sparkle: '4.6,9.4 5.5,5.8 8.8,4.8;5.5,3.8 4.6,0.4;3.7,3.8 0.4,4.8;3.7,5.8 4.6,9.4|8.3,9.8 8.6,8.6 9.6,8.3;8.6,8 8.3,6.8;8,8 7,8.3;8,8.6 8.3,9.8',
} as const;
export type HandSign = keyof typeof IN_BOX | 'arrow' | 'underline' | 'circle';
export const HAND_SIGNS: readonly HandSign[] = ['arrow', 'underline', 'circle', ...Object.keys(IN_BOX) as (keyof typeof IN_BOX)[]];

const lengthOf = (a: HandPoint, b: HandPoint) => Math.hypot(b.x - a.x, b.y - a.y);

/**
 * A sign the way a hand makes it, a little different at every place. An arrow and an underline run along `path`, from its
 * first point to its last; every other sign goes around, or into, the box that the points span.
 */
export function signPath(sign: HandSign, path: readonly HandPoint[], size: number): { readonly path: readonly PressedPoint[]; readonly pen: number } {
  const dice = diceFor(sign, path[0]!), bell = () => dice() + dice() - 1, runs = sign === 'arrow' || sign === 'underline', xs = path.map((p) => p.x), ys = path.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y, a = path[0]!, b = path.at(-1)!, long = lengthOf(a, b);
  const pen = size || Math.max(2, (runs ? long : Math.hypot(w, h) * 0.8) * 0.044), same = (p: HandPoint) => p, step = Math.max(1, pen / 4);
  if (sign === 'arrow' || sign === 'underline') {
    const nx = -(b.y - a.y) / (long || 1), ny = (b.x - a.x) / (long || 1), bow = sign === 'arrow' ? (0.09 + 0.08 * dice()) * (ny > 0.25 || (ny > -0.25 && dice() < 0.5) ? -1 : 1) : (0.016 + 0.024 * dice()) * (dice() < 0.65 ? -1 : 1), peak = sign === 'arrow' ? 0.44 + 0.14 * dice() : 0.5;
    // Between two points a hand bends the line a little; through more of them it follows.
    const shaft = inked([path.length > 2 ? path : [0, peak * 0.52, peak, peak + (1 - peak) * 0.56, 1].map((t, i) => { const off = long * (bow * [0, 0.68, 1, 0.62, 0][i]! + (i % 4 ? bell() * 0.006 : 0)); return { x: a.x + (b.x - a.x) * t + nx * off, y: a.y + (b.y - a.y) * t + ny * off }; })], same, step);
    if (sign === 'underline') return { path: shaft.map((p, i) => ({ ...p, press: p.press! * Math.min(1, 0.4 + 2.4 * (1 - i / shaft.length)) })), pen };
    // The head follows the direction in which the shaft arrives.
    const tip = shaft.at(-1)!, before = shaft[Math.max(0, Math.floor(shaft.length * 0.86) - 1)]!, back = Math.atan2(before.y - tip.y, before.x - tip.x), head = Math.min(long * 0.42, pen * 8.5, Math.max(long * (0.2 + 0.04 * dice()), pen * 3.1));
    const wings = [-1, 1].flatMap((side) => {
      const angle = back + side * (0.47 + 0.12 * dice()), far = head * (0.93 + 0.14 * dice()), cup = side * head * (0.06 + 0.05 * dice()), at = (t: number, off: number) => ({ x: tip.x + Math.cos(angle) * far * t - Math.sin(angle) * off, y: tip.y + Math.sin(angle) * far * t + Math.cos(angle) * off });
      return inked([[at(0, 0), { ...at(0.52, cup), press: 0.9 }, { ...at(1, 0), press: 0.6 }]], same, step);
    });
    return { path: [...shaft.map((p, i) => ({ ...p, press: Math.max(p.press!, i / shaft.length * 0.88) })), ...wings], pen };
  }
  const tilt = sign === 'box' ? 0 : bell() * 0.08, place = (p: HandPoint): HandPoint => { const u = (p.x / 10 - 0.5) * w, v = (0.5 - p.y / 10) * h; return { x: x + w / 2 + u * Math.cos(tilt) - v * Math.sin(tilt), y: y + h / 2 + u * Math.sin(tilt) + v * Math.cos(tilt) }; };
  if (sign === 'circle') {
    // Slightly overshoot the start so a loose hand-drawn circle closes instead of leaving a broken gap.
    const from = 2 + (dice() - 0.5) * 0.8, turn = -(Math.PI * 2 + 0.14 + 0.16 * dice()), spiral = (0.045 + 0.03 * dice()) * (dice() < 0.5 ? 1 : -1), one = dice() * 6.3, two = dice() * 6.3;
    const round = Array.from({ length: 17 }, (_, i) => { const t = i / 16, angle = from + turn * t, far = 5.6 * (1 + 0.035 * Math.sin(angle * 2 + one) + 0.02 * Math.cos(angle * 3 + two) + spiral * (t - 0.5)); return { x: 5 + Math.cos(angle) * far, y: 5 + Math.sin(angle) * far, press: 0.92 + 0.08 * Math.sin(angle) }; });
    return { path: thinned(inked([round], place, step)), pen };
  }
  // Keep box wobble subtle so large frames stay rectangular instead of leaning like a trapezoid.
  const wobble = sign === 'box' ? 0.04 : 0.22;
  return { path: strokesOf(IN_BOX[sign]).flatMap((stroke) => inked(stroke.map((curve) => curve.map((p) => ({ x: p.x + bell() * wobble, y: p.y + bell() * wobble }))), place, step)), pen };
}

/** A fast round line starts and ends thin. */
const thinned = (line: readonly PressedPoint[]): PressedPoint[] => line.map((p, i) => ({ ...p, press: p.press! * Math.min(1, 0.55 + 4 * i / line.length, 0.4 + 4 * (1 - i / line.length)) }));
