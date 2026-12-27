import type { HandAnswer, HandTask } from './play';
import { OUTSIDE, strokeCover } from './strokeCover';

/** What a selected place is marked with while it is a draft. */
const MARK = [255, 74, 92] as const;

/** Select: the place itself. The photo stays as it is, and how far a pixel is selected is how much of the mark lies on it. */
export async function playSelect(task: HandTask): Promise<HandAnswer> {
  const { line, cover, note, numbers } = await strokeCover(task);
  if (!cover) return { say: OUTSIDE, patch: null, path: line };
  const data = new Uint8ClampedArray(cover.data.length * 4);
  for (let i = 0; i < cover.data.length; i += 1) { data.set(MARK, i * 4); data[i * 4 + 3] = Math.round(cover.data[i]! * task.stroke.amount * 255); }
  return { say: `Selected it.${note}`, patch: { rect: cover.rect, data }, path: line, numbers };
}
