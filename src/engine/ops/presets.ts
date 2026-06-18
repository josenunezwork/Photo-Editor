import type { AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';

export interface OpPresetNode {
  type: AdjustmentOpType;
  params?: Record<string, AdjustmentParamValue>;
}

export interface OpPreset {
  id: string;
  label: string;
  nodes: OpPresetNode[];
}

/**
 * One-click looks built entirely from the non-destructive op graph. Each preset appends a configured
 * stack of adjustment nodes to the active layer (as a single undoable command).
 */
export const OP_PRESETS: OpPreset[] = [
  {
    id: 'vivid',
    label: 'Vivid',
    nodes: [
      { type: 'vibrance', params: { vibrance: 0.4, saturation: 0.1 } },
      { type: 'brightness-contrast', params: { contrast: 0.12 } },
    ],
  },
  {
    id: 'dramatic',
    label: 'Dramatic',
    nodes: [
      { type: 'brightness-contrast', params: { contrast: 0.22 } },
      { type: 'vibrance', params: { vibrance: 0.25 } },
      { type: 'sharpen', params: { stdDev: 0.9, scale: 0.8, threshold: 0 } },
      { type: 'vignette', params: { amount: -0.4, midpoint: 0.55, roundness: 0.5, feather: 0.5 } },
    ],
  },
  {
    id: 'warm-sunset',
    label: 'Warm Sunset',
    nodes: [
      { type: 'color-temperature', params: { temperature: 0.5, tint: 0.1 } },
      { type: 'vibrance', params: { vibrance: 0.3 } },
      { type: 'vignette', params: { amount: -0.3, feather: 0.6 } },
    ],
  },
  {
    id: 'cool-cinema',
    label: 'Cool Cinematic',
    nodes: [
      {
        type: 'color-balance',
        params: { cyanRed: [-0.15, 0, 0.12], magentaGreen: [0, 0, 0], yellowBlue: [0.2, 0.05, -0.12], preserveLuminosity: true },
      },
      { type: 'vibrance', params: { vibrance: 0.15, saturation: -0.1 } },
      { type: 'vignette', params: { amount: -0.35, feather: 0.5 } },
    ],
  },
  {
    id: 'vintage',
    label: 'Vintage',
    nodes: [
      { type: 'gradient-map', params: { shadow: '#241a14', highlight: '#efe2c0', mix: 0.45 } },
      { type: 'color-temperature', params: { temperature: 0.25 } },
      { type: 'vignette', params: { amount: -0.4, feather: 0.5 } },
      { type: 'noise-rgb', params: { red: 0.05, green: 0.05, blue: 0.05, alpha: 0, gaussian: true } },
    ],
  },
  {
    id: 'matte-fade',
    label: 'Matte Fade',
    nodes: [
      { type: 'brightness-contrast', params: { contrast: -0.12, brightness: 0.05 } },
      { type: 'vibrance', params: { saturation: -0.18 } },
      { type: 'color-temperature', params: { temperature: 0.1, tint: 0.05 } },
    ],
  },
  {
    id: 'bw-film',
    label: 'B&W Film',
    nodes: [
      { type: 'black-white', params: { red: 0.5, yellow: 0.7, green: 0.5, cyan: 0.5, blue: 0.2, magenta: 0.6 } },
      { type: 'brightness-contrast', params: { contrast: 0.18 } },
      { type: 'vignette', params: { amount: -0.45, midpoint: 0.55, feather: 0.5 } },
      { type: 'noise-rgb', params: { red: 0.06, green: 0.06, blue: 0.06, alpha: 0, gaussian: true } },
    ],
  },
  {
    id: 'sepia',
    label: 'Sepia',
    nodes: [
      { type: 'black-white', params: { red: 0.4, yellow: 0.6, green: 0.4, cyan: 0.5, blue: 0.2, magenta: 0.6 } },
      { type: 'photo-filter', params: { color: '#a06a2c', density: 0.55, preserveLuminosity: true } },
    ],
  },
  {
    id: 'dreamy-glow',
    label: 'Dreamy Glow',
    nodes: [
      { type: 'glow', params: { radius: 14, strength: 0.8, threshold: 0.35 } },
      { type: 'vibrance', params: { vibrance: 0.2 } },
    ],
  },
  {
    id: 'cross-process',
    label: 'Cross Process',
    nodes: [
      {
        type: 'color-balance',
        params: { cyanRed: [0.1, 0.05, -0.1], magentaGreen: [-0.05, 0.02, 0.06], yellowBlue: [-0.12, 0, 0.15], preserveLuminosity: true },
      },
      { type: 'vibrance', params: { vibrance: 0.35, saturation: 0.1 } },
      { type: 'brightness-contrast', params: { contrast: 0.15 } },
    ],
  },
  {
    id: 'teal-orange',
    label: 'Teal & Orange',
    nodes: [
      { type: 'split-toning', params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.6 } },
      { type: 'vibrance', params: { vibrance: 0.2 } },
      { type: 'clarity', params: { amount: 0.25, radius: 40 } },
      { type: 'vignette', params: { amount: -0.3, feather: 0.5 } },
    ],
  },
  {
    id: 'bleach-bypass',
    label: 'Bleach Bypass',
    nodes: [
      { type: 'vibrance', params: { saturation: -0.55 } },
      { type: 'brightness-contrast', params: { contrast: 0.3 } },
      { type: 'clarity', params: { amount: 0.4, radius: 30 } },
    ],
  },
  {
    id: 'clarity-pop',
    label: 'Clarity Pop',
    nodes: [
      { type: 'clarity', params: { amount: 0.6, radius: 50 } },
      { type: 'vibrance', params: { vibrance: 0.25 } },
    ],
  },
];

const presetMap = new Map<string, OpPreset>(OP_PRESETS.map((preset) => [preset.id, preset]));

export function getPreset(id: string): OpPreset | undefined {
  return presetMap.get(id);
}

const CUSTOM_PRESETS_KEY = 'gimpshop:customPresets';

export function loadCustomPresets(): OpPreset[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CUSTOM_PRESETS_KEY) : null;

    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter(
      (preset): preset is OpPreset =>
        Boolean(preset) &&
        typeof (preset as OpPreset).id === 'string' &&
        typeof (preset as OpPreset).label === 'string' &&
        Array.isArray((preset as OpPreset).nodes),
    );
  } catch {
    return [];
  }
}

export function persistCustomPresets(presets: OpPreset[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(presets));
    }
  } catch {
    // ignore storage quota / availability errors
  }
}
