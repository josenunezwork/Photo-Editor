/** Takes a thing off its ground away from the window. Page side: `clearAwayAside.ts`. */
import type { GroundSteps } from '@/lib/fill/groundStep';

import { serveAside } from './asideServe';
import { clearAway } from './clearAway';
import type { ClearStart } from './clearAwayAside';
import type { ToolPorts } from './contract';

const never = new AbortController().signal;
serveAside<ClearStart>(async ({ ask, canFill, hasSteps }, hand) => {
  // The page has a signal of its own, and ends this worker with it.
  const grounds = hand<never>('grounds'), smooth = hand<never>('smooth'), steps: GroundSteps = { grounds: (image, roles, into) => grounds(image, roles, into), smooth: (image, roles) => smooth(image, roles) };
  const cutout = hand<never>('cutout'), fill = hand<never>('fill'), done = await clearAway(ask, { cutout: (photo: unknown) => cutout(photo), ...(canFill ? { fill: Object.assign((part: unknown, roles: unknown) => fill(part, roles), hasSteps ? { steps } : {}) } : {}) } as unknown as ToolPorts, never);
  return { done, moves: done.ok ? [done.made.data.buffer] : [] };
});
