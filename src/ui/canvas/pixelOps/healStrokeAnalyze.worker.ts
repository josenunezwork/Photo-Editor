import { findFold } from '@/tools/paint/healShade';
import { findStain } from '@/tools/paint/healStain';

export interface HealStrokeAnalyzeRequest {
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
  readonly way: readonly { readonly x: number; readonly y: number }[];
  readonly radius: number;
}

export interface HealStrokeAnalyzeResult {
  readonly stain: ReturnType<typeof findStain>;
  readonly fold: ReturnType<typeof findFold>;
}

export type HealStrokeAnalyzeResponse =
  | { readonly kind: 'analyzed'; readonly result: HealStrokeAnalyzeResult }
  | { readonly kind: 'failed' };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<HealStrokeAnalyzeRequest>) => void) | null;
  postMessage: (message: HealStrokeAnalyzeResponse, transfer?: Transferable[]) => void;
};

scope.onmessage = (event) => {
  const { width, height, pixels, way, radius } = event.data;
  try {
    const photo = { width, height, data: new Uint8Array(pixels) };
    // First: the dark rim of a stain is a line too, and filled by itself it would leave the rest of the stain.
    const stain = findStain(photo, way, radius);
    const fold = stain ? null : findFold(photo, way, radius);
    const transfer: Transferable[] = [];
    if (stain?.data.buffer instanceof ArrayBuffer) transfer.push(stain.data.buffer);
    if (fold?.line.cover.buffer instanceof ArrayBuffer) transfer.push(fold.line.cover.buffer);
    if (fold?.evened?.data.buffer instanceof ArrayBuffer) transfer.push(fold.evened.data.buffer);
    scope.postMessage({ kind: 'analyzed', result: { stain, fold } }, transfer);
  } catch {
    scope.postMessage({ kind: 'failed' });
  }
};
