/** Cuts out and measures one photo of a set away from the window. Page side: `knowCutAside.ts`. */
import { ObjectSegmentationPort } from '@/lib/segmentation/objectSegmentationPort';

import { coverAt } from './coverAt';
import { knowCut } from './knowCut';
import type { FromKnowWorker, SamCall, ToKnowWorker } from './knowCutCalls';
import type { CutHands } from './productCut';

/** The worker scope's `postMessage(message, transfer)`, typed through `Worker` because the project compiles with DOM types. */
const scope = self as unknown as Worker, tell = (said: FromKnowWorker): void => { scope.postMessage(said); };
const open = new Map<number, { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }>(), never = new AbortController().signal;
let calls = 0;
const back = (what: SamCall) => (...given: readonly unknown[]): Promise<unknown> => new Promise((resolve, reject) => {
  open.set(calls += 1, { resolve, reject });
  // The last one is the signal: the page has its own.
  tell({ call: calls, what, given: given.slice(0, -1) });
});

self.onmessage = ({ data }: MessageEvent<ToKnowWorker>) => {
  if ('answers' in data) {
    const one = open.get(data.answers);
    open.delete(data.answers);
    if ('why' in data) one?.reject(new Error(data.why)); else one?.resolve(data.value);
    return;
  }
  const { ask, finder, hasSam, photo } = data.start, model = new ObjectSegmentationPort(finder).model();
  const hands: CutHands = {
    cover: async ({ data: pixels, height, width }) => coverAt(await model.segmentObject({ width, height, rgba: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength) }), { width, height }),
    ...(hasSam ? { sam: { byName: back('byName'), inBox: back('inBox') } as unknown as NonNullable<CutHands['sam']> } : {}),
  };
  void knowCut(photo, ask, hands, never).then((kept) => { tell({ kept }); }, (error: unknown) => { tell({ why: error instanceof Error ? error.message : String(error) }); });
};
