import { growSelectionRound } from '@/lib/selection/roundSelectionResize';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { bindAskSpotPoint, type AskClickCanvasPort, type AskSpotStroke } from '@/ui/canvas/agent/askSpotPointPort';

/** A thing that covers more of the photo than this is the ground around the thing that was meant. */
export const MOST_OF_THE_PHOTO = 0.4;
/** The photo's subject takes the place of what stood under the click only up to this many times its size: a whole dog for its coat, but not the table for the lamp on it. */
const WHOLE = 3;
/** As large as the photo is read to see how far a surface goes. */
const READ_EDGE = 1536;
/** The line of shade where it touches the ground, which the fill would carry on over the place. */
const WIDE_RIM = 1 / 110;

export function shareOfPhoto({ data }: Selection): number {
  let on = 0;
  for (let at = 0; at < data.length; at += 1) if (data[at]! >= 0.5) on += 1;
  return on / data.length;
}

/** The whole thing under a point of the photo, found on this device; undefined where nothing stands apart there. `seen` gets every answer, the smallest first. */
export async function thingUnderClick(port: AskClickCanvasPort, document: Document, point: Readonly<{ x: number; y: number }>, signal: AbortSignal, seen: Selection[] = []): Promise<Selection | undefined> {
  const { findThingAtClick } = await import('@/ui/canvas/segmentation-lazy/thingAtClick');
  await findThingAtClick(port.renderer, document, point, thing => { seen.push(thing); }, port.redraw, signal);
  const [first] = seen, whole = seen.at(-1);
  return first && whole && shareOfPhoto(whole) > shareOfPhoto(first) * WHOLE ? first : whole;
}

/** The outlines of the things that were found in this photo, on their own small grid. */
async function foundThings({ id, width, height }: Document): Promise<{ readonly width: number; readonly height: number; readonly alphas: readonly Uint8Array[] } | null> {
  const { getAskAreaThings } = await import('./area/askAreaThings'), things = getAskAreaThings();
  return things?.documentId === id && things.docWidth === width && things.docHeight === height ? { width: things.width, height: things.height, alphas: things.list.map(({ alpha }) => alpha) } : null;
}

/** The wall, the table or the sky under a point where no thing stands, without the things before it; null where that is next to nothing. */
export async function surfaceUnderClick(port: AskClickCanvasPort, document: Document, { x, y }: Readonly<{ x: number; y: number }>, signal: AbortSignal): Promise<Float32Array | null> {
  const [{ surfaceAtClick }, photo] = await Promise.all([import('@/ui/canvas/segmentation-lazy/surfaceAtClick'), port.renderer.captureCompositeSampleAsync({ ...document, selection: null }, READ_EDGE, signal, undefined, true)]);
  port.redraw();
  return photo && !signal.aborted ? surfaceAtClick(photo, { x: x / document.width, y: y / document.height }, await foundThings(document), document.width, document.height) : null;
}

/** The photo at most `edge` pixels long; null where it cannot be read any more. */
export type ReadPhoto = (edge: number, signal: AbortSignal) => Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array } | null>;
export const readThrough = (port: AskClickCanvasPort, document: Document): ReadPhoto => async (edge, signal) => {
  const read = await port.renderer.captureCompositeSampleAsync({ ...document, selection: null }, edge, signal, undefined, true);
  port.redraw();
  return read;
};

/** A place with the soft fade of its shadow, read from a small picture of the photo. */
export async function fadeAround(read: ReadPhoto, place: Selection, signal: AbortSignal): Promise<Selection> {
  const { FADE_EDGE, withFadeAround } = await import('@/ui/canvas/segmentation-lazy/fadeAroundThing');
  const small = await read(FADE_EDGE, signal);
  return small && !signal.aborted ? withFadeAround(place, small) : place;
}

/** A thing with its soft rim, its fade and the dark line where it touches the ground: all of it that has to go, but nothing of what stands beside it. */
export async function wholeToTakeOut(read: ReadPhoto, document: Document, thing: Selection, signal: AbortSignal): Promise<Float32Array> {
  const { withSoftRim } = await import('@/ui/canvas/segmentation-lazy/fadeAroundThing');
  const { width, height } = document, wide = growSelectionRound(thing, Math.max(2, Math.round(Math.max(width, height) * WIDE_RIM))).data;
  // The fade is read from the narrow rim: a wide one may touch what stands behind, and all of that would count as fade.
  const place = Float32Array.from((await fadeAround(read, withSoftRim(thing), signal)).data, (value, at) => Math.max(value, wide[at]!)), things = await foundThings(document);
  if (!things) return place;
  const covers = things.alphas.map(alpha => { let own = 0, all = 0; for (let i = 0; i < alpha.length; i += 1) if (alpha[i]) { all += 1; own += Number(thing.data[Math.floor((Math.floor(i / things.width) + 0.5) * height / things.height) * width + Math.floor((i % things.width + 0.5) * width / things.width)]! >= 0.5); } return own / all; });
  const others = things.alphas.filter((_, at) => covers[at]! < 0.1);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) if (place[i]! > 0 && thing.data[i]! < 0.5) {
    const cell = Math.floor((y + 0.5) / height * things.height) * things.width + Math.floor((x + 0.5) / width * things.width);
    if (others.some(alpha => alpha[cell]! > 0)) place[i] = thing.data[i]!;
  }
  return place;
}

/**
 * The next clicks on the photo go to `onPoint`. The Healing Brush lends its press, as it does for Ask's spots; another
 * tool or another photo ends it. `drag` takes what is painted over instead. Null while the photo cannot be edited.
 */
export function armClickOnPhoto(onPoint: (point: Readonly<{ x: number; y: number }>, port: AskClickCanvasPort | null) => void, onEnded: () => void, drag: AskSpotStroke | null = null): (() => boolean) | null {
  const { document: photo, activeTool: toolBefore } = useEditorStore.getState();
  if (!photo) return null;
  const unbind = bindAskSpotPoint(onPoint, drag);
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
