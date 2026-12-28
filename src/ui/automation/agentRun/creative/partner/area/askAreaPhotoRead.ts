import { useEditorStore } from '@/state/editorStore';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { ASK_AREA_PICK_SAMPLE_EDGE, askAreaPickSampleKey } from './askAreaSegmentation';

/** The one revision of a photo that a look, a hover or a click is about. */
export type AskAreaPhotoRevision = Readonly<{ documentId: string; revision: number }>;
/** The canvas's own reader, which holds the window until the pixels are here. */
type ReadNow = (maxEdge: number) => PixelBuffer | null;

/** False once the photo has been edited or another one is open. */
export function isAskAreaPhotoOpen({ documentId, revision }: AskAreaPhotoRevision): boolean {
  const { document } = useEditorStore.getState();
  return document?.id === documentId && document.revision === revision;
}

/**
 * The photo's merged pixels at most `maxEdge` long, or null once the photo has changed. The window goes on while they are
 * read: right after an edit the graphics card is still drawing it, and any question put to it before it has finished holds
 * the window until it has. `readNow` serves where there is no such reader. `averaged` for the object finder: it keeps one
 * reading of a photo for Ask and for Quick Selection, and tells less in a jagged one.
 */
export async function readAskAreaPhoto(photo: AskAreaPhotoRevision, maxEdge: number, readNow: ReadNow, averaged = false): Promise<PixelBuffer | null> {
  if (!isAskAreaPhotoOpen(photo)) return null;
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge?.captureCompositeSampleAsync) return readNow(maxEdge);
  await bridge.whenPhotoDrawn?.();
  if (!isAskAreaPhotoOpen(photo)) return null;
  const pixels = await bridge.captureCompositeSampleAsync(maxEdge, undefined, averaged);
  if (!isAskAreaPhotoOpen(photo)) return null;
  return pixels ?? readNow(maxEdge);
}

let picture: Readonly<{ key: string; pixels: Promise<PixelBuffer | null> }> | null = null;

/**
 * The photo at the size a pick works at. The look at its things, the first move over it and a click all want it at nearly
 * the same moment, so each revision is read once and a click that comes meanwhile waits for that same read. Everyone gets
 * a copy, because a worker takes the pixels it is handed.
 */
export async function readAskAreaPickPhoto(photo: AskAreaPhotoRevision, readNow: ReadNow): Promise<PixelBuffer | null> {
  if (!useEditorStore.getState().resourceBridge?.captureCompositeSampleAsync) return readAskAreaPhoto(photo, ASK_AREA_PICK_SAMPLE_EDGE, readNow, true);
  const key = askAreaPickSampleKey(photo);
  if (picture?.key !== key) picture = { key, pixels: readAskAreaPhoto(photo, ASK_AREA_PICK_SAMPLE_EDGE, readNow, true).catch(() => null) };
  const mine = picture;
  const pixels = await mine.pixels;
  // What could not be read is asked for again by the next one.
  if (!pixels && picture === mine) picture = null;
  return pixels && isAskAreaPhotoOpen(photo) ? { ...pixels, data: pixels.data.slice() } : null;
}

/** Ask has closed: nothing keeps the picture any longer. */
export function forgetAskAreaPickPhoto(): void { picture = null; }
