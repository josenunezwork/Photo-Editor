import type { BlendIfBand } from '@/lib/shell/blendIfMeta';
import { BLEND_IF_CHANNELS, OPEN_BLEND_IF_RANGE, type BlendIf, type BlendIfChannel, type BlendIfRange } from '@/model/Layer';
import { BLEND_IF_RANGE_FIELDS } from '@/ui/panels/properties/blendIfReviewOwner';

export type BlendIfFields = Record<keyof BlendIfRange, string>;
export interface BlendIfDraft {
  readonly channel: BlendIfChannel;
  readonly thisLayer: BlendIfFields;
  readonly underlying: BlendIfFields;
}

export function blendIfRangeFields(range: BlendIfRange): BlendIfFields {
  return { blackFull: String(range.blackFull), blackFade: String(range.blackFade), whiteFade: String(range.whiteFade), whiteFull: String(range.whiteFull) };
}

export function blendIfDraft(value: BlendIf): BlendIfDraft {
  return { channel: value.channel, thisLayer: blendIfRangeFields(value.thisLayer), underlying: blendIfRangeFields(value.underlying) };
}

/** Overlong composition text stays in its native input; the bounded model holds an invalid sentinel. */
export function boundedBlendIfText(value: string): string {
  return value.length <= 4 ? value : '?';
}

export function reviewedBlendIfBand(fields: BlendIfFields): BlendIfRange | null {
  const stops = BLEND_IF_RANGE_FIELDS.map((name) => /^\d{1,3}$/.test(fields[name]) ? Number(fields[name]) : NaN);
  if (stops.some((stop, index) => !Number.isInteger(stop) || stop < 0 || stop > 255 || (index > 0 && stop < stops[index - 1]!))) return null;
  return { blackFull: stops[0]!, blackFade: stops[1]!, whiteFade: stops[2]!, whiteFull: stops[3]! };
}

export function reviewedBlendIf(draft: BlendIfDraft): BlendIf | null {
  const thisLayer = reviewedBlendIfBand(draft.thisLayer);
  const underlying = reviewedBlendIfBand(draft.underlying);
  return BLEND_IF_CHANNELS.includes(draft.channel) && thisLayer && underlying ? { channel: draft.channel, thisLayer, underlying } : null;
}

export function resetBlendIfBand(draft: BlendIfDraft, band: BlendIfBand): BlendIfDraft {
  return { ...draft, [band]: blendIfRangeFields(OPEN_BLEND_IF_RANGE) };
}

export function blendIfFieldName(band: BlendIfBand, field: keyof BlendIfRange): string {
  return band + '-' + field;
}
