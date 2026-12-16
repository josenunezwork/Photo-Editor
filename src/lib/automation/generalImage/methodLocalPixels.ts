import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { LayoutTransform } from '@/lib/marketplace/layout';
import type { SubjectBackgroundFillOptions } from '@/lib/selection/subjectBackgroundFill';
import { askSetBackgroundRgb, askSetCanFrame, askSetFrameLayout } from './methodLocalFraming';

/**
 * How every Look reads a product's body, in the preview and in the editable pixels made at Keep. The two must agree, so
 * both take it from here: only a gap shows the new background, never a plate, a label or a pale body.
 */
export const LOCAL_METHOD_PIXEL_OPTIONS = { glassBodyOnlyWhenRecognised: true } as const;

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
