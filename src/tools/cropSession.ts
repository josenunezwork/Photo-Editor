import { create } from 'zustand';
import { clampNumber } from '@/lib/mathUtils';
import type { RectShape } from '@/lib/rect';
import type { CropAspectRatioPreset } from '@/model/EditorValueTypes';
import { centeredRectForRatio, cropAspectRatioValue } from './cropPresets';

/** The guide lines drawn over an open crop box. */
export type CropOverlay = 'diagonal' | 'golden' | 'grid' | 'none' | 'thirds';

export const useCropSession = create<{
  custom: boolean; width: number; height: number; flipped: boolean; constrain: boolean; overlay: CropOverlay;
}>(() => ({ custom: false, width: 3, height: 2, flipped: false, constrain: true, overlay: 'thirds' }));

export function sessionCropRatio(preset: CropAspectRatioPreset, document: { width: number; height: number } | null): number | null {
  const session = useCropSession.getState();
  const ratio = session.custom ? session.width / session.height : cropAspectRatioValue(preset, document);
  return ratio && session.flipped ? 1 / ratio : ratio;
}

/** The ratio the box is locked to, the way round it is now ("5:4"), or null in Free. */
export function lockedCropRatioName(
  session: { custom: boolean; width: number; height: number; flipped: boolean }, preset: CropAspectRatioPreset,
): string | null {
  if (!session.custom && preset === 'free') return null;
  if (!session.custom && preset === 'original') return session.flipped ? 'the original ratio, turned' : 'the original ratio';
  const sides = session.custom ? [session.width, session.height].map(side => String(Math.round(side * 100) / 100)) : preset.split(':');
  return (session.flipped ? sides.reverse() : sides).join(':');
}

export function sessionCropRect(preset: CropAspectRatioPreset, document: { width: number; height: number }) {
  return centeredRectForRatio(sessionCropRatio(preset, document), document);
}

/**
 * The box after its ratio changes: the same middle and the same share of the photo, moved in where it would stick out.
 * The share is measured against the largest box of each ratio, so trying several ratios and coming back never shrinks it.
 * Free (`null`) only lets go of the ratio, so the box stays as it is.
 */
export function refitCropRect(rect: RectShape, ratio: number | null, document: { width: number; height: number }): RectShape {
  if (ratio === null) return { ...rect };
  const share = Math.min(1, rect.w / centeredRectForRatio(rect.w / rect.h, document).w);
  const largest = centeredRectForRatio(ratio, document);
  const w = largest.w * share, h = largest.h * share;
  const x = clampNumber(rect.x + (rect.w - w) / 2, 0, document.width - w);
  const y = clampNumber(rect.y + (rect.h - h) / 2, 0, document.height - h);
  // Rounding must not leave the far side a fraction outside: the entry refuses a box that is.
  return { x, y, w: Math.min(w, document.width - x), h: Math.min(h, document.height - y) };
}
