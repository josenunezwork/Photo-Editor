import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { type AdjustmentScope, type LayerColorLabel } from '@/model/Layer';

import { AGENT_EFFECT_OPS_V1, type AgentEffectOpV1 } from '@/lib/automation/agent/agentEffect';

const OWN = Object.prototype.hasOwnProperty;
const HANDLE = /^layer-(?:[1-9][0-9]{0,2})$/;
/** Keep the provider-name grammar aligned with agentRunProtocol's INVISIBLE fence. */
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;

export const AGENT_LAYER_STACK_ACTIONS_V1 = Object.freeze([
  'rename', 'set-lock', 'set-color-label', 'set-clipping', 'set-mask-enabled',
  'set-adjustment-scope', 'move', 'group', 'ungroup', 'add-group', 'apply-style-preset',
  'add-layer', 'add-adjustment-layer',
] as const);
export const AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1 = Object.freeze(LAYER_STYLE_PRESETS.map((preset) => preset.id));

export type AgentLayerStackActionIdV1 = typeof AGENT_LAYER_STACK_ACTIONS_V1[number];
export type AgentLayerStackStylePresetIdV1 = typeof AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1[number];
export type AgentManageLayerStackV1 =
  | Readonly<{ layer: string; action: 'rename'; name: string }>
  | Readonly<{ layer: string; action: 'set-lock'; locked: boolean }>
  | Readonly<{ layer: string; action: 'set-color-label'; colorLabel: LayerColorLabel }>
  | Readonly<{ layer: string; action: 'set-clipping'; clipToBelow: boolean }>
  | Readonly<{ layer: string; action: 'set-mask-enabled'; maskEnabled: boolean }>
  | Readonly<{ layer: string; action: 'set-adjustment-scope'; adjustmentScope: AdjustmentScope }>
  | Readonly<{ layer: string; action: 'move'; direction: 'up' | 'down' | 'top' | 'bottom' }>
  | Readonly<{ layer: string; action: 'group' }>
  | Readonly<{ layer: string; action: 'ungroup' }>
  | Readonly<{ layer: string; action: 'add-group'; name?: string }>
  | Readonly<{ layer: string; action: 'apply-style-preset'; presetId: AgentLayerStackStylePresetIdV1 }>
  | Readonly<{ action: 'add-layer'; name?: string }>
  | Readonly<{ action: 'add-adjustment-layer'; op: AgentEffectOpV1 }>;

type RecordValue = Record<string, unknown>;
function record(source: unknown): RecordValue | null { if (!source || typeof source !== 'object' || Array.isArray(source)) return null; const prototype = Object.getPrototypeOf(source); return prototype === Object.prototype || prototype === null ? source as RecordValue : null; }
function data(source: unknown, key: string): unknown { const candidate = record(source); if (!candidate || !OWN.call(candidate, key)) return undefined; const descriptor = Object.getOwnPropertyDescriptor(candidate, key); return descriptor && OWN.call(descriptor, 'value') && descriptor.enumerable ? descriptor.value : undefined; }
function exact(source: unknown, keys: readonly string[]): RecordValue | null { const candidate = record(source); if (!candidate || Object.getOwnPropertySymbols(candidate).length) return null; const actual = Object.keys(candidate); if (actual.length !== keys.length || !actual.every((key) => keys.includes(key))) return null; return actual.every((key) => { const descriptor = Object.getOwnPropertyDescriptor(candidate, key); return Boolean(descriptor && descriptor.enumerable && OWN.call(descriptor, 'value')); }) ? candidate : null; }
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }
function name(value: unknown): string | null { if (typeof value !== 'string' || /[\r\n]/u.test(value) || INVISIBLE.test(value)) return null; const normalized = value.normalize('NFC').trim(); return normalized.length >= 1 && normalized.length <= 128 ? normalized : null; }

