import { normalizeHexColor } from '@/lib/color/color';
import {
  MAX_PINNED_COLOR_SAMPLERS,
  type ColorSamplerDocumentContext,
  type ColorSamplerReadout,
  type PinnedColorSampler,
} from '@/lib/color/colorSamplers';

export type ComparisonRole = 'text' | 'background';

export interface CapturedComparisonColor extends Readonly<ColorSamplerReadout>, Readonly<ColorSamplerDocumentContext> {
  readonly name: string;
  readonly origin: 'last-pick' | 'pinned';
  readonly capturedAt: number | null;
  readonly updatedAt: number | null;
}

export type CapturedComparisonPair = Readonly<Record<ComparisonRole, CapturedComparisonColor | null>>;

function capped(value: string | null | undefined, length: number): string | null {
  return value?.trim().slice(0, length) || null;
}

function revision(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

/** Copy only sampler-capped scalars; no mutable sampler, document, or pixel resource enters a choice. */
function capture(
  sample: ColorSamplerReadout,
  context: ColorSamplerDocumentContext | null,
  name: string,
  origin: CapturedComparisonColor['origin'],
  capturedAt: number | null = null,
  updatedAt: number | null = null,
): CapturedComparisonColor | null {
  const hex = normalizeHexColor(sample.hex);
  if (!hex || !Number.isFinite(sample.x) || !Number.isFinite(sample.y)
    || (sample.source !== 'merged' && sample.source !== 'layer')
    || (sample.target !== 'foreground' && sample.target !== 'background')
    || (sample.sampleSize !== 1 && sample.sampleSize !== 3 && sample.sampleSize !== 5)) return null;
  return Object.freeze({
    hex,
    name: capped(name, 80) ?? hex.toUpperCase(),
    origin,
    source: sample.source,
    target: sample.target,
    sampleSize: sample.sampleSize,
    x: Math.round(sample.x),
    y: Math.round(sample.y),
    documentId: capped(context?.documentId, 160),
    documentName: capped(context?.documentName, 240),
    documentRevision: revision(context?.documentRevision),
    layerId: sample.source === 'layer' ? capped(context?.layerId, 160) : null,
    layerName: sample.source === 'layer' ? capped(context?.layerName, 240) : null,
    capturedAt: revision(capturedAt),
    updatedAt: revision(updatedAt),
  });
}

export function capturedComparisonOptions(
  latest: ColorSamplerReadout | null,
  context: ColorSamplerDocumentContext | null,
  pins: readonly PinnedColorSampler[],
  latestName: string,
): readonly CapturedComparisonColor[] {
  const options: CapturedComparisonColor[] = [];
  const last = latest ? capture(latest, context, latestName, 'last-pick') : null;
  if (last) options.push(last);
  for (const pin of pins.slice(0, MAX_PINNED_COLOR_SAMPLERS)) {
    const option = capture(pin, pin, pin.name, 'pinned', pin.capturedAt, pin.updatedAt);
    if (option) options.push(option);
  }
  return options;
}

export function copyComparisonCapture(color: CapturedComparisonColor): CapturedComparisonColor {
  return Object.freeze({ ...color });
}
