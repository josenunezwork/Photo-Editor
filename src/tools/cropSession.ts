import { create } from 'zustand';
import type { CropAspectRatioPreset } from '@/model/EditorValueTypes';
import { cropAspectRatioValue } from './cropPresets';

export const useCropSession = create<{
  custom: boolean; width: number; height: number; flipped: boolean; constrain: boolean;
}>(() => ({ custom: false, width: 3, height: 2, flipped: false, constrain: true }));

export function sessionCropRatio(preset: CropAspectRatioPreset, document: { width: number; height: number } | null): number | null {
  const session = useCropSession.getState();
  const ratio = session.custom ? session.width / session.height : cropAspectRatioValue(preset, document);
  return ratio && session.flipped ? 1 / ratio : ratio;
}

export function sessionCropRect(preset: CropAspectRatioPreset, document: { width: number; height: number }) {
  const ratio = sessionCropRatio(preset, document) ?? document.width / document.height;
  const w = Math.min(document.width, document.height * ratio);
  const h = Math.min(document.height, document.width / ratio);
  return { x: (document.width - w) / 2, y: (document.height - h) / 2, w, h };
}
