/**
 * The paid "print this graphic here" call on Nano Banana 3's tagged mask (route: `graphicPrintRoute.ts`).
 *
 * A request is a graphic print when it is crop-only, typed `add-integrate`, and carries exactly one approved reference
 * (the person's graphic, already ticked for sending) plus a soft zone whose core is the on-device placement's ink. Its
 * mask is the outline the route planned (ink grown by a small margin) and is sent exactly as given: no shadow growth and
 * no boundary band, because a wider mask lets the model choose its own size (measured live: 7 to 30% larger).
 *
 * Wire order is the one the route was measured with: tagged base, tagged mask, the untagged graphic, then the text.
 * The reply enters the photo only inside the mask; a reply that drew ink outside the outline is refused after the call
 * (it is still charged), and the fidelity judgement happens on the device, where the on-device placement lives.
 */
import { Buffer } from 'node:buffer';
import { GRAPHIC_PRINT_ROUTE, inkOutsideMask } from '@/lib/automation/generalImage/graphicPrintRoute';
import { isGraphicPrintServiceShape } from '@/lib/automation/generalImage/graphicPrintServiceShape';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels, GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

export function isGeminiGraphicPrintRequest(request: GeneralImageServiceRequest): boolean {
  return isGraphicPrintServiceShape(request);
}

export function geminiGraphicReferenceTokens(width: number, height: number): number {
  return 2 * Math.ceil(width / 768) * Math.ceil(height / 768) * 258;
}

export function geminiGraphicReferencePng(asset: GeneralImagePixels): string | null {
  const rgba = decodeGeneralImagePixels(asset);
  if (!rgba) return null;
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(rgba[i + c]! * a + 255 * (1 - a));
    rgba[i + 3] = 255;
  }
  const png = Buffer.from(encodeRgba8Png({ width: asset.width, height: asset.height, data: rgba })).toString('base64');
  rgba.fill(0);
  return png;
}

export function geminiGraphicMaskPlane(mask: Uint8Array, width: number, height: number): { rgba: Uint8Array; editablePixels: number } {
  const pixels = width * height;
  if (mask.length !== pixels * 4) throw new Error('Graphic print mask dimensions are invalid.');
  const rgba = new Uint8Array(pixels * 4);
  let editablePixels = 0;
  for (let i = 0; i < pixels; i++) {
    const on = mask[i * 4 + 3]! > 0 ? 255 : 0;
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = on;
    rgba[i * 4 + 3] = 255;
    if (on) editablePixels++;
  }
  return { rgba, editablePixels };
}

export interface GeminiGraphicPrintPart {
  readonly type: string;
  readonly text?: string;
  readonly mime_type?: string;
  readonly data?: string;
  readonly annotations?: readonly Readonly<{ type: 'image_metadata'; reference_type: 'base_image' | 'mask' }>[];
}

export function geminiGraphicPrintInput(options: {
  readonly basePngBase64: string;
  readonly maskPngBase64: string;
  readonly graphicPngBase64: string;
  readonly prompt: string;
}): GeminiGraphicPrintPart[] {
  return [
    { type: 'image', mime_type: 'image/png', data: options.basePngBase64, annotations: [{ type: 'image_metadata', reference_type: 'base_image' }] },
    { type: 'image', mime_type: 'image/png', data: options.maskPngBase64, annotations: [{ type: 'image_metadata', reference_type: 'mask' }] },
    { type: 'image', mime_type: 'image/png', data: options.graphicPngBase64 },
    { type: 'text', text: options.prompt },
  ];
}

export interface GeminiGraphicPrintComposition {
  readonly outsideInk: number;
  readonly spilled: boolean;
  readonly window: Uint8Array | null;
  readonly writtenPixels: number;
}

export function composeGeminiGraphicPrint(input: {
  readonly source: Uint8Array;
  readonly reply: Uint8Array;
  readonly mask: Uint8Array;
  readonly ink: Uint8Array;
  readonly width: number;
  readonly height: number;
}): GeminiGraphicPrintComposition {
  const { source, reply, mask, ink, width, height } = input;
  const pixels = width * height;
  if (source.length !== pixels * 4 || reply.length !== pixels * 4 || mask.length !== pixels * 4 || ink.length !== pixels) {
    throw new Error('Graphic print planes do not match the window.');
  }
  const editable = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) if (mask[i * 4 + 3]! > 0) editable[i] = 255;
  const inkPlane = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) if (ink[i]) inkPlane[i] = 255;
  const outsideInk = inkOutsideMask({ width, height, data: source }, { width, height, data: reply }, editable, inkPlane);
  if (outsideInk > GRAPHIC_PRINT_ROUTE.maxOutsideInk) return { outsideInk, spilled: true, window: null, writtenPixels: 0 };
  const window = new Uint8Array(source);
  let writtenPixels = 0;
  for (let i = 0; i < pixels; i++) {
    if (!editable[i]) continue;
    const o = i * 4;
    window[o] = reply[o]!; window[o + 1] = reply[o + 1]!; window[o + 2] = reply[o + 2]!;
    writtenPixels++;
  }
  return { outsideInk, spilled: false, window, writtenPixels };
}

export function placeGeminiGraphicWindow(
  source: Uint8Array, sourceWidth: number, window: Uint8Array, rect: Readonly<{ x: number; y: number; width: number; height: number }>,
): Uint8Array {
  const out = new Uint8Array(source);
  for (let row = 0; row < rect.height; row++) {
    out.set(window.subarray(row * rect.width * 4, (row + 1) * rect.width * 4), ((rect.y + row) * sourceWidth + rect.x) * 4);
  }
  return out;
}
