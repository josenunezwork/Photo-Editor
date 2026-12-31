/**
 * What stands in the open photo, looked for on this Mac from the moment Ask shows what would leave, while the person still reads and types.
 * Nothing of it leaves. It gives way at once when they turn to something else, begins again with their next letter in Ask, stays for the
 * photo as it is, and is forgotten when that is closed or changed.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { FoundThing } from '@/lib/automation/askDesk/found';
import { findThingsAside } from '@/lib/automation/askDesk/foundAside';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { lacksModel } from './cutterHere';
import { photoPorts, readOpenPhoto } from './photoPorts';

type Finds = 'none' | 'spare' | 'strong';
interface Ahead { readonly document: Document; readonly stop: AbortController; readonly photo: Promise<Pixels | null>; readonly things: Promise<readonly FoundThing[]>; /** The finder that was here when it began. */ readonly by: Promise<Finds>; /** The desk works with it: from now on only Stop ends it. */ isTaken: boolean; isDone: boolean }
let ahead: Ahead | null = null;
/** Whose photo is open in Ask, also after the search gave way. */
let wanted: Document | null = null;
const ASK = '[data-ask-face], [data-ask-composer], [data-creative-partner-host], [data-ask-panel-rail]', ELSEWHERE = ['pointerdown', 'wheel', 'keydown'] as const;
const isInAsk = ({ target }: Event): boolean => target instanceof Element && target.closest(ASK) !== null;

async function finderNow(): Promise<Finds> {
  const { hasSpare, model } = await lacksModel();
  if (model && !hasSpare) return 'none';
  return await (await import('@/ui/canvas/segmentation-lazy/strongCutterClient')).isStrongHere() ? 'strong' : 'spare';
}
/** The model of the app, only where it is on this Mac: nothing is fetched and nobody is asked for a search nobody asked for. */
async function finderHere(): Promise<Parameters<typeof findThingsAside>[1]> {
  const { hasSpare, model } = await lacksModel();
  return model && !hasSpare ? null : (await photoPorts(false)).cutout;
}
const search = async (photo: Pixels, signal: AbortSignal): Promise<readonly FoundThing[]> => findThingsAside(photo, await finderHere(), signal);

function giveWay(event: Event): void {
  if (!ahead || ahead.isTaken || ahead.isDone || isInAsk(event)) return;
  ahead.stop.abort(); ahead = null;
}
const goOn = (event: Event): void => { if (wanted && !ahead && isInAsk(event)) void beginAhead(wanted); };
let unhear: (() => void) | null = null;
function hear(): void {
  if (unhear) return;
  for (const name of ELSEWHERE) window.addEventListener(name, giveWay, { capture: true, passive: true });
  window.addEventListener('input', goOn, { capture: true });
  const left = useEditorStore.subscribe(({ document }) => { if (document !== wanted) forgetAhead(); });
  unhear = () => { for (const name of ELSEWHERE) window.removeEventListener(name, giveWay, { capture: true }); window.removeEventListener('input', goOn, { capture: true }); left(); unhear = null; };
}
export function forgetAhead(): void {
  // What the desk works with goes on: a wish outlives a photo that is not in front.
  if (ahead && !ahead.isTaken) ahead.stop.abort();
  ahead = null; wanted = null; unhear?.();
}

/** `hasRoom`: whether this Mac holds the photo and a model beside the editor's own work. */
export async function beginAhead(document: Document, hasRoom: () => Promise<boolean> = roomHere): Promise<void> {
  if (ahead?.document === document || useEditorStore.getState().document !== document) return;
  if (wanted !== document) forgetAhead();
  wanted = document; hear();
  const stop = new AbortController(), { signal } = stop, photo = hasRoom().then((has) => (has && !signal.aborted ? readOpenPhoto(document, signal) : null)), by = photo.then(finderNow), things = Promise.all([photo, by]).then(([one]) => { if (!one) throw new Error('The photo was not read ahead.'); return search(one, signal); }), mine: Ahead = { document, stop, photo, things, by, isTaken: false, isDone: false };
  ahead = mine;
  await things.then(() => { mine.isDone = true; }, () => { if (ahead === mine) ahead = null; });
}
const roomHere = async (): Promise<boolean> => (await import('@/ui/canvas/segmentation-lazy/strongCutterClient')).hasRoomAhead();

/** The photo as it was read ahead, for a wish that was sent: null when it was not, or is another one by now. */
export async function photoAhead(document: Document): Promise<Pixels | null> {
  const one = ahead?.document === document ? ahead : null;
  if (!one) return null;
  one.isTaken = true;
  return one.photo.catch(() => null);
}
/** What was found in it, or is looked for now. A finder that came to this Mac meanwhile, by the press on Download, looks anew: without it, half a mug is a thing by itself. */
export async function thingsIn(photo: Pixels, signal: AbortSignal): Promise<readonly FoundThing[]> {
  let one = ahead;
  const own = await one?.photo.catch(() => null);
  if (one && own?.data === photo.data) {
    const now = await finderNow();
    if (await one.by.catch(() => null) !== now) {
      one.stop.abort();
      const stop = new AbortController(), next: Ahead = { ...one, stop, things: search(photo, stop.signal), by: Promise.resolve(now), isDone: false };
      if (ahead === one) ahead = next;
      one = next;
      next.things.then(() => { next.isDone = true; }, () => { if (ahead === next) ahead = null; });
    }
    one.isTaken = true;
    const known = await Promise.race([one.things.catch(() => null), new Promise<null>((done) => { if (signal.aborted) done(null); else signal.addEventListener('abort', () => { done(null); }, { once: true }); })]);
    signal.throwIfAborted();
    if (known) return known;
  }
  return search(photo, signal);
}
