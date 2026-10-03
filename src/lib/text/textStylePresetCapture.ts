import type { TextContent } from '@/model/Layer';
import { parseTextStylePatch, type TextStylePreset } from './textStylePresets';

/** The parser detaches exactly the ten native typography fields, excluding content and spans. */
export function detachTextStylePreset(preset: TextStylePreset): TextStylePreset | null {
  if (typeof preset.id !== 'string' || typeof preset.label !== 'string') return null;
  const patch = parseTextStylePatch(preset.patch);
  return patch ? { id: preset.id, label: preset.label, patch } : null;
}

export function captureTextStylePreset(text: TextContent): TextStylePreset['patch'] | null {
  return parseTextStylePatch(text);
}
