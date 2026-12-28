import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { bindAskSpotPoint, type AskClickCanvasPort } from '@/ui/canvas/agent/askSpotPointPort';
import { getAskAreaThings } from './area/askAreaThings';

/** A thing that covers more of the photo than this is the ground around the thing that was meant. */
export const MOST_OF_THE_PHOTO = 0.4;
/** The photo's subject takes the place of what stood under the click only up to this many times its size: a whole dog for its coat, but not the table for the lamp on it. */
const WHOLE = 3;
/** As large as the photo is read to see how far a surface goes. */
const SURFACE_EDGE = 1600;

export function shareOfPhoto({ data }: Selection): number {
  let on = 0;
  for (let at = 0; at < data.length; at += 1) if (data[at]! >= 0.5) on += 1;
  return on / data.length;
}

/** The whole thing under a point of the photo, found on this device; undefined where nothing stands apart there. */
export async function thingUnderClick(port: AskClickCanvasPort, document: Document, point: Readonly<{ x: number; y: number }>, signal: AbortSignal): Promise<Selection | undefined> {
  const { findThingAtClick } = await import('@/ui/canvas/segmentation-lazy/thingAtClick');
  const seen: Selection[] = [];
  await findThingAtClick(port.renderer, document, point, thing => { seen.push(thing); }, port.redraw, signal);
  const [first] = seen, whole = seen.at(-1);
  return first && whole && shareOfPhoto(whole) > shareOfPhoto(first) * WHOLE ? first : whole;
}

/** The wall, the table or the sky under a point where no thing stands, without the things before it; null where that is next to nothing. */
export async function surfaceUnderClick(port: AskClickCanvasPort, document: Document, { x, y }: Readonly<{ x: number; y: number }>, signal: AbortSignal): Promise<Float32Array | null> {
  const [{ surfaceAtClick }, photo] = await Promise.all([import('@/ui/canvas/segmentation-lazy/surfaceAtClick'), port.renderer.captureCompositeSampleAsync({ ...document, selection: null }, SURFACE_EDGE, signal, undefined, true)]);
  port.redraw();
  if (!photo || signal.aborted) return null;
  const { width, height } = document, things = getAskAreaThings(), same = things?.documentId === document.id && things.docWidth === width && things.docHeight === height;
  return surfaceAtClick(photo, { x: x / width, y: y / height }, same ? { width: things.width, height: things.height, alphas: things.list.map(({ alpha }) => alpha) } : null, width, height);
}

/**
 * The next clicks on the photo go to `onPoint`. The Healing Brush lends its press, as it does for Ask's spots; another
 * tool or another photo ends it. Null while the photo cannot be edited.
 */
export function armClickOnPhoto(onPoint: (point: Readonly<{ x: number; y: number }>, port: AskClickCanvasPort | null) => void, onEnded: () => void): (() => boolean) | null {
  const { document: photo, activeTool: toolBefore } = useEditorStore.getState();
  if (!photo) return null;
  const unbind = bindAskSpotPoint(onPoint);
  if (!unbind) return null;
  const { setActiveTool, updateToolOptions } = useEditorStore.getState();
  if (toolBefore !== 'heal') setActiveTool('heal');
  updateToolOptions({ cloneSourceArmed: false });
  const release = () => {
    if (!unbind()) return false;
    unsubscribe();
    const live = useEditorStore.getState();
    if (live.activeTool === 'heal' && toolBefore !== 'heal') live.setActiveTool(toolBefore);
    return true;
  };
  const unsubscribe = useEditorStore.subscribe(live => {
    if (live.activeTool === 'heal' && live.document?.id === photo.id && !live.quickMaskActive) return;
    release();
    onEnded();
  });
  return release;
}
