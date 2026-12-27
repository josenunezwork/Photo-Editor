import type { HandLightFrom } from './contract';
import { LINEAR } from './patch';
import type { HandPhoto, HandPoint } from './snapPath';

/** So many stops brighter must the left of a thing be than its right, or the other way around, for a light from that side. */
const CLEAR = 0.7;

/** Where the light comes from, read off the thing above its foot line: its bright side faces the light. Above when no side is clearly brighter. */
export function lightSeen({ data, width, height }: HandPhoto, foot: readonly HandPoint[]): HandLightFrom {
  const xs = foot.map((p) => p.x), left = Math.min(...xs), wide = Math.max(...xs) - left, ground = Math.min(...foot.map((p) => p.y));
  const stops = (from: number, to: number): number => {
    let sum = 0, n = 0;
    for (let y = Math.max(0, Math.round(ground - wide * 0.6)); y < Math.min(height, ground - wide * 0.08); y += 1) for (let x = Math.max(0, Math.round(left + wide * from)); x < Math.min(width, left + wide * to); x += 1) {
      const at = (y * width + x) * 4;
      sum += Math.log2(0.21 * LINEAR[data[at]!]! + 0.72 * LINEAR[data[at + 1]!]! + 0.07 * LINEAR[data[at + 2]!]! + 0.004); n += 1;
    }
    return n ? sum / n : 0;
  };
  const more = stops(0, 0.4) - stops(0.6, 1);
  return more > CLEAR ? 'left' : more < -CLEAR ? 'right' : 'above';
}
