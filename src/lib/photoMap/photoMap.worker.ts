/** Makes the map of a photo, and selects by it, beside the page: both read every pixel. Client: `photoMapWork.ts`. */
import { numberedPicture } from './numberedPicture';
import type { PartNode } from './partExpression';
import { factLine, partFacts } from './partFacts';
import { partsOfPhoto, type MapPicture, type PartMap } from './partsOfPhoto';
import { onMap, selectParts, type SelectedParts } from './selectParts';

export type PhotoMapJob =
  /** `known`: the numbers of an earlier look, which stay. `picture` has the size the map has. `scale`: photo pixels for each of its pixels. */
  | Readonly<{ kind: 'map'; picture: MapPicture; known: PartMap | null; things: readonly Uint8Array[]; scale: number; shown: MapPicture | null }>
  | Readonly<{ kind: 'select'; photo: MapPicture; map: PartMap; node: PartNode; shown: MapPicture | null }>;
export interface PhotoMapAnswer { readonly map: PartMap; readonly lines: readonly string[]; readonly numbered: Uint8ClampedArray<ArrayBuffer> | null }
export type PhotoMapReply = Readonly<{ map?: PhotoMapAnswer; selected?: SelectedParts | null; picture?: Uint8ClampedArray<ArrayBuffer> | null }>;

const scope = self as unknown as Worker;

self.onmessage = ({ data: job }: MessageEvent<PhotoMapJob>) => {
  if (job.kind === 'select') {
    const selected = selectParts(job.node, job.photo, job.map), picture = selected && job.shown && numberedPicture(job.shown, job.map, onMap(selected.mask, job.photo, job.map));
    scope.postMessage({ selected, picture } satisfies PhotoMapReply, selected ? [selected.mask.buffer] : []);
    return;
  }
  const map = job.known ?? partsOfPhoto(job.picture, job.things);
  scope.postMessage({ map: { map, lines: partFacts(map, job.picture, job.scale).map(factLine), numbered: job.shown && numberedPicture(job.shown, map) } } satisfies PhotoMapReply);
};
