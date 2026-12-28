import type { AutoEnhanceCommandLabel } from '@/lib/autoEnhance';
import type { Layer } from '@/model/Layer';

export const AUTO_ENHANCE_COMMAND_LABELS = [
  'Auto Levels',
  'Auto Color',
  'Auto Contrast',
  'Auto White Balance',
] as const satisfies readonly AutoEnhanceCommandLabel[];

export type { AutoEnhanceCommandLabel };
export type AutoEnhanceHistogramRefusalReason = 'unavailable' | 'empty';

/** The photo is neutral already, or shows no gray to go by. */
export const NO_COLOR_CAST_FOUND = 'Auto White Balance found no color cast it is sure of, so nothing changed. '
  + 'Add White Balance in Adjust (or Filter ▸ Color) and click something gray or white with its picker.';

/** Auto Color found no light or color fault to correct. */
export const PHOTO_ALREADY_BALANCED = 'This photo already looks balanced, so nothing changed.';

export const HISTOGRAM_COPY = {
  title: 'Histogram',
  needsLayer: 'Select a layer to inspect its histogram',
} as const;

export interface HistogramUnavailableCopy {
  message: string;
  summary: string;
}

export const ADJUSTMENT_HISTOGRAM_UNAVAILABLE_COPY: HistogramUnavailableCopy = Object.freeze({
  summary: 'Unavailable for adjustment layer',
  message: 'Adjustment layers change the pixels beneath them but do not own pixels to sample. Select a layer with its own pixels to inspect its tones.',
});

export const GROUP_HISTOGRAM_UNAVAILABLE_COPY: HistogramUnavailableCopy = Object.freeze({
  summary: 'Unavailable for group',
  message: 'Groups combine multiple sources and do not expose a single histogram here. Select a layer with its own pixels to inspect its tones.',
});

export const EMPTY_HISTOGRAM_COPY: HistogramUnavailableCopy = Object.freeze({
  summary: 'No visible samples',
  message: 'This layer has no visible pixels to sample.',
});

export function histogramUnavailableCopy(
  layerType: Layer['type'],
  sampleCount: number | null,
): HistogramUnavailableCopy | null {
  if (layerType === 'adjustment') return ADJUSTMENT_HISTOGRAM_UNAVAILABLE_COPY;
  if (layerType === 'group') return GROUP_HISTOGRAM_UNAVAILABLE_COPY;
  return sampleCount === 0 ? EMPTY_HISTOGRAM_COPY : null;
}

export function autoEnhanceHistogramRefusalMessage(
  command: AutoEnhanceCommandLabel,
  layerType: Layer['type'],
  reason: AutoEnhanceHistogramRefusalReason,
): string {
  if (reason === 'empty') {
    return command + ' was not applied because nothing on this layer is visible. Select another layer and try again.';
  }

  if (layerType === 'adjustment') {
    return command + ' was not applied because an adjustment layer has no pixels of its own. Select a photo layer and try again.';
  }

  if (layerType === 'group') {
    return command + ' was not applied because a group has no pixels of its own. Select a layer inside it and try again.';
  }

  return command + ' was not applied because this layer’s tones could not be read yet. Try again in a moment.';
}
