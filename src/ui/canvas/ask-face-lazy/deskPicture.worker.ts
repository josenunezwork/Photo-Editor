/** Unpacks a picture of the desk and holds it against the photo beside the window: at 50 megapixels that takes a second. */
import { onPhoto, readTaken, type DeskPicture, type DeskPixels, type DeskTaken } from './deskPicture';

export interface PictureAsked { readonly taken: DeskTaken; readonly was: DeskPixels | null }
export type PictureSaid = { readonly picture: DeskPicture } | { readonly picture: null };
const scope = self as unknown as { onmessage: ((event: MessageEvent<PictureAsked>) => void) | null; postMessage: (said: PictureSaid, transfer?: Transferable[]) => void };

scope.onmessage = ({ data: { taken, was } }) => {
  void readTaken(taken).then((made) => onPhoto(made, was)).then(
    (picture) => { scope.postMessage({ picture }, picture.is === 'same' ? [] : [picture.picture.data.buffer]); },
    () => { scope.postMessage({ picture: null }); },
  );
};
