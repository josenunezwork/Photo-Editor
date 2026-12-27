import { EXACT_USES } from './exactUses';
import type { HandAnswer, HandTask } from './play';

/** Exact: one of the app's own tools finds its things and mends them. What it finds nothing of, stays as it is. */
export async function playExact({ photo, stroke, ports, signal }: HandTask): Promise<HandAnswer> {
  const { use, box } = stroke.exact!, { name } = EXACT_USES[use], path = stroke.path;
  const done = ports.exact ? await ports.exact({ use, photo, box, amount: stroke.amount }, signal) : 'missing';
  signal.throwIfAborted();
  if (!done || done === 'missing') return { say: `${name} ${done ? 'cannot run here' : 'did not finish'}. The photo is as it was: do it with strokes.`, patch: null, path };
  const { found, patch } = done;
  if (!patch) return { say: `${name} found nothing there. The photo is as it was: do what you see with strokes.`, patch: null, path, numbers: { found: 0 } };
  const { x, y, w, h } = patch.rect;
  return { say: `${name}: found ${found} and mended ${found === 1 ? 'it' : 'them'}. Do what you still see with strokes.`, patch, path: [{ x, y }, { x: x + w, y: y + h }], numbers: { found } };
}
