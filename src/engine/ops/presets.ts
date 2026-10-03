import { createAdjustmentNode, hasOp } from '@/engine/ops/registry';
import type { AdjustmentNode, AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';

export interface OpPresetNode {
  type: AdjustmentOpType;
  params?: Record<string, AdjustmentParamValue>;
  /** Optional per-node effect strength 0..1 (Fade). Defaults to 1 when omitted. */
  opacity?: number;
  /** Optional disabled/bypassed state. Defaults to enabled when omitted. */
  enabled?: boolean;
}

export interface OpPreset {
  id: string;
  label: string;
  nodes: OpPresetNode[];
}

export interface OpPresetButtonMeta {
  ariaLabel: string;
  tooltip: string;
}

function stablePresetHash(value: string): number {
  let hash = 2166136261;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
}

function stablePresetNodeId(nodeKey: string): string {
  const first = stablePresetHash(nodeKey + ':id:a').toString(36);
  const second = stablePresetHash(nodeKey + ':id:b').toString(36);
  return 'node-preset-' + first + '-' + second;
}

export function isSupportedOpPresetNode(value: unknown): value is OpPresetNode {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const type = (value as { type?: unknown }).type;
  // LUT payloads are document-owned binaries, not portable preset parameters.
  // A reusable Look cannot faithfully carry one, so it must never capture one.
  return typeof type === 'string' && type !== '3d-lut' && hasOp(type);
}

function clonePresetParamValue(value: AdjustmentParamValue): AdjustmentParamValue {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }

  return JSON.parse(JSON.stringify(value)) as AdjustmentParamValue;
}

function migratedGradientMapParams(params: Record<string, AdjustmentParamValue> | undefined, nodeKey: string): Record<string, AdjustmentParamValue> | undefined {
  if (!params) return params;
  const { mix: _mix, shadow, highlight, ...rest } = params;
  if (rest.gradient || typeof shadow !== 'string' || typeof highlight !== 'string') return rest;
  return {
    ...rest,
    gradient: { stops: [
      { id: `${nodeKey}-legacy-shadow`, offset: 0, color: shadow, opacity: 1 },
      { id: `${nodeKey}-legacy-highlight`, offset: 1, color: highlight, opacity: 1 },
    ] },
  };
}

/** Stable for one canonical document revision, so audition and apply produce identical nodes. */
export function opPresetInstanceKey(
  documentId: string,
  documentRevision: number,
  layerId: string,
  presetId: string,
): string {
  return JSON.stringify([documentId, documentRevision, layerId, presetId]);
}

/** Materialize a validated preset stack with deterministic ids and procedural seeds. */
export function instantiateOpPresetNodes(preset: OpPreset, instanceKey: string): AdjustmentNode[] {
  return preset.nodes
    .filter(isSupportedOpPresetNode)
    .map((entry, index) => {
      const nodeKey = instanceKey + ':' + index.toString() + ':' + entry.type;
      const node = createAdjustmentNode(entry.type);
      const params = { ...node.params };

      const rawLegacyGradientMix = entry.params?.['mix'];
      const entryOpacity = entry.opacity;
      const legacyGradientMix = entry.type === 'gradient-map' && typeof rawLegacyGradientMix === 'number' && Number.isFinite(rawLegacyGradientMix)
        ? Math.min(1, Math.max(0, rawLegacyGradientMix)) : 1;
      const sourceParams = entry.type === 'gradient-map' ? migratedGradientMapParams(entry.params, nodeKey) : entry.params;
      if (sourceParams) {
        for (const [name, value] of Object.entries(sourceParams)) {
          // Older locally saved presets represented Gradient Map strength as a
          // source-RGB mix. The current operation is exact-map-only, so retain
          // the visual strength in the node fade rather than carrying an
          // ignored parameter into a new node.
          if (entry.type === 'gradient-map' && name === 'mix') continue;
          params[name] = clonePresetParamValue(value);
        }
      }

      if ('seed' in params && !Object.prototype.hasOwnProperty.call(sourceParams ?? {}, 'seed')) {
        params.seed = stablePresetHash(nodeKey + ':seed') % 10000;
      }

      return {
        ...node,
        enabled: typeof entry.enabled === 'boolean' ? entry.enabled : node.enabled,
        id: stablePresetNodeId(nodeKey),
        opacity: (typeof entryOpacity === 'number' && Number.isFinite(entryOpacity)
          ? Math.min(1, Math.max(0, entryOpacity))
          : (node.opacity ?? 1)) * legacyGradientMix,
        params,
      };
    });
}

export function validOpPresetNodeCount(preset: Pick<OpPreset, 'nodes'>): number {
  return preset.nodes.filter(isSupportedOpPresetNode).length;
}

function editableNodeCountLabel(count: number): string {
  return count.toString() + ' editable adjustment ' + (count === 1 ? 'node' : 'nodes');
}

