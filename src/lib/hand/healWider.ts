import type { HandPatch } from './patch';
import type { HandTask } from './play';

/** Traces below this show too rarely to do anything about them; a second try has to leave less than this share of them. */
const SHOWS = 2, CLEARLY = 0.3;

/**
 * A healed line, or a second and wider try at it. Beside many lines something of the thing stays, mostly its soft shadow.
 * On scenes whose truth is known, wider was better there and worse nearly everywhere else: so `again` runs only where the
 * first try shows traces, and is kept only where they are far fewer. For spots and filled areas no such rule held up, and
 * they are healed once.
 */
export async function cleanest({ photo, scale, ports, signal }: HandTask, first: HandPatch, again: () => Promise<HandPatch | null>): Promise<HandPatch> {
  const score = async (patch: HandPatch) => await ports.traces?.(photo, patch, scale, signal) ?? 0, shows = await score(first);
  const other = shows > SHOWS ? await again() : null;
  return other && await score(other) < CLEARLY * shows ? other : first;
}
