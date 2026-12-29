/** Setting things that were cut out: on a line, as large as they are to be, with the shadow of a thing that stands there. */
import { checkedPicture, cut, inkBox, inRange, resize, type Picture } from './pictures';

/** What a cut-out knows of itself goes with it when it is set. */
export interface Named extends Picture { readonly name?: string; readonly cutOff?: readonly string[] }
export interface Shadow extends Picture { readonly name: string }

/** Past this a thing gets soft. */
const MOST_ENLARGED = 1.3;

/** The line on which the lowest solid pixels lie, from the picture's own top. */
export function lowest({ data, height, width }: Picture): number {
  for (let y = height - 1; y >= 0; y -= 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! >= 128) return y + 1;
  return height;
}

export interface Place { readonly centerX: number; readonly foot: number; readonly width?: number; readonly height?: number }
/** As tall (or as wide) as you say, its lowest point on y = foot. */
export function stand(thing: Named, { centerX, foot, height, width }: Place): Named {
  const place = '`stand(thing, {centerX, foot, height})`: ', all = cut(checkedPicture(thing), inkBox(thing)), called = `“${thing.name ?? 'It'}”`;
  inRange(centerX, -30_000, 30_000, `${place}centerX`); inRange(foot, -30_000, 30_000, `${place}foot`);
  if (height !== undefined) inRange(height, 1, 30_000, `${place}height`); else if (width !== undefined) inRange(width, 1, 30_000, `${place}width`);
  const by = height !== undefined ? height / all.height : width !== undefined ? width / all.width : 1;
  if (by > MOST_ENLARGED) throw new Error(`${called} is ${all.width.toString()} × ${all.height.toString()} in the photo and would be enlarged ${by.toFixed(1)} times: it gets soft. Make it, and all that stands beside it, smaller.`);
  const now = by === 1 ? all : resize(all, { width: Math.max(1, Math.round(all.width * by)), height: Math.max(1, Math.round(all.height * by)), fit: 'stretch' });
  return { ...now, left: Math.round(centerX - now.width / 2), top: Math.round(foot - lowest(now)), ...(thing.name === undefined ? {} : { name: thing.name }), ...(thing.cutOff === undefined ? {} : { cutOff: thing.cutOff }) };
}

/** Three passes of a mean, along the rows and along the columns: as good as a soft light. */
function blurred(of: Float32Array, width: number, height: number, by: number): void {
  for (let pass = 0; pass < 3; pass += 1) for (const [long, many, step, next] of [[width, height, 1, width], [height, width, width, 1]] as const) {
    const line = new Float32Array(long);
    for (let l = 0; l < many; l += 1) {
      let sum = 0;
      for (let i = -by; i <= by; i += 1) sum += i >= 0 && i < long ? of[l * next + i * step]! : 0;
      for (let i = 0; i < long; i += 1) { line[i] = sum / (2 * by + 1); sum += (i + by + 1 < long ? of[l * next + (i + by + 1) * step]! : 0) - (i - by >= 0 ? of[l * next + (i - by) * step]! : 0); }
      for (let i = 0; i < long; i += 1) of[l * next + i * step] = line[i]!;
    }
  }
}

/** Behind a shadow lying on the ground, seen from a little above: this much of its height. */
const FLAT = 0.16;
/** The soft shadow of a thing that stands: it begins at the foot, and falls back and to the right. Add it before the thing. */
export function shadow(thing: Named, { strength = 0.5, toRight = 0.3 }: { readonly strength?: number; readonly toRight?: number } = {}): Shadow {
  const { data, height, left, top, width } = checkedPicture(thing);
  inRange(strength, 0, 1, 'shadow(thing, {strength})'); inRange(toRight, -2, 2, 'shadow(thing, {toRight})');
  const foot = lowest(thing), soft = Math.max(3, Math.round(Math.max(width, height) * 0.025)), room = soft * 4, lean = Math.round(Math.abs(toRight) * height * 0.5), across = width + lean + room * 2, up = Math.round(height * FLAT) + room, down = up + room, from = room + (toRight < 0 ? lean : 0), wide = new Float32Array(across * down), near = new Float32Array(across * down);
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
    const back = (up - y - 0.5) / FLAT;
    if (back < 0) continue;
    const row = Math.round(foot - 1 - back), column = Math.round(x - from - toRight * back * 0.5);
    if (row < 0 || column < 0 || column >= width) continue;
    const solid = data[(row * width + column) * 4 + 3]! / 255;
    wide[y * across + x] = solid * (1 - 0.75 * back / height);
    if (back < height * 0.05) near[y * across + x] = solid;
  }
  blurred(wide, across, down, soft); blurred(near, across, down, Math.max(1, Math.round(soft / 3)));
  const out = new Uint8ClampedArray(across * down * 4);
  for (let p = 0; p < across * down; p += 1) out[p * 4 + 3] = Math.round(255 * Math.min(0.85, strength * wide[p]! + strength * 0.9 * near[p]!));
  return { width: across, height: down, left: left - from, top: top + foot - up, data: out, name: `Shadow of ${thing.name ?? 'it'}` };
}
