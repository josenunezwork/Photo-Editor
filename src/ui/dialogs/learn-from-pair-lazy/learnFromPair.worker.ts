import type { AdjustmentNodeValue } from '@/lib/automation/generalImage/layerProgramTypes';
import { drawSteps } from '@/lib/automation/generalImage/learnFromPair/fitSteps';
import { learnStepsFromPair, type LearnedFromPair } from '@/lib/automation/generalImage/learnFromPair/learnStepsFromPair';
import { readPairPicture } from '@/lib/automation/generalImage/learnFromPair/readPairPicture';

export interface PairPicture { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray<ArrayBuffer> }
export type PairRequest =
  | { readonly kind: 'read'; readonly photo: Blob | PairPicture }
  | { readonly kind: 'learn'; readonly before: PairPicture; readonly after: PairPicture };
export interface LearnedPair { readonly learned: LearnedFromPair; /** The before with the steps on it. */ readonly drawn: PairPicture | null }
export type PairAnswer = { readonly picture: PairPicture } | { readonly pair: LearnedPair } | { readonly failed: true };

async function read(photo: Blob | PairPicture): Promise<PairPicture> {
  const bitmap = await createImageBitmap(photo instanceof Blob ? photo : new ImageData(photo.data, photo.width, photo.height));
  try { return readPairPicture(bitmap) as PairPicture; } finally { bitmap.close(); }
}

function learn(before: PairPicture, after: PairPicture): LearnedPair {
  const learned = learnStepsFromPair(before, after);
  if (!learned.ok) return { learned, drawn: null };
  const nodes = learned.nodes.map(({ type, params }): AdjustmentNodeValue => ({ type, params: params ?? {} }));
  const { width, height, data } = drawSteps({ width: before.width, height: before.height, data: new Uint8Array(before.data) }, nodes);
  return { learned, drawn: { width, height, data: new Uint8ClampedArray(data) } };
}

self.onmessage = async ({ data: asked }: MessageEvent<PairRequest>) => {
  let answer: PairAnswer;
  try { answer = asked.kind === 'read' ? { picture: await read(asked.photo) } : { pair: learn(asked.before, asked.after) }; } catch { answer = { failed: true }; }
  self.postMessage(answer);
};
