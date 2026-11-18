import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { SubjectBackgroundFillOptions } from '@/lib/selection/subjectBackgroundFill';
import type { ToneCorrection } from '@/lib/marketplace/toneMatch';
import { askSetBackgroundRgb, askSetCanFrame, askSetFrameLayout } from './methodLocalFraming';

/** Pixel adapter shared by preview, full-size Keep and local methods; it never edits a document. */
export async function renderLocalBackground(input: Omit<SubjectBackgroundFillOptions, 'background' | 'shadow'> & {
  readonly fill: AskSetBackgroundFillIntent;
  readonly hasFace: boolean;
  readonly sourceBorderContact: number;
  readonly matteConfidence: 'high' | 'low' | 'none';
  readonly backgroundSample?: { width: number; height: number; rgba: Uint8Array };
  readonly targetSize?: { width: number; height: number };
  readonly retainedBackgroundTone?: ToneCorrection | null;
}) {
  const { decontaminateSubjectForeground, frameSubjectOnBackground, replaceSubjectBackground } = await import('@/lib/selection/subjectBackgroundFill');
  const { fill, hasFace, sourceBorderContact, matteConfidence, backgroundSample, targetSize, retainedBackgroundTone, ...pixels } = input;
  const sample = backgroundSample ?? pixels;
  let background = askSetBackgroundRgb(fill, sample.width, sample.height, sample.rgba, pixels.sweep ?? null);
  if (fill.preserveBackground && retainedBackgroundTone) {
    const { buildToneChannelLuts } = await import('@/lib/marketplace/toneMatch');
    const [red, green, blue] = buildToneChannelLuts(retainedBackgroundTone);
    background = [red[background[0]]!, green[background[1]]!, blue[background[2]]!];
  }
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
      return frameSubjectOnBackground({ ...options, ...layout, ...(targetSize ? { targetSize } : {}) });
    } catch (error) {
      if (fill.frameToShorterSide || fill.frameShape || fill.preserveBackground || targetSize) throw error;
    }
  }
  return replaceSubjectBackground(options);
}
