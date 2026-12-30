/** The measuring around the last look at a finished picture, away from the window. Page side: `overLookAside.ts`. */
import { serveAside } from './asideServe';
import { compared } from './finishedIn';
import { gain, lookOver, type LookWork } from './overLook';

serveAside<LookWork>(async (work, hand) => {
  if ('compare' in work) return { done: compared(...work.compare) };
  if ('gain' in work) return { done: await gain(work.gain, hand('small')) };
  const done = await lookOver(work.over, hand('small'), hand('large'));
  return { done, moves: done.now ? [done.now.data.buffer] : [] };
});
