/** What a wish names in so many words, and whether a finished picture has it: size, shape and ground. What a script can say for certain, nobody is asked. */
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { dimensionText } from '@/lib/shell/copyFormat';

/** Of the rim of a picture, so much shows its ground, within so many of 255. A thing or a label may reach the edge. */
const RIM = 0.55, SAME = 4;
/** A picture may be off by a pixel, and a shape by this share. */
const SHAPE = 0.01;

type Results = ProgramBoxOutcome['results'];
type Shown = Extract<Results[number], { kind: 'picture' }> & { readonly bytes: Uint8Array };
export interface Named {
  readonly size?: readonly [number, number];
  /** Width to height, where no size was named. */
  readonly shape?: readonly [number, number];
  /** '#rrggbb', or 'clear'. */
  readonly ground?: string;
}

/** Whether the ground at the rim is that color, or clear. */
function hasGround({ bytes: data, height, width }: Pick<Shown, 'bytes' | 'height' | 'width'>, ground: string): boolean {
  const to = ground === 'clear' ? null : [1, 3, 5].map((at) => parseInt(ground.slice(at, at + 2), 16));
  let all = 0, right = 0;
  const see = (x: number, y: number): void => { const at = (y * width + x) * 4; all += 1; if (to === null ? data[at + 3]! < 8 : data[at + 3]! > 250 && to.every((one, c) => Math.abs(data[at + c]! - one) <= SAME)) right += 1; };
  for (let x = 0; x < width; x += 3) { see(x, 0); see(x, height - 1); }
  for (let y = 0; y < height; y += 3) { see(0, y); see(width - 1, y); }
  return right >= all * RIM;
}

/** What is wrong with it, or null. */
function wrongIn(one: Results[number], { ground, shape, size }: Named): string | null {
  if (one.kind !== 'picture') return null;
  const { height, width } = one;
  if (size && (width !== size[0] || height !== size[1])) return `“${one.name}” is ${dimensionText(width, height)} and not ${dimensionText(...size)}`;
  if (shape && Math.abs((width / height) / (shape[0] / shape[1]) - 1) > SHAPE + 1 / Math.min(width, height)) return `“${one.name}” is ${dimensionText(width, height)}, and that is not ${shape.join(' to ')}`;
  if (ground && !one.packed && !hasGround(one as Shown, ground)) return ground === 'clear' ? `the ground of “${one.name}” is not clear` : `the ground of “${one.name}” is not ${ground} at its edges`;
  return null;
}
/** In words for whoever made them; null when one finished file has all that was named. */
export function notAsNamed(named: Named, results: Results): string | null {
  if (!(named.size ?? named.shape ?? named.ground) || !results.length) return null;
  const wrong = results.map((one) => wrongIn(one, named));
  return wrong.includes(null) ? null : wrong[0]!;
}
