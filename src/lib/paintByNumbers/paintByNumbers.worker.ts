import { buildPaintByNumbers } from './paintByNumbersVector';
import type { PaintByNumbersOptions, PaintByNumbersResult, PaintByNumbersSubjectGuide } from './paintByNumbersTypes';

export interface PaintByNumbersWorkerRequest {
  readonly id: number; readonly photoKey: string; readonly rgba?: Uint8Array;
  readonly width: number; readonly height: number; readonly guide: PaintByNumbersSubjectGuide | null; readonly options: PaintByNumbersOptions;
}
export type PaintByNumbersWorkerResponse =
  | { readonly id: number; readonly kind: 'progress'; readonly progress: number }
  | { readonly id: number; readonly kind: 'result'; readonly result: PaintByNumbersResult }
  | { readonly id: number; readonly kind: 'error'; readonly message: string };

let cachedKey = ''; let cachedRgba: Uint8Array | null = null;
self.onmessage = ({ data }: MessageEvent<PaintByNumbersWorkerRequest>) => {
  try {
    if (data.rgba) { cachedKey = data.photoKey; cachedRgba = data.rgba; }
    if (!cachedRgba || cachedKey !== data.photoKey) throw new Error('Photo missing in worker.');
    const result = buildPaintByNumbers(cachedRgba, data.width, data.height, data.options, data.guide, {
      onProgress: (progress) => self.postMessage({ id: data.id, kind: 'progress', progress } satisfies PaintByNumbersWorkerResponse),
    });
    const transfer = result.referenceImage?.rgba.buffer instanceof ArrayBuffer ? [result.referenceImage.rgba.buffer] : [];
    self.postMessage({ id: data.id, kind: 'result', result } satisfies PaintByNumbersWorkerResponse, { transfer });
  } catch (e) { self.postMessage({ id: data.id, kind: 'error', message: e instanceof Error ? e.message : 'Could not build the page.' } satisfies PaintByNumbersWorkerResponse); }
};
