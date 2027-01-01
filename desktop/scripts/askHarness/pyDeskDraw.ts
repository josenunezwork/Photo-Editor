/**
 * What cg's ground fill (desktop/python/cg/groundfill.py) has a place drawn by: the app's large fill model, which runs beside the desk's lock. It sees a part of a photo
 * in 512 by 512, clear where the place is, and gives all of it back. Where this Mac has none, has no memory to spare, or it does not answer in time, cg hears why and fills in another way.
 */
import { VIEW_SIZE } from '@/lib/fill/holeView';

import type { NamedAnswer, NamedTool } from '../pydesk/deskToolsPort';
import { readMacMemory, type MacMemory } from '../pydesk/tryMemory';

/** Whoever has the model. Nothing is fetched here. */
export interface PlaceDrawer {
  /** Asked before each call: it may be brought in the middle of a wish. */
  readonly isHere: () => boolean;
  /** RGBA, `VIEW_SIZE` each way. Null or an error where it cannot. The large models take turns, and `signal` ends the waiting, too. */
  readonly draw: (view: Uint8ClampedArray<ArrayBuffer>, signal: AbortSignal) => Promise<Uint8ClampedArray | null>;
}

/** Goes into the print of each call: raise it when the model gives something else, or old answers are given out for new ones. */
const MADE = 1;
/** A view takes a tenth of a second, and the first one waits for the model to open. */
const LONGEST_MS = 20_000;
const BYTES = VIEW_SIZE * VIEW_SIZE * 4, MB = 2 ** 20;
/** What stays free beside what Python says that it needs (`mb`): the model and its page take a third of it. */
const SPARE_BYTES = 1024 * MB;

const none = (why: string): NamedAnswer => ({ value: { why }, blocks: [], isPassing: true });
async function inTime<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let late: ReturnType<typeof setTimeout> | undefined, leave = (): void => undefined;
  const ended = new Promise<never>((_, fail) => { leave = () => { fail(new Error('It took too long.')); }; late = setTimeout(leave, LONGEST_MS); signal.addEventListener('abort', leave, { once: true }); });
  try { return await Promise.race([work, ended]); } finally { clearTimeout(late); signal.removeEventListener('abort', leave); }
}

export const drawTool = (drawer: PlaceDrawer | null, memory: () => Promise<Pick<MacMemory, 'freeBytes' | 'level'>> = readMacMemory): NamedTool => ({ mb, ...rest }, [view, ...more]) => {
  if (!view || more.length || Object.keys(rest).length || typeof mb !== 'number' || !(mb >= 0) || view.width !== VIEW_SIZE || view.height !== VIEW_SIZE) return null;
  const isHere = drawer !== null && drawer.isHere();
  return {
    args: { made: MADE, isHere },
    make: async ([shown], signal) => {
      if (!isHere) return none('The model that draws a place is not on this Mac.');
      const { freeBytes, level } = await memory();
      if (level !== 'normal' || freeBytes < mb * MB + SPARE_BYTES) return none('This Mac is short of memory.');
      const made = await inTime(drawer.draw(new Uint8ClampedArray(shown!.data), signal), signal).catch(() => null);
      return made?.byteLength === BYTES ? { value: { why: null }, blocks: [new Uint8Array(made.buffer, made.byteOffset, made.byteLength)] } : none('The model that draws a place did not answer.');
    },
    sizes: ({ why }) => (why === null ? [BYTES] : []),
  };
};
