import { buildColoringPage } from './coloringPageVector';
import type { ColoringPageOptions, ColoringPageResult, ColoringPageSubjectGuide } from './coloringPageTypes';

export interface ColoringPageWorkerRequest {
  readonly id: number; readonly photoKey: string; readonly rgba?: Uint8Array;
  readonly width: number; readonly height: number; readonly guide: ColoringPageSubjectGuide | null; readonly options: ColoringPageOptions;
}
export type ColoringPageWorkerResponse =
  | { readonly id: number; readonly kind: 'progress'; readonly progress: number }
  | { readonly id: number; readonly kind: 'result'; readonly result: ColoringPageResult }
  | { readonly id: number; readonly kind: 'error'; readonly message: string };

let cachedKey = ''; let cachedRgba: Uint8Array | null = null;
self.onmessage = ({ data }: MessageEvent<ColoringPageWorkerRequest>) => {
  try {
    if (data.rgba) { cachedKey = data.photoKey; cachedRgba = data.rgba; }
    if (!cachedRgba || cachedKey !== data.photoKey) throw new Error('Photo missing in worker.');
    const result = buildColoringPage(cachedRgba, data.width, data.height, data.options, data.guide, {
      onProgress: (progress) => self.postMessage({ id: data.id, kind: 'progress', progress } satisfies ColoringPageWorkerResponse),
    }, `${data.photoKey}|${data.guide ? 'g' : 'n'}`);
    const transfer = result.referenceImage?.rgba.buffer instanceof ArrayBuffer ? [result.referenceImage.rgba.buffer] : [];
    self.postMessage({ id: data.id, kind: 'result', result } satisfies ColoringPageWorkerResponse, { transfer });
  } catch (e) { self.postMessage({ id: data.id, kind: 'error', message: e instanceof Error ? e.message : 'Could not build the coloring page.' } satisfies ColoringPageWorkerResponse); }
};
