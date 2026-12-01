import type { Layer } from '@/model/Layer';

export const AUTO_ENHANCE_COMMAND_LABELS = [
  'Auto Levels',
  'Auto Color',
  'Auto Contrast',
  'Auto White Balance',
] as const;

export type AutoEnhanceCommandLabel = (typeof AUTO_ENHANCE_COMMAND_LABELS)[number];
export type AutoEnhanceHistogramRefusalReason = 'unavailable' | 'empty';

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
    return command + ' was not applied because this layer has no visible pixels to analyze. Add visible pixels or select another layer and try again.';
  }

  if (layerType === 'adjustment') {
    return command + ' was not applied because adjustment layers do not own pixels to sample. Select a layer with its own pixels and try again.';
  }

  if (layerType === 'group') {
    return command + ' was not applied because groups do not expose a single pixel source. Select a layer with its own pixels and try again.';
  }

  return command + ' was not applied because the layer histogram is unavailable. Wait for the canvas to finish rendering, then try again.';
}