export function opPresetButtonMeta(preset: Pick<OpPreset, 'label' | 'nodes'>, canApplyToLayer: boolean): OpPresetButtonMeta {
  if (!canApplyToLayer) {
    return {
      ariaLabel: 'Select a raster or adjustment layer to apply ' + preset.label,
      tooltip: 'Select a raster or adjustment layer to apply ' + preset.label + ' as editable layer effects',
    };
  }

  const validNodeCount = validOpPresetNodeCount(preset);
  if (validNodeCount === 0) {
    return {
      ariaLabel: preset.label + ' look preset has no supported adjustment nodes',
      tooltip: preset.label + ' cannot be previewed or applied because it has no supported adjustment nodes',
    };
  }

  const nodeCount = editableNodeCountLabel(validNodeCount);

  return {
    ariaLabel: 'Apply ' + preset.label + ' look preset, ' + nodeCount,
    tooltip: 'Apply ' + preset.label + ' - appends ' + nodeCount + ' to the active layer',
  };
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
      { type: 'gradient-map', opacity: 0.45, params: { gradient: { stops: [{ id: 'vintage-shadow', offset: 0, color: '#241a14', opacity: 1 }, { id: 'vintage-highlight', offset: 1, color: '#efe2c0', opacity: 1 }] } } },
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
    id: 'portra-soft',
    label: 'Portra Soft',
    nodes: [
      { type: 'exposure', params: { exposure: 0.22, blackLevel: 0.01 }, opacity: 0.85 },
      { type: 'color-temperature', params: { temperature: 0.18, tint: 0.04 } },
      { type: 'vibrance', params: { vibrance: 0.22, saturation: -0.04 } },
      { type: 'clarity', params: { amount: -0.18, radius: 42 }, opacity: 0.75 },
      { type: 'film-grain', params: { intensity: 0.08, size: 1.1, monochrome: true }, opacity: 0.7 },
      { type: 'vignette', params: { amount: -0.18, midpoint: 0.58, roundness: 0.45, feather: 0.65 } },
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
  {
    id: 'pencil-sketch',
    label: 'Pencil Sketch',
    nodes: [
      { type: 'brightness-contrast', params: { contrast: 0.1 } },
      { type: 'sketch', params: { strength: 2.2 } },
    ],
  },
  {
    id: 'comic-book',
    label: 'Comic Book',
    nodes: [
      { type: 'vibrance', params: { vibrance: 0.35, saturation: 0.12 } },
      { type: 'comic', params: { levels: 5, edge: 2.4 } },
    ],
  },
  {
    id: 'oil-painting',
    label: 'Oil Painting',
    nodes: [
      { type: 'vibrance', params: { vibrance: 0.25 } },
      { type: 'oil-paint', params: { radius: 4 } },
      { type: 'clarity', params: { amount: 0.2, radius: 30 } },
    ],
  },
  {
    id: 'lomo',
    label: 'Lomo',
    nodes: [
      { type: 'vibrance', params: { vibrance: 0.4, saturation: 0.12 } },
      { type: 'brightness-contrast', params: { contrast: 0.18 } },
      { type: 'light-leak', params: { angle: 35, intensity: 1, coverage: 0.5, color: '#ff7a3c' }, opacity: 0.8 },
      { type: 'vignette', params: { amount: -0.6, midpoint: 0.5, feather: 0.55 } },
    ],
  },
  {
    id: 'tilt-shift-mini',
    label: 'Tilt-Shift Mini',
    nodes: [
      { type: 'vibrance', params: { vibrance: 0.45, saturation: 0.25 } },
      { type: 'brightness-contrast', params: { contrast: 0.16 } },
      { type: 'tilt-shift', params: { blur: 16, center: 0.5, width: 0.24, orientation: 'horizontal' } },
    ],
  },
  {
    id: 'cinematic-flare',
    label: 'Cinematic Flare',
    nodes: [
      { type: 'split-toning', params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.55 } },
      { type: 'lens-flare', params: { posX: 0.76, posY: 0.24, intensity: 0.85, size: 1.1, color: '#fff0cc' }, opacity: 0.85 },
      { type: 'vignette', params: { amount: -0.32, feather: 0.5 } },
    ],
  },
  {
    id: 'retro-dither',
    label: 'Retro Dither',
    nodes: [
      { type: 'brightness-contrast', params: { contrast: 0.12 } },
      { type: 'vibrance', params: { vibrance: 0.2 } },
      { type: 'dither', params: { levels: 4 } },
    ],
  },
  {
    id: 'vintage-sepia',
    label: 'Vintage Sepia',
    nodes: [
      { type: 'sepia', params: { amount: 0.9 } },
      { type: 'brightness-contrast', params: { contrast: 0.08 } },
      { type: 'vignette', params: { amount: -0.35, midpoint: 0.55, roundness: 0.5, feather: 0.55 } },
    ],
  },
  {
    id: 'cyanotype',
    label: 'Cyanotype',
    nodes: [
      { type: 'tritone', params: { shadow: '#04233f', midtone: '#2f6f9e', highlight: '#d6ebf5', amount: 1 } },
      { type: 'brightness-contrast', params: { contrast: 0.12 } },
    ],
  },
  {
    id: 'risograph',
    label: 'Risograph',
    nodes: [
      { type: 'vibrance', params: { vibrance: 0.3 } },
      { type: 'tritone', params: { shadow: '#1a1246', midtone: '#e0457b', highlight: '#f7e06a', amount: 0.82 } },
      { type: 'brightness-contrast', params: { contrast: 0.18 } },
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

    return parsed.flatMap((value): OpPreset[] => {
      if (!value || typeof value !== 'object') {
        return [];
      }

      const preset = value as { id?: unknown; label?: unknown; nodes?: unknown };
      if (typeof preset.id !== 'string' || typeof preset.label !== 'string' || !Array.isArray(preset.nodes)) {
        return [];
      }

      return [{
        id: preset.id,
        label: preset.label,
        nodes: preset.nodes.filter(isSupportedOpPresetNode),
      }];
    });
  } catch {
    return [];
  }
}

export type CustomPresetStorageResult = Readonly<{ code: 'stored' }>
  | Readonly<{ code: 'refused'; reason: 'storage-unavailable' | 'storage-write-failed' }>;

export function persistCustomPresets(presets: OpPreset[]): CustomPresetStorageResult {
  try {
    if (typeof localStorage === 'undefined') return { code: 'refused', reason: 'storage-unavailable' };
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(presets));
    return { code: 'stored' };
  } catch {
    return { code: 'refused', reason: 'storage-write-failed' };
  }
}
