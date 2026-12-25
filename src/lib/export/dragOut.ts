// What start-up code needs to know about dragging a file out of the window. Making the file loads later (`dragOutFile.ts`).

import { getPlatformHost } from '@/lib/platform/host/platformHost';

/** Chrome and its relatives fetch the file a page names in this type when it is dropped outside the browser. No other browser does. */
export const DOWNLOAD_URL_TYPE = 'DownloadURL';

/** Whether a drag can become a file outside the window: in the Mac app, and in browsers built on Chromium. */
export function canDragFileOut(): boolean {
  if (getPlatformHost().files !== null) return true;
  const { userAgentData } = globalThis.navigator as Navigator & { readonly userAgentData?: { readonly brands?: readonly { readonly brand: string }[] } };
  return userAgentData?.brands?.some(({ brand }) => brand === 'Chromium') === true;
}

let underWay = false;

/** A file this window made is being dragged. Dropped back here it is not a photo to open. */
export function isDraggingFileOut(): boolean { return underWay; }

export function beginFileDragOut(): void {
  if (underWay) return;
  underWay = true;
  const ends = ['dragend', 'pointerdown', 'pointermove'] as const;
  const end = (event: Event) => {
    // The Mac app's own drag sends no `dragend`: the first move with no button held is what follows it.
    if (event.type === 'pointermove' && (event as PointerEvent).buttons !== 0) return;
    underWay = false;
    for (const type of ends) window.removeEventListener(type, end, true);
  };
  for (const type of ends) window.addEventListener(type, end, true);
}

const pointers = new Set<() => void>();

/** Points at the photo's small picture in the top bar and says what it is for (Search Commands). */
export function pointAtDragOut(): void { for (const show of [...pointers]) show(); }

export function onPointAtDragOut(show: () => void): () => void {
  pointers.add(show);
  return () => { pointers.delete(show); };
}
