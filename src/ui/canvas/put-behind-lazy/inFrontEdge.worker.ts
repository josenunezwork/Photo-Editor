import { edgeFromPhoto, type EdgePhoto, type LinearColor } from './inFrontEdge';

/** The outline read anew off the page: at 24 megapixels it takes seconds. One worker answers one request. */
export interface InFrontEdgeRequest {
  readonly mask: Float32Array;
  readonly photo: EdgePhoto;
  readonly letters: LinearColor | null;
  /** Read twice: the second time from the first answer, which leaves less of the old ground between hairs. */
  readonly twice: boolean;
}

self.onmessage = async ({ data: { letters, mask, photo, twice } }: MessageEvent<InFrontEdgeRequest>) => {
  const { signal } = new AbortController();
  const first = twice ? await edgeFromPhoto(mask, photo, null, signal) : mask, edge = await edgeFromPhoto(first, photo, letters, signal);
  self.postMessage(edge, { transfer: [edge.buffer as ArrayBuffer] });
};
