import type { AreaEditRect } from './areaEdit';
import type { DirectPicturePart } from './directPicture';
import { growToDirectPictureFrame } from './directPictureFrame';
import { isWholePhotoEngineRegionCoverage } from './editScope';
import type { MarkMeaning } from './newPictureRequest';

/** A new scene takes no mark. */
type Mark = Exclude<MarkMeaning, 'new-scene'>;

/**
 * All the room a mark gets in the part that goes, as a share of the mark's longer side and at least of the photo's: what
 * lies around a thing that goes or changes, or space for a new thing whose size nobody knows yet. Nothing adds to it later.
 */
const ROOM: Readonly<Record<Mark, Readonly<{ share: number; least: number }>>> = Object.freeze({
  'take-out': { share: 0.25, least: 0.025 }, 'this-one': { share: 0.25, least: 0.025 }, 'put-here': { share: 0.5, least: 0.08 }, background: { share: 0.5, least: 0.08 }, limit: { share: 0.25, least: 0 },
});
const LEAST_PIXELS = 64;
/** The change may fill this much of that room; the rim beyond it stays the photo, so the picture meets it inside the part. */
const REACH = 0.75;

/** What "Only this part" sends, and where the picture may change in it. Null `reach`: only inside the mark itself. */
export interface MarkedPart extends DirectPicturePart { readonly reach: AreaEditRect | null }

function boundsOf(mask: Float32Array, { width, height }: DirectPicturePart['photo'], above: number): AreaEditRect | null {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let first = 0, last = width - 1;
    while (first < width && !(mask[row + first]! > above)) first += 1;
    if (first === width) continue;
    while (!(mask[row + last]! > above)) last -= 1;
    if (first < left) left = first;
    if (last > right) right = last;
    if (y < top) top = y;
    bottom = y;
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** `bounds` with `room` on every side, as far as the photo goes. */
function withRoom({ x, y, width, height }: AreaEditRect, room: number, photo: DirectPicturePart['photo']): AreaEditRect {
  const left = Math.max(0, x - room), top = Math.max(0, y - room);
  return { x: left, y: top, width: Math.min(photo.width, x + width + room) - left, height: Math.min(photo.height, y + height + room) - top };
}

/** Whether this box is a part of the photo at all. Nine tenths of it count as the whole, as they do for the planner. */
export function isPartOfPhoto(part: DirectPicturePart | null): part is DirectPicturePart {
  return part !== null && part.box.width > 0 && part.box.height > 0
    && !isWholePhotoEngineRegionCoverage(part.box.width * part.box.height / (part.photo.width * part.photo.height));
}

/** What is marked, and its room. Null: nothing is. */
function markOn(mask: Float32Array, photo: DirectPicturePart['photo'], says: Mark): Readonly<{ bounds: AreaEditRect; room: number }> | null {
  if (mask.length !== photo.width * photo.height) return null;
  // A mark that bounds the change counts down to its softest edge. Around a thing, faint specks far from it do not.
  const bounds = (says === 'limit' ? null : boundsOf(mask, photo, 0.5)) ?? boundsOf(mask, photo, 0), { share, least } = ROOM[says];
  return bounds && { bounds, room: Math.max(LEAST_PIXELS, Math.round(least * Math.max(photo.width, photo.height)), Math.round(share * Math.max(bounds.width, bounds.height))) };
}

/** The place around a mark where a change at it comes. Null: nothing is marked. */
export function roomAroundMark(mask: Float32Array, photo: DirectPicturePart['photo'], says: Mark): AreaEditRect | null {
  const mark = markOn(mask, photo, says);
  return mark && withRoom(mark.bounds, mark.room, photo);
}

/**
 * The part of the photo around a mark. The card draws it, the press sends exactly it, and so nothing else may work it out.
 * One of the service's picture sizes always takes it. Null: nothing is marked, or with its room the mark is nearly the
 * whole photo.
 */
export function markedPartOfPhoto(mask: Float32Array, photo: DirectPicturePart['photo'], says: Mark): MarkedPart | null {
  const mark = markOn(mask, photo, says);
  if (mark === null) return null;
  const { bounds, room } = mark, { width, height } = photo;
  const box = growToDirectPictureFrame(withRoom(bounds, room, photo), photo), part = box && { photo: { width, height }, box };
  return isPartOfPhoto(part) ? { ...part, reach: says === 'limit' ? null : withRoom(bounds, Math.round(room * REACH), photo) } : null;
}

/** The part itself, on the photo's own grid. */
export function partArea({ box, photo }: DirectPicturePart): Float32Array {
  const area = new Float32Array(photo.width * photo.height);
  for (let y = box.y; y < box.y + box.height; y += 1) area.fill(1, y * photo.width + box.x, y * photo.width + box.x + box.width);
  return area;
}

/**
 * The mark on the part's own grid: the marked thing, and a quarter as strong around it everywhere the picture may change.
 * So the engine still finds the thing itself, and knows how far a change at it may run.
 */
export function markInPart({ box, reach, photo }: MarkedPart, mark: Float32Array): Float32Array {
  const cut = new Float32Array(box.width * box.height);
  for (let y = 0; y < box.height; y += 1) {
    const from = (box.y + y) * photo.width + box.x;
    cut.set(mark.subarray(from, from + box.width), y * box.width);
  }
  if (reach === null) return cut;
  const beside = cut.reduce((most, value) => Math.max(most, value), 0) / 4, left = reach.x - box.x, top = reach.y - box.y;
  return cut.map((value, at) => {
    const x = at % box.width - left, y = Math.floor(at / box.width) - top;
    return x >= 0 && y >= 0 && x < reach.width && y < reach.height ? Math.max(value, beside) : 0;
  });
}
