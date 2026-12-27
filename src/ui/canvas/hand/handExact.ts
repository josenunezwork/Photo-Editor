import { runExact, type ExactAsk, type ExactTools } from '@/lib/hand/exactRun';
import type { HandAnswer } from '@/lib/hand/play';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { fillSpecks, searchForSpecks } from '@/ui/canvas/find-specks-lazy/speckWorkerHost';
import { mendNamedFoldsInWorker } from '@/ui/canvas/restore-old-photo-lazy/restoreWorkerHost';
import { findSkin } from '@/ui/canvas/smooth-skin-lazy/findSkin';
import { findSpots, maskOfSpot, readMarks } from '@/ui/canvas/touch-up-portrait-lazy/portraitSpots';
import { lookAtSkin } from '@/ui/canvas/touch-up-portrait-lazy/portraitTones';

/** The size at which Touch Up Portrait looks for skin, along the photo's long side. */
const SKIN_EDGE = 1600;
let looks = 0;

/** The app's exact tools beside the page: each search and each repair in the worker that its own window uses. */
const tools: ExactTools = {
  findSpecks: async ({ width, height, data }, signal) => (await searchForSpecks(width, height, data.slice().buffer as ArrayBuffer, signal))?.finds ?? null,
  fillSpecks: (jobs, finds, signal) => fillSpecks(jobs, finds, signal),
  mendFolds: ({ width, height, data }, box, signal) => mendNamedFoldsInWorker({ kind: 'named-folds', width, height, pixels: data.slice().buffer as ArrayBuffer, box }, signal),
  async findSkinSpots({ width, height, data }, signal) {
    const pixels = { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, small = downsamplePixelBuffer(pixels, SKIN_EDGE);
    looks += 1;
    // The model that knows people comes with the app; without a connection it may not be here yet.
    const skin = await findSkin({ width: small.width, height: small.height, data: new Uint8Array(small.data) }, { id: 'hand', revision: looks }, signal).catch(() => 'missing' as const);
    if (signal.aborted) return null;
    if (skin === 'missing') return 'missing';
    const seen = skin && lookAtSkin(pixels, { ...skin, width: small.width, height: small.height });
    return seen ? findSpots(readMarks(seen)).map((spot) => maskOfSpot(spot, width, height)) : [];
  },
};

export const runExactHere = (ask: ExactAsk, signal: AbortSignal): Promise<HandAnswer> => runExact(ask, tools, signal);
