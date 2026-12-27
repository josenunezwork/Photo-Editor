import { changedPatch, cutOut, layPatch, shrunk, type HandPatch } from './patch';
import type { HandTask } from './play';
import { cornersOf, rectAround } from './shape';

/** Traces below this show too rarely to do anything about them; a second try has to leave less than this share of them. */
const SHOWS = 2, CLEARLY = 0.3;
/** So far around the line the look reads, in pixels of the picture the program saw. */
const ROOM = 44;

/**
 * A healed line, or a second and wider try at it. Beside many lines something of the thing stays, mostly its soft shadow.
 * On scenes whose truth is known, wider was better there and worse nearly everywhere else: so `again` runs only where the
 * first try shows traces, and is kept only where they are far fewer. For spots and filled areas no such rule held up, and
 * they are healed once.
 */
export async function cleanest({ photo, scale, ports, signal }: HandTask, first: HandPatch, again: () => Promise<HandPatch | null>): Promise<HandPatch> {
  // Looked at as large as the program saw it: that is quick on a large photo, and what the numbers above were found on.
  const score = async ({ rect, data }: HandPatch): Promise<number> => {
    const k = Math.max(1, scale), room = rectAround(cornersOf(rect), ROOM * k, photo)!, all = { x: 0, y: 0, w: room.w, h: room.h }, laid = { width: room.w, height: room.h, data: cutOut(photo, room) };
    layPatch(laid, { rect: { ...rect, x: rect.x - room.x, y: rect.y - room.y }, data });
    const was = shrunk(photo, room, k), patch = changedPatch(was, { x: 0, y: 0, w: was.width, h: was.height }, shrunk(laid, all, k).data, true);
    return (patch && await ports.traces?.(was, patch, signal)) ?? 0;
  };
  const shows = ports.traces ? await score(first) : 0, other = shows > SHOWS ? await again() : null;
  return other && await score(other) < CLEARLY * shows ? other : first;
}
