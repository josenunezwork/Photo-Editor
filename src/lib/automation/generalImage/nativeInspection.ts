import type { GeneralImageCapture, GeneralImagePixels } from './types';

const captures = new WeakMap<GeneralImagePixels, GeneralImageCapture>();

/** Source identity carries local read authority through controller detachment, never through the wire format. */
export function rememberGeneralImageInspectionCapture(capture: GeneralImageCapture): void {
  captures.set(capture.asset, capture);
}
export function copyGeneralImageInspectionCapture(from: GeneralImagePixels, to: GeneralImagePixels): void {
  const capture = captures.get(from);
  if (capture && from.width === to.width && from.height === to.height && from.rgbaBase64 === to.rgbaBase64) captures.set(to, capture);
}
export function generalImageInspectionCapture(source: GeneralImagePixels): GeneralImageCapture | null {
  return captures.get(source) ?? null;
}