/** Strict, accessor-safe DTO for `gimpshop.manage_layer_stack`. */
export function parseAgentManageLayerStackV1(source: unknown): AgentManageLayerStackV1 | null {
  try {
    const action = data(source, 'action');
    if (action === 'add-layer') { const candidate = record(source); const keys = candidate ? Object.keys(candidate) : []; if (!candidate || !keys.every((key) => ['action', 'name'].includes(key)) || keys.length < 1 || keys.length > 2 || !exact(source, keys)) return null; const supplied = data(candidate, 'name'); const parsedName = supplied === undefined ? undefined : name(supplied); return supplied === undefined || parsedName ? frozen({ action, ...(parsedName ? { name: parsedName } : {}) }) : null; }
    if (action === 'add-adjustment-layer') { const parsed = exact(source, ['action', 'op']); const op = data(parsed, 'op'); return parsed && typeof op === 'string' && AGENT_EFFECT_OPS_V1.includes(op as AgentEffectOpV1) ? frozen({ action, op: op as AgentEffectOpV1 }) : null; }
    const layer = data(source, 'layer');
    if (typeof layer !== 'string' || !HANDLE.test(layer) || typeof action !== 'string') return null;
    if (action === 'rename') { const parsed = exact(source, ['layer', 'action', 'name']); const parsedName = name(data(parsed, 'name')); return parsed && parsedName ? frozen({ layer, action, name: parsedName }) : null; }
    if (action === 'set-lock') { const parsed = exact(source, ['layer', 'action', 'locked']); const locked = data(parsed, 'locked'); return parsed && typeof locked === 'boolean' ? frozen({ layer, action, locked }) : null; }
    if (action === 'set-color-label') { const parsed = exact(source, ['layer', 'action', 'colorLabel']); const colorLabel = data(parsed, 'colorLabel'); return parsed && typeof colorLabel === 'string' && ['none', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'].includes(colorLabel) ? frozen({ layer, action, colorLabel: colorLabel as LayerColorLabel }) : null; }
    if (action === 'set-clipping') { const parsed = exact(source, ['layer', 'action', 'clipToBelow']); const clipToBelow = data(parsed, 'clipToBelow'); return parsed && typeof clipToBelow === 'boolean' ? frozen({ layer, action, clipToBelow }) : null; }
    if (action === 'set-mask-enabled') { const parsed = exact(source, ['layer', 'action', 'maskEnabled']); const maskEnabled = data(parsed, 'maskEnabled'); return parsed && typeof maskEnabled === 'boolean' ? frozen({ layer, action, maskEnabled }) : null; }
    if (action === 'set-adjustment-scope') { const parsed = exact(source, ['layer', 'action', 'adjustmentScope']); const adjustmentScope = data(parsed, 'adjustmentScope'); return parsed && (adjustmentScope === 'backdrop' || adjustmentScope === 'group' || adjustmentScope === 'clipping-base') ? frozen({ layer, action, adjustmentScope: adjustmentScope as AdjustmentScope }) : null; }
    if (action === 'move') { const parsed = exact(source, ['layer', 'action', 'direction']); const direction = data(parsed, 'direction'); return parsed && (direction === 'up' || direction === 'down' || direction === 'top' || direction === 'bottom') ? frozen({ layer, action, direction: direction as 'up' | 'down' | 'top' | 'bottom' }) : null; }
    if (action === 'group' || action === 'ungroup') return exact(source, ['layer', 'action']) ? frozen({ layer, action }) : null;
    if (action === 'add-group') { const candidate = record(source); const keys = candidate ? Object.keys(candidate) : []; if (!candidate || !keys.every((key) => ['layer', 'action', 'name'].includes(key)) || keys.length < 2 || keys.length > 3 || !exact(source, keys)) return null; const supplied = data(candidate, 'name'); const parsedName = supplied === undefined ? undefined : name(supplied); return supplied === undefined || parsedName ? frozen({ layer, action, ...(parsedName ? { name: parsedName } : {}) }) : null; }
    if (action === 'apply-style-preset') { const parsed = exact(source, ['layer', 'action', 'presetId']); const presetId = data(parsed, 'presetId'); return parsed && typeof presetId === 'string' && AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1.includes(presetId) ? frozen({ layer, action, presetId: presetId as AgentLayerStackStylePresetIdV1 }) : null; }
    return null;
  } catch { return null; }
}

