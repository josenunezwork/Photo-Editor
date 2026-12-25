import { listJsonKeepingUnreadable } from '@/lib/library/unreadableStoredRows';
import { createAdjustmentNode, defaultCurveMap, hasOp, opFindsItsArea } from '@/engine/ops/registry';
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
  // A reusable Look cannot faithfully carry one, so it must never capture one. Nor a step fitted to one photo.
  return typeof type === 'string' && type !== '3d-lut' && hasOp(type) && !opFindsItsArea(type);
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

/**
 * What a built-in look needs to know about the photograph it lands on. The
 * measurement lives in the first-use look analysis (`@/lib/shell/lookPhotoAdaptation`),
 * so the engine's preset table never imports photo analysis: callers pass the
 * measured values in, and an absent value applies the look as authored.
 */
export interface LookPhotoAdaptation {
  /** Subject-following vignette ellipse in unit document coordinates, when a subject was found. */
  readonly vignette: Readonly<{ centerX: number; centerY: number; radiusX: number; radiusY: number }> | null;
  readonly darkFraction: number;
  readonly medianLuminance: number;
  readonly safeVibrancePermille: number;
  safeTintPermille(wantedTintPermille: number): number;
  safeTemperaturePermille(wantedTemperaturePermille: number, tintPermille: number): number;
}

/**
 * Materialize a validated preset stack with deterministic ids and procedural seeds. `strength` (0..1) fades every
 * node by the same share; it is the caller's choice for one use and is never part of a stored preset.
 */
export function instantiateOpPresetNodes(
  preset: OpPreset,
  instanceKey: string,
  statistics?: LookPhotoAdaptation | null,
  strength = 1,
): AdjustmentNode[] {
  const fade = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 1;
  const builtin = OP_PRESETS.some(entry => entry.id === preset.id && JSON.stringify(entry.nodes) === JSON.stringify(preset.nodes));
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

      const adapted = builtin && statistics ? adaptLookNode(node.type, params, statistics) : { type: node.type, params };
      return {
        ...node,
        ...adapted,
        enabled: typeof entry.enabled === 'boolean' ? entry.enabled : node.enabled,
        id: stablePresetNodeId(nodeKey),
        opacity: (builtin && statistics && adapted.type === 'clarity' && Number(adapted.params.amount) > 0 ? .55 : 1) * (typeof entryOpacity === 'number' && Number.isFinite(entryOpacity)
          ? Math.min(1, Math.max(0, entryOpacity))
          : (node.opacity ?? 1)) * legacyGradientMix * fade,
        params: adapted.params,
      };
    });
}

/** Native looks compress their contrast endpoints instead of throwing away skin and sky detail. */
function adaptLookNode(type: AdjustmentOpType, params: AdjustmentNode['params'], statistics: LookPhotoAdaptation): Pick<AdjustmentNode, 'type' | 'params'> {
  if (type === 'vignette') {
    return { type, params: { ...params, midpoint: .38, roundness: 1, feather: .55, ...statistics.vignette } };
  }
  if (type === 'brightness-contrast' && Number(params.contrast) > 0) {
    const contrast = Math.min(.28, Number(params.contrast));
    const lift = statistics.darkFraction > .5 ? .025 : 0;
    return { type: 'curves', params: { space: 'perceptual', curves: { ...defaultCurveMap(), value: [
      { x: 0, y: .012 }, { x: .22, y: .22 - contrast * .15 + lift },
      { x: .5, y: .5 + lift }, { x: .78, y: .78 + contrast * .15 }, { x: 1, y: .988 },
    ] } } };
  }
  if (type === 'clarity' && Number(params.amount) > 0) {
    return { type, params: { ...params, amount: Math.min(Number(params.amount), statistics.medianLuminance < .06 ? .08 : .16) } };
  }
  if (type === 'color-temperature') {
    const tint = statistics.safeTintPermille(Math.round(Number(params.tint ?? 0) * 1000));
    const temperature = statistics.safeTemperaturePermille(Math.round(Number(params.temperature ?? 0) * 1000), tint);
    return { type, params: { ...params, tint: tint / 1000, temperature: temperature / 1000 } };
  }
  if (type === 'vibrance') {
    const vibrance = Number(params.vibrance ?? 0), saturation = Number(params.saturation ?? 0);
    const total = Math.max(0, vibrance) + Math.max(0, saturation);
    const scale = total > 0 ? Math.min(1, statistics.safeVibrancePermille / 1000 / total) : 1;
    return { type, params: { ...params, vibrance: vibrance > 0 ? vibrance * scale : vibrance,
      saturation: saturation > 0 ? saturation * scale : saturation } };
  }
  return { type, params };
}

