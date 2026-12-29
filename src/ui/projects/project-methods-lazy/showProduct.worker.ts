import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { outlineAfterTouch, outlineInBox, outlineOfPhoto, withThingAt, type FindObject, type ShownPhoto } from '@/lib/automation/generalImage/shownOutline';
import { thingsLeftOut, type ThingsLeftOut } from '@/lib/automation/generalImage/thingsLeftOut';
import { lookCloser, type CloserLook } from '@/lib/automation/project/jobs/shownOutlinePlaces';
import { outlinePicture } from './outlinePicture';
import type { CutoutPicture, ShowProductReply, ShowProductTask } from './showProductSession';

/** The longer side of the copy that outlines are drawn on; the look lays them on the photo's own edge at full size. */
const EDGE = 1536;
const scope = globalThis as unknown as { onmessage: (event: MessageEvent<ShowProductTask>) => void; postMessage: (reply: ShowProductReply, transfer?: Transferable[]) => void };
const asked = new Map<number, (answer: Awaited<ReturnType<FindObject>> | null) => void>();
let photo = null as ShownPhoto | null;
/** In the second worker only: the photo at full size with the look's background, for the closer look. */
let closer = null as Extract<ShowProductTask, { kind: 'closer' }> | null;
let current = new AbortController();
let count = 0;

async function pictureOf({ mask, places }: Extract<ShowProductTask, { kind: 'picture' }>): Promise<CutoutPicture | null> {
  const small = closer && outlinePicture(closer.copy, mask, closer.background ?? [255, 255, 255], places);
  if (!small) return null;
  const { width, height, rgba } = small.photo, canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  return { blob: await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 }), places: small.places };
}

/** The page holds the finder; it answers with null where it cannot. */
const find: FindObject = async piece => {
  const id = count += 1;
  const answer = await new Promise<Awaited<ReturnType<FindObject>> | null>(resolve => {
    asked.set(id, resolve);
    scope.postMessage({ kind: 'find', id, piece }, [piece.rgba.buffer as ArrayBuffer]);
  });
  if (!answer) throw new Error('The object finder is not on this device.');
  return answer;
};

async function outline(task: Extract<ShowProductTask, { kind: 'whole' | 'box' | 'touch' }>, finder: FindObject | null, signal: AbortSignal): Promise<Uint8Array | null> {
  if (task.kind === 'whole') return finder ? outlineOfPhoto(photo!, finder) : null;
  if (task.kind === 'box') return outlineInBox(photo!, task.box, finder, signal);
  const added = task.leftOut && withThingAt(photo!, task.mask, task.leftOut, task.x, task.y);
  return added || outlineAfterTouch(photo!, task.mask, task.x, task.y, finder, task.box, signal);
}

scope.onmessage = async ({ data }) => {
  if (data.kind === 'found') {
    asked.get(data.id)?.(data.answer);
    asked.delete(data.id);
    return;
  }
  if (data.kind === 'photo') {
    const { width, height, data: rgba } = localMethodWorkingSource(data.photo, EDGE);
    photo = { width, height, rgba };
    // The photo itself goes back, for the closer look; a small photo is its own copy, which stays here.
    const full = rgba === data.photo.rgba ? { width, height, rgba: rgba.slice() } : data.photo;
    scope.postMessage({ kind: 'photo', photo, full }, [full.rgba.buffer as ArrayBuffer]);
    return;
  }
  if (data.kind === 'closer') { closer = data; return; }
  if (data.kind === 'look') {
    let look: CloserLook | null = null;
    try { look = lookCloser(closer!.full, closer!.copy, { ...closer!.copy, alpha: data.mask }, closer!.background); } catch { /* No marks; the look's own check still speaks. */ }
    scope.postMessage({ kind: 'looked', look });
    return;
  }
  if (data.kind === 'picture') {
    scope.postMessage({ kind: 'pictured', picture: await pictureOf(data).catch(() => null) });
    return;
  }
  // The latest gesture is the one the person means.
  current.abort();
  const { signal } = current = new AbortController();
  let mask: Uint8Array | null = null;
  try {
    mask = await outline(data, data.finder ? find : null, signal).catch(error => {
      if (signal.aborted || !data.finder) throw error;
      return outline(data, null, signal);
    });
  } catch { /* No answer reads as nothing found. */ }
  if (signal.aborted) return;
  scope.postMessage({ kind: 'outline', id: data.id, mask });
  const box = data.kind === 'whole' ? null : data.box;
  let things: ThingsLeftOut | null = null;
  if (mask && box && data.finder) things = await thingsLeftOut(photo!, box, mask, find, signal).catch(() => null);
  if (!signal.aborted) scope.postMessage({ kind: 'left-out', id: data.id, things });
};
