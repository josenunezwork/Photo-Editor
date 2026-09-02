import {
  isOpenBlendIfRange,
  normalizeBlendIfRange,
  type BlendIf,
  type BlendIfChannel,
  type BlendIfRange,
} from '@/model/Layer';

/**
 * Pure presentation helpers for the Blend If inspector section, kept out of the component so the
 * labelling, summary, and stop↔array conversions are unit-testable without React or a DOM — the
 * `sliderMeta` / `dropdownMeta` convention.
 */

export type BlendIfBand = 'thisLayer' | 'underlying';

export const BLEND_IF_BANDS: readonly BlendIfBand[] = ['thisLayer', 'underlying'];

export const BLEND_IF_BAND_LABEL: Record<BlendIfBand, string> = {
  thisLayer: 'This Layer',
  underlying: 'Underlying Layer',
};

export const BLEND_IF_CHANNEL_LABEL: Record<BlendIfChannel, string> = {
  gray: 'Gray',
  red: 'Red',
  green: 'Green',
  blue: 'Blue',
};

/**
 * The four stops in track order. Radix's Slider keeps a multi-thumb value sorted ascending, which
 * is the same invariant the shader depends on, so the array form is the control's native shape.
 */
export function blendIfRangeToStops(range: BlendIfRange): [number, number, number, number] {
  return [range.blackFull, range.blackFade, range.whiteFade, range.whiteFull];
}

export function stopsToBlendIfRange(stops: readonly number[]): BlendIfRange {
  return normalizeBlendIfRange({
    blackFull: stops[0],
    blackFade: stops[1],
    whiteFade: stops[2],
    whiteFull: stops[3],
  });
}

/** Stop names in track order, used for aria labels and the numeric readouts. */
export const BLEND_IF_STOP_LABELS: readonly string[] = [
  'Black start',
  'Black end',
  'White start',
  'White end',
];

export function blendIfStopAriaLabel(band: BlendIfBand, index: number): string {
  return `${BLEND_IF_BAND_LABEL[band]} ${(BLEND_IF_STOP_LABELS[index] ?? 'stop').toLowerCase()}`;
}

/**
 * A stop pair is "split" when its two halves differ — Photoshop's Alt-drag state, which feathers the
 * cut into a ramp instead of an aliased edge.
 */
export function blendIfPairIsSplit(range: BlendIfRange, end: 'black' | 'white'): boolean {
  return end === 'black'
    ? range.blackFull !== range.blackFade
    : range.whiteFade !== range.whiteFull;
}

/**
 * The disclosure summary. Deliberately reports which bands are doing work rather than the raw
 * numbers: the numbers are visible one row down, and "Off" has to read as unambiguously inert.
 */
export function blendIfSummary(blendIf: BlendIf | undefined): string {
  if (!blendIf) {
    return 'Off';
  }

  const active = BLEND_IF_BANDS.filter((band) => !isOpenBlendIfRange(blendIf[band]));

  if (active.length === 0) {
    return 'Off';
  }

  const bands = active.length === BLEND_IF_BANDS.length
    ? 'both bands'
    : BLEND_IF_BAND_LABEL[active[0] as BlendIfBand];

  return `${BLEND_IF_CHANNEL_LABEL[blendIf.channel]} · ${bands}`;
}

/**
 * The track background. The ramp runs black → the tested channel's full value, so the strip shows
 * the quantity the stops are compared against rather than a decorative gradient.
 */
export function blendIfTrackGradient(channel: BlendIfChannel): string {
  const high = channel === 'red'
    ? 'rgb(255 0 0)'
    : channel === 'green'
      ? 'rgb(0 255 0)'
      : channel === 'blue' ? 'rgb(0 0 255)' : 'rgb(255 255 255)';

  return `linear-gradient(to right, rgb(0 0 0), ${high})`;
}

/**
 * One coalesce key per layer, band, and gesture start. Every write inside one drag shares it so the
 * history collapses to a single entry; a new gesture gets a new key and therefore a new entry.
 */
export function blendIfCoalesceKey(layerId: string, band: BlendIfBand, gestureId: number): string {
  return `blend-if:${layerId}:${band}:${gestureId.toString()}`;
}
