/** Looks for what stands in a photo away from the window (found.ts). Page side: `foundAside.ts`. */
import { findHere, onStart } from '@/lib/automation/cutTool/fromPage';

import { findThings } from './found';
import type { FindStart } from './foundAside';

const never = new AbortController().signal;
onStart(({ has, photo }: FindStart) => findThings(photo, has.includes('find') ? findHere(has) : undefined, never), (things) => things.map(({ cover }) => cover.buffer));
