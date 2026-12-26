import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { LayoutTransform } from '@/lib/marketplace/layout';
import type { SubjectBackgroundFillOptions } from '@/lib/selection/subjectBackgroundFill';
import { sourceHasTransparentExterior } from './methodLocalSourceAlpha';
import { askSetBackgroundRgb, askSetCanFrame, askSetFrameLayout } from './methodLocalFraming';

type Pixels = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };

/**
 * How every Look reads a product's body, in the preview and in the editable pixels made at Keep. The two must agree, so
 * both take it from here: only a gap shows the new background, never a plate, a label or a pale body.
 */
export const LOCAL_METHOD_PIXEL_OPTIONS = { glassBodyOnlyWhenRecognised: true } as const;

/**
 * Whether the matte is the photo's own transparency (whole parts may be set aside). Its colours are then already free
 * of any backdrop: the unmix every other matte needs would subtract the colour hidden under the clear pixels.
 */
export function isSourceAlphaMatte(rgba: Uint8Array, mask: Uint8Array): boolean {
  if (!sourceHasTransparentExterior(rgba)) return false;
  for (let i = 0; i < mask.length; i++) if (mask[i] !== 0 && mask[i] !== rgba[i * 4 + 3]) return false;
  return true;
}

/**
 * `LOCAL_METHOD_PIXEL_OPTIONS` for one photo and its matte. Every render of a Look's photo, and its Keep, uses these.
 * `outlineFound`: the object model drew the matte (see `SubjectBackgroundFillOptions`).
 */
export function localMethodPixelOptions(rgba: Uint8Array, mask: Uint8Array, outlineFound: boolean) {
  return isSourceAlphaMatte(rgba, mask) ? { ...LOCAL_METHOD_PIXEL_OPTIONS, sourceAlphaCutout: true, sweep: null } as const
    : outlineFound ? { ...LOCAL_METHOD_PIXEL_OPTIONS, outlineFound } : LOCAL_METHOD_PIXEL_OPTIONS;
}

/**
 * The working-size copy of a cutout photo for a reduced draft: `working` averages the clear pixels' hidden colour into
 * the edge, so partly covered cells are averaged again by coverage.
 */
export function cutoutDraftPixels(source: Pixels, mask: Uint8Array, working: { width: number; height: number; data: Uint8Array }): Uint8Array {
  const { width, height } = working, out = working.data.slice();
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * source.height / height), y1 = Math.ceil((y + 1) * source.height / height);
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (out[p + 3] === 0 || out[p + 3] === 255) continue;
      const x0 = Math.floor(x * source.width / width), x1 = Math.ceil((x + 1) * source.width / width);
      let r = 0, g = 0, b = 0, sum = 0;
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
        const i = sy * source.width + sx, a = mask[i]!;
        r += a * source.rgba[i * 4]!; g += a * source.rgba[i * 4 + 1]!; b += a * source.rgba[i * 4 + 2]!; sum += a;
      }
      if (!sum) continue;
      out[p] = Math.round(r / sum); out[p + 1] = Math.round(g / sum); out[p + 2] = Math.round(b / sum);
    }
  }
  return out;
}

/** Pixel adapter shared by preview, full-size Keep and local methods; it never edits a document. */
export async function renderLocalBackground(input: Omit<SubjectBackgroundFillOptions, 'background' | 'shadow'> & {
  readonly fill: AskSetBackgroundFillIntent;
  readonly hasFace: boolean;
  readonly sourceBorderContact: number;
  readonly matteConfidence: 'high' | 'low' | 'none';
  readonly backgroundSample?: { width: number; height: number; rgba: Uint8Array };
  readonly includeResampledSource?: false;
  readonly targetSize?: { width: number; height: number };
  readonly transform?: LayoutTransform;
}) {
  const { decontaminateSubjectForeground, frameSubjectOnBackground, replaceSubjectBackground } = await import('@/lib/selection/subjectBackgroundFill');
  const { fill, hasFace, sourceBorderContact, matteConfidence, backgroundSample, includeResampledSource, targetSize, transform, ...pixels } = input;
  const sample = backgroundSample ?? pixels;
  const background = askSetBackgroundRgb(fill, sample.width, sample.height, sample.rgba, pixels.sweep ?? null);
  if (fill.transparent) {
    const { foreground, alpha } = decontaminateSubjectForeground({ ...pixels, background: [255, 255, 255] });
    const rgba = foreground.slice();
    for (let i = 0; i < alpha.length; i++) rgba[i * 4 + 3] = Math.round(alpha[i]! * 255);
    return { width: pixels.width, height: pixels.height, rgba, alpha };
  }
  const options = { ...pixels, background, shadow: matteConfidence === 'high' ? fill.shadow : 'none' as const };
  if (askSetCanFrame(fill, hasFace, sourceBorderContact)) {
    try {
      const layout = askSetFrameLayout(pixels.width, pixels.height, fill, pixels.subjectAlpha);
      const frame = { ...options, ...layout, ...(targetSize ? { targetSize } : {}), ...(transform ? { transform } : {}) };
      return includeResampledSource === false ? frameSubjectOnBackground(frame, false) : frameSubjectOnBackground(frame);
    } catch (error) {
      if (fill.frameToShorterSide || fill.frameShape || fill.preserveBackground || targetSize || transform) throw error;
    }
  }
  return replaceSubjectBackground(options);
}
