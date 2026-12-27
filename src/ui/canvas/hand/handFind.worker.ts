import { offerPlaces } from '@/lib/hand/offerPlaces';
import { facePlaces } from '@/lib/hand/placesFace';
import type { OfferedPlace } from '@/lib/hand/placesStain';
import type { HandFindAsk } from './handWorkerProtocol';

/** Looks through the picture of the whole photo for what a wish names. Loaded with the first such wish. */
const scope = self as unknown as { onmessage: ((event: MessageEvent<HandFindAsk>) => void) | null; postMessage: (places: readonly OfferedPlace[] | null) => void };

scope.onmessage = ({ data: { photo, what, faces } }) => {
  void offerPlaces(photo, what, (small) => {
    const kx = small.width / photo.width, ky = small.height / photo.height;
    return Promise.resolve(facePlaces(small, faces.map((face) => ({ ...face, rect: { x: face.rect.x * kx, y: face.rect.y * ky, w: face.rect.w * kx, h: face.rect.h * ky } }))));
  }).then(scope.postMessage, () => scope.postMessage(null));
};
