/** Takes a thing off its ground away from the window. Page side: `clearAwayAside.ts`. */
import { serveAside } from './asideServe';
import { clearAway } from './clearAway';
import type { ClearStart } from './clearAwayAside';
import type { ToolPorts } from './contract';

const never = new AbortController().signal;
serveAside<ClearStart>(async ({ ask, canFill }, hand) => {
  // The page has a signal of its own, and ends this worker with it.
  const cutout = hand<never>('cutout'), fill = hand<never>('fill'), done = await clearAway(ask, { cutout: (photo: unknown) => cutout(photo), ...(canFill ? { fill: (part: unknown, roles: unknown) => fill(part, roles) } : {}) } as unknown as ToolPorts, never);
  return { done, moves: done.ok ? [done.made.data.buffer] : [] };
});
