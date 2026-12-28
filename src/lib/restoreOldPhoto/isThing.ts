import type { FoundLine } from './findLines';
import type { RestoreImage } from './restoreTypes';

/** Where the photo beside a line is read, from its edge on, in pixels of the picture looked at, and how far off its way its own middle may lie. */
const BESIDE = [4, 5.5, 7, 8.5] as const;
const OFF = [-1.5, -0.75, 0, 0.75, 1.5] as const;
/** A scratch goes down to the paper. What is darker than this is none. */
const PAPER = 90;
/** One side of an edge is lighter by so many levels, and lighter at all on such a part of its way. Beside 146 scratches it is so four times. */
const STEP = 10;
const ALL_ALONG = 0.58;
/** The light of ground on which the white of a scratch hardly shows. */
const PALE = 185;
/** A line surer than this is a scratch that happens to run beside an edge. */
const SURE = 0.45;

const middleOf = (values: readonly number[]): number => values.slice().sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** What lies on a way and beside it: the light of its own middle and of the ground, and by how much one side is lighter than the other, if it is so all along. */
function lightAlong({ width, height, data }: RestoreImage, points: FoundLine['points'], halfWidth: number): { readonly own: number; readonly ground: number; readonly step: number } {
  const lightAt = (x: number, y: number): number => { const at = (Math.max(0, Math.min(height - 1, Math.floor(y))) * width + Math.max(0, Math.min(width - 1, Math.floor(x)))) * 4; return (data[at]! + data[at + 1]! + data[at + 2]!) / 3; };
  const own: number[] = [], ground: number[] = [], steps: number[] = [];
  points.slice(1).forEach((to, i) => {
    const from = points[i]!, far = Math.hypot(to.x - from.x, to.y - from.y) || 1, dx = (to.x - from.x) / far, dy = (to.y - from.y) / far;
    for (let t = 0; t < far; t += 2) {
      const x = from.x + dx * t + 0.5, y = from.y + dy * t + 0.5, [left, right] = ([1, -1] as const).map((to) => BESIDE.reduce((sum, off) => sum + lightAt(x - dy * to * (halfWidth + off), y + dx * to * (halfWidth + off)), 0) / BESIDE.length) as [number, number];
      own.push(Math.max(...OFF.map((off) => lightAt(x - dy * off, y + dx * off))));
      ground.push(Math.min(left, right));
      steps.push(left - right);
    }
  });
  const step = middleOf(steps), along = steps.filter((value) => Math.sign(value) === Math.sign(step) && Math.abs(value) > STEP / 2).length;
  return { own: middleOf(own), ground: middleOf(ground), step: along >= ALL_ALONG * steps.length ? Math.abs(step) : 0 };
}

/** Whether a line is the edge or the shine of a thing in the photo: it has another picture on each side, or is darker than paper ever is. */
export function isThing(look: RestoreImage, { points, halfWidth, certainty }: FoundLine): boolean {
  const { own, step } = lightAlong(look, points, halfWidth);
  return own < PAPER || (certainty < SURE && step >= STEP);
}

/** Whether a part of a line lies on ground nearly as pale as paper, the same on both its sides. */
export function isOnPale(look: RestoreImage, points: FoundLine['points'], halfWidth: number): boolean {
  const { ground, step } = lightAlong(look, points, halfWidth);
  return ground >= PALE && step < STEP / 2;
}
