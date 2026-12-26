import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { ASK_AREA_PICK_SAMPLE_EDGE, askAreaPickSampleKey } from './askAreaSegmentation';

/** The one revision of a photo that a look, a hover or a click is about. */
export type AskAreaPhotoRevision = Readonly<{ documentId: string; revision: number }>;
/** The canvas's own reader, which holds the window until the pixels are here. */
type ReadNow = (maxEdge: number) => PixelBuffer | null;

/** True when any visible text layer lies over the photo. */
export function hasVisibleTextOnPhoto(document: Pick<Document, 'layers'> | null | undefined): boolean {
  return Boolean(document?.layers.some((layer) => layer.type === 'raster' && layer.text && layer.visible));
}

/** False once the photo has been edited or another one is open. */
export function isAskAreaPhotoOpen({ documentId, revision }: AskAreaPhotoRevision): boolean {
  const { document } = useEditorStore.getState();
  return document?.id === documentId && document.revision === revision;
}

/**
 * The photo's merged pixels at most `maxEdge` long, or null once the photo has changed. The window goes on while they are
 * read: right after an edit the graphics card is still drawing it, and any question put to it before it has finished holds
 * the window until it has. `readNow` serves where there is no such reader.
 */
export async function readAskAreaPhoto(photo: AskAreaPhotoRevision, maxEdge: number, readNow: ReadNow): Promise<PixelBuffer | null> {
  if (!isAskAreaPhotoOpen(photo)) return null;
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge?.captureCompositeSampleAsync) return readNow(maxEdge);
  await bridge.whenPhotoDrawn?.();
  if (!isAskAreaPhotoOpen(photo)) return null;
  const pixels = await bridge.captureCompositeSampleAsync(maxEdge);
  if (!isAskAreaPhotoOpen(photo)) return null;
  return pixels ?? readNow(maxEdge);
}

/**
 * The photo without visible text layers, so letters lying over a thing never split its outline in two. Falls back to
 * `readAskAreaPhoto` when there are no visible text layers or no renderer port.
 */
export async function readAskAreaPhotoWithoutText(photo: AskAreaPhotoRevision, maxEdge: number, readNow: ReadNow): Promise<PixelBuffer | null> {
  if (!isAskAreaPhotoOpen(photo)) return null;
  const { document } = useEditorStore.getState();
  if (!document || !hasVisibleTextOnPhoto(document)) return readAskAreaPhoto(photo, maxEdge, readNow);
  const canvas = shopReadyPort(), renderer = canvas?.renderer();
  if (!renderer) return readAskAreaPhoto(photo, maxEdge, readNow);
  const withoutText: Document = {
    ...document,
    selection: null,
    revision: nextTransientRenderRevision(document.revision),
    layers: document.layers.map((layer) => (layer.type === 'raster' && layer.text && layer.visible ? { ...layer, visible: false } : layer)),
  };
  const pixels = typeof renderer.captureCompositeSampleAsync === 'function'
    ? await renderer.captureCompositeSampleAsync(withoutText, maxEdge)
    : renderer.captureCompositeSample(withoutText, maxEdge);
  canvas?.markDirty();
  if (!isAskAreaPhotoOpen(photo)) return null;
  return pixels ? { width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength).slice() } : readAskAreaPhoto(photo, maxEdge, readNow);
}

let picture: Readonly<{ key: string; pixels: Promise<PixelBuffer | null> }> | null = null;

/**
 * The photo at the size a pick works at. The look at its things, the first move over it and a click all want it at nearly
 * the same moment, so each revision is read once and a click that comes meanwhile waits for that same read. Everyone gets
 * a copy, because a worker takes the pixels it is handed.
 */
export async function readAskAreaPickPhoto(photo: AskAreaPhotoRevision, readNow: ReadNow): Promise<PixelBuffer | null> {
  if (!useEditorStore.getState().resourceBridge?.captureCompositeSampleAsync) return readAskAreaPhoto(photo, ASK_AREA_PICK_SAMPLE_EDGE, readNow);
  const key = askAreaPickSampleKey(photo);
  if (picture?.key !== key) picture = { key, pixels: readAskAreaPhoto(photo, ASK_AREA_PICK_SAMPLE_EDGE, readNow).catch(() => null) };
  const mine = picture;
  const pixels = await mine.pixels;
  // What could not be read is asked for again by the next one.
  if (!pixels && picture === mine) picture = null;
  return pixels && isAskAreaPhotoOpen(photo) ? { ...pixels, data: pixels.data.slice() } : null;
}

/** Ask has closed: nothing keeps the picture any longer. */
export function forgetAskAreaPickPhoto(): void { picture = null; }
