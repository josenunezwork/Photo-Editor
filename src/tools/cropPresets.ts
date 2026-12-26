import type { CropAspectRatioPreset, MarqueeAspectRatioPreset } from '@/model/EditorValueTypes';

export const CROP_PRESETS = [
  { value: 'free', label: 'Free', title: 'Crop: Free', id: 'free' },
  { value: '1:1', label: 'Square', title: 'Crop: Square (1:1)', id: 'square' },
  { value: '4:3', label: '4:3', title: 'Crop: 4:3', id: '4-3' },
  { value: '4:5', label: '4:5', title: 'Crop: 4:5', id: '4-5' },
  { value: '3:2', label: '3:2', title: 'Crop: 3:2', id: '3-2' },
  { value: '18:13', label: '18:13', title: 'Crop: 13 × 18 cm (18:13)', id: '18-13' },
  { value: '16:9', label: '16:9', title: 'Crop: 16:9', id: '16-9' },
  { value: '9:16', label: '9:16', title: 'Crop: 9:16', id: '9-16' },
  { value: 'original', label: 'Original', title: 'Crop: Original Ratio', id: 'original' },
] as const satisfies readonly { value: CropAspectRatioPreset; label: string; title: string; id: string }[];

export const MARQUEE_RATIO_PRESETS = (['free', '1:1', '4:3', '3:4', '3:2', '2:3', '4:5', '16:9', '9:16'] as const satisfies readonly MarqueeAspectRatioPreset[])
  .map((value) => ({ value, label: value === 'free' ? 'Free' : value === '1:1' ? 'Square' : value }));

export const STRAIGHTEN_TOOL_COMMAND_TITLE = 'Straighten';

export function cropAspectRatioValue(preset: CropAspectRatioPreset, document: { width: number; height: number } | null): number | null {
  if (preset === 'free') return null;
  if (preset === 'original') return document ? document.width / document.height : null;
  const [width, height] = preset.split(':').map(Number);
  return width / height;
}

export function centeredCropRect(preset: CropAspectRatioPreset, document: { width: number; height: number }) {
  return centeredRectForRatio(cropAspectRatioValue(preset, document), document);
}

/** The largest rectangle of `ratio` centred in the document; `null` means the document's own ratio. */
export function centeredRectForRatio(ratio: number | null, document: { width: number; height: number }) {
  ratio ??= document.width / document.height;
  const w = Math.min(document.width, document.height * ratio);
  const h = Math.min(document.height, document.width / ratio);
  return { x: (document.width - w) / 2, y: (document.height - h) / 2, w, h };
}