export function validOpPresetNodeCount(preset: Pick<OpPreset, 'nodes'>): number {
  return preset.nodes.filter(isSupportedOpPresetNode).length;
}

function effectCountLabel(count: number): string {
  return count.toString() + (count === 1 ? ' effect' : ' effects');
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
      ariaLabel: preset.label + ' has no effects this version can use',
      tooltip: preset.label + ' cannot be previewed or applied: it has no effects this version can use',
    };
  }

  const nodeCount = effectCountLabel(validNodeCount);

  return {
    ariaLabel: 'Apply ' + preset.label + ', ' + nodeCount,
    tooltip: 'Apply ' + preset.label + ' - adds ' + nodeCount + ' to the active layer',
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
      { type: 'noise-rgb', opacity: .25, params: { red: .012, green: .012, blue: .012, alpha: 0, gaussian: true } },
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
      { type: 'exposure', params: { exposure: 0.22, blackLevel: 0 }, opacity: 0.85 },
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
      { type: 'noise-rgb', opacity: .25, params: { red: .012, green: .012, blue: .012, alpha: 0, gaussian: true } },
    ],
  },
  {
    id: 'sepia',
    label: 'Sepia',
    nodes: [
      { type: 'black-white', params: { red: 0.4, yellow: 0.6, green: 0.4, cyan: 0.5, blue: 0.2, magenta: 0.6 } },
      { type: 'photo-filter', opacity: .45, params: { color: '#a06a2c', density: 0.55, preserveLuminosity: true } },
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
      { type: 'split-toning', opacity: .45, params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.6 } },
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
      { type: 'brightness-contrast', params: { contrast: .12 } },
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
      { type: 'brightness-contrast', params: { contrast: .1 } },
      { type: 'vibrance', params: { vibrance: 0.25 } },
      { type: 'oil-paint', params: { radius: 6 } },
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
      { type: 'split-toning', opacity: .45, params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.55 } },
      { type: 'lens-flare', params: { posX: 0.76, posY: 0.24, intensity: 0.55, size: 1.1, color: '#fff0cc', posYFromTop: 1 }, opacity: 0.4 },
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

function parseStoredPreset(value: unknown): OpPreset | null {
  if (!value || typeof value !== 'object') return null;
  const preset = value as { id?: unknown; label?: unknown; nodes?: unknown };
  if (typeof preset.id !== 'string' || typeof preset.label !== 'string' || !Array.isArray(preset.nodes)) return null;
  return { id: preset.id, label: preset.label, nodes: preset.nodes.filter(isSupportedOpPresetNode) };
}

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

    return parsed.map(parseStoredPreset).filter((preset): preset is OpPreset => preset !== null);
  } catch {
    return [];
  }
}

export type CustomPresetStorageResult = Readonly<{ code: 'stored' }>
  | Readonly<{ code: 'refused'; reason: 'storage-unavailable' | 'storage-write-failed' }>;

export function persistCustomPresets(presets: OpPreset[]): CustomPresetStorageResult {
  try {
    if (typeof localStorage === 'undefined') return { code: 'refused', reason: 'storage-unavailable' };
    localStorage.setItem(CUSTOM_PRESETS_KEY, listJsonKeepingUnreadable(
      presets, localStorage.getItem(CUSTOM_PRESETS_KEY), parseStoredPreset));
    return { code: 'stored' };
  } catch {
    return { code: 'refused', reason: 'storage-write-failed' };
  }
}
