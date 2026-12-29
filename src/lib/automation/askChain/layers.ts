/** The finished picture as layers for the open document: the photo stays as it is, and what was made lies over it under its own name. */
import { flat, whole } from './picture';
import { crossed, refused, type Crossed, type Picture, type Piece, type Pixels, type Size } from './types';

export interface ChainLayers {
  readonly layers: readonly { readonly kind: 'layer'; readonly name: string; readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly opacity: number; readonly blendMode: string; readonly bytes: Uint8Array }[];
  /** When the picture has another size, or no longer has the photo as its ground. */
  readonly frame: Size | null;
  readonly hidesPhoto: boolean;
}

/** An image model made these: whoever sells the thing must be able to see that. */
const named = ({ name, origin }: Piece): string => (origin === 'painted' ? `${name} (painted)` : name);

/** `photo`: the open document as it looked when the job began. */
export function layersOf(picture: Picture, photo: Pixels): Crossed<ChainLayers> {
  const { height, stack, width } = picture, [ground] = stack, area = ground?.source?.box, all = whole(photo);
  const isOver = width === photo.width && height === photo.height && ground?.origin === 'photo' && ground.left === 0 && ground.top === 0 && ground.source?.scale === 1
    && area?.left === 0 && area.top === 0 && area.right === all.right && area.bottom === all.bottom && ground.pixels.data.every((value, at) => value === photo.data[at]);
  const mine = isOver ? stack.slice(1) : stack;
  if (!mine.length) return refused('picture to layers', 'Nothing was made.');
  if (mine.some(({ pixels }) => pixels.data.length !== pixels.width * pixels.height * 4)) return refused('picture to layers', 'A layer has fewer or more pixels than it says.');
  return crossed({
    frame: width === photo.width && height === photo.height ? null : { width, height }, hidesPhoto: !isOver,
    layers: mine.map((piece) => ({ kind: 'layer', name: named(piece), left: piece.left, top: piece.top, width: piece.pixels.width, height: piece.pixels.height, opacity: 1, blendMode: 'normal', bytes: new Uint8Array(piece.pixels.data) })),
  });
}

/** Whether the document looks like what was judged. `shown` is read back from the editor. */
export function looksAs(picture: Picture, shown: Pixels, most = 2): Crossed<true> {
  const meant = flat(picture);
  if (shown.width !== meant.width || shown.height !== meant.height) return refused('layers to document', 'The picture in the editor has another size than the one that was judged.');
  let off = 0;
  for (let at = 0; at < meant.data.length; at += 1) if (meant.data[at | 3]! > 0 && Math.abs(meant.data[at]! - shown.data[at]!) > most) off += 1;
  return off ? refused('layers to document', `The picture in the editor differs from the one that was judged at ${off.toString()} places.`) : crossed(true);
}
