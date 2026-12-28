import type { HandPatch } from './patch';
import type { HandAnswer, HandTask } from './play';
import type { HandPhoto } from './snapPath';

/** What went from below the first to above the second got too much light. So much of a place may do that: highlights on skin do, too. */
const PLAIN = 200, BURNT = 238, MUCH_BURNT = 0.07;

/** The share of what a stroke made lighter that now stands near white and was plain cloth, skin or wall before. */
export function burntShare(photo: HandPhoto, { rect, data }: HandPatch): number {
  const step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 60_000)));
  let place = 0, hot = 0;
  for (let y = 0; y < rect.h; y += step) for (let x = 0; x < rect.w; x += step) {
    const p = ((y + rect.y) * photo.width + x + rect.x) * 4, q = (y * rect.w + x) * 4;
    if (!data[q + 3]) continue;
    const was = Math.max(photo.data[p]!, photo.data[p + 1]!, photo.data[p + 2]!), is = Math.max(data[q]!, data[q + 1]!, data[q + 2]!);
    if (is < was + 8) continue;
    place += 1;
    if (is >= BURNT && was < PLAIN) hot += 1;
  }
  return place ? hot / place : 0;
}

/** Light that burns a place out is worse than the shade it takes away: it is taken back and tried once more at half of it, and if that burns too, the photo stays as it was. */
export async function withoutBurning(task: HandTask, play: (task: HandTask) => Promise<HandAnswer>): Promise<HandAnswer> {
  const first = await play(task);
  // A glow that is drawn may be as bright as it likes.
  if (!first.patch || !task.stroke.area || task.stroke.drawn || burntShare(task.photo, first.patch) <= MUCH_BURNT) return first;
  const second = await play({ ...task, stroke: { ...task.stroke, amount: task.stroke.amount / 2 } });
  if (second.patch && burntShare(task.photo, second.patch) <= MUCH_BURNT) return { ...second, say: `All of that light burnt the place out, so it was taken back and only half of it given. ${second.say}` };
  return { say: 'That light burnt the place out, at half of it too, so it was taken back and the photo is as it was. Outline only what is really dark.', patch: null, path: first.path, numbers: first.numbers };
}
