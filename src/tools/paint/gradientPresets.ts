import type { GradientStop } from '@/model/ToolValueTypes';
import type { GradientPreset } from '@/tools/paint/gradient';

export function instantiateGradientPreset(preset: GradientPreset): GradientStop[] {
  return preset.stops.map((stop, index) => ({
    ...stop,
    id: `gradient-${preset.id}-${index.toString()}`,
  }));
}

export const GRADIENT_PRESETS: readonly GradientPreset[] = [
  {
    id: 'sunset',
    label: 'Sunset',
    stops: [
      { offset: 0, color: '#ff3d77', opacity: 1 },
      { offset: 0.48, color: '#ff8a3d', opacity: 1 },
      { offset: 1, color: '#ffd166', opacity: 1 },
    ],
  },
  {
    id: 'ocean',
    label: 'Ocean',
    stops: [
      { offset: 0, color: '#082f49', opacity: 1 },
      { offset: 0.55, color: '#0284c7', opacity: 1 },
      { offset: 1, color: '#67e8f9', opacity: 1 },
    ],
  },
  {
    id: 'spectrum',
    label: 'Spectrum',
    stops: [
      { offset: 0, color: '#ef4444', opacity: 1 },
      { offset: 0.2, color: '#f59e0b', opacity: 1 },
      { offset: 0.4, color: '#eab308', opacity: 1 },
      { offset: 0.6, color: '#22c55e', opacity: 1 },
      { offset: 0.8, color: '#3b82f6', opacity: 1 },
      { offset: 1, color: '#a855f7', opacity: 1 },
    ],
  },
  {
    id: 'fade',
    label: 'Soft fade',
    stops: [
      { offset: 0, color: '#ffffff', opacity: 0 },
      { offset: 0.35, color: '#ffffff', opacity: 0.7 },
      { offset: 1, color: '#ffffff', opacity: 1 },
    ],
  },
] as const;
