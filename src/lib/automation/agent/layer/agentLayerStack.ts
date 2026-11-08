import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import type { Document } from '@/model/Document';
import { createGroupLayer, createId, findLayerById, type AdjustmentScope, type Layer, type LayerColorLabel, type LayerStyle } from '@/model/Layer';
import { canLayerClipToBelow, insertionIndexAboveClippingRun, normalizeLayerClipping, normalizeLayerParentage } from '@/model/LayerClipping';

import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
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
export const AGENT_LAYER_STACK_FAILURE_REASONS_V1 = Object.freeze([
  'invalid-input', 'document-missing', 'document-changed', 'revision-changed', 'handle-invalid',
  'target-locked', 'target-incompatible', 'invalid-hierarchy', 'no-op',
] as const);

export type AgentLayerStackActionIdV1 = typeof AGENT_LAYER_STACK_ACTIONS_V1[number];
export type AgentLayerStackStylePresetIdV1 = typeof AGENT_LAYER_STACK_STYLE_PRESET_IDS_V1[number];
export type AgentLayerStackFailureReasonV1 = typeof AGENT_LAYER_STACK_FAILURE_REASONS_V1[number];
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

/** Provider-safe outcome summary: local IDs and generated resource IDs never cross this boundary. */
export interface AgentLayerStackPublicActionV1 { readonly action: AgentLayerStackActionIdV1; readonly presetId?: AgentLayerStackStylePresetIdV1; }
export type AgentLayerStackPlanV1 = Readonly<{ ok: true; after: Document; action: AgentLayerStackPublicActionV1 }>
  | Readonly<{ ok: false; reason: AgentLayerStackFailureReasonV1 }>;

type RecordValue = Record<string, unknown>;
function record(source: unknown): RecordValue | null { if (!source || typeof source !== 'object' || Array.isArray(source)) return null; const prototype = Object.getPrototypeOf(source); return prototype === Object.prototype || prototype === null ? source as RecordValue : null; }
function data(source: unknown, key: string): unknown { const candidate = record(source); if (!candidate || !OWN.call(candidate, key)) return undefined; const descriptor = Object.getOwnPropertyDescriptor(candidate, key); return descriptor && OWN.call(descriptor, 'value') && descriptor.enumerable ? descriptor.value : undefined; }
function exact(source: unknown, keys: readonly string[]): RecordValue | null { const candidate = record(source); if (!candidate || Object.getOwnPropertySymbols(candidate).length) return null; const actual = Object.keys(candidate); if (actual.length !== keys.length || !actual.every((key) => keys.includes(key))) return null; return actual.every((key) => { const descriptor = Object.getOwnPropertyDescriptor(candidate, key); return Boolean(descriptor && descriptor.enumerable && OWN.call(descriptor, 'value')); }) ? candidate : null; }
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }
function name(value: unknown): string | null { if (typeof value !== 'string' || /[\r\n]/u.test(value) || INVISIBLE.test(value)) return null; const normalized = value.normalize('NFC').trim(); return normalized.length >= 1 && normalized.length <= 128 ? normalized : null; }
function failure(reason: AgentLayerStackFailureReasonV1): AgentLayerStackPlanV1 { return frozen({ ok: false as const, reason }); }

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

function descendants(layers: readonly Layer[], id: string): Set<string> { const result = new Set<string>([id]); for (let changed = true; changed;) { changed = false; for (const layer of layers) if (layer.parentId && result.has(layer.parentId) && !result.has(layer.id)) { result.add(layer.id); changed = true; } } return result; }
function normalize(document: Document, layers: Layer[], activeLayerId = document.activeLayerId): Document { return { ...document, layers: normalizeLayerClipping(normalizeLayerParentage(layers)), activeLayerId }; }
function blockEnd(layers: readonly Layer[], rootId: string): number { const ids = descendants(layers, rootId); let index = -1; layers.forEach((layer, candidate) => { if (ids.has(layer.id)) index = candidate; }); return index; }
function move(layers: readonly Layer[], layer: Layer, direction: 'up' | 'down' | 'top' | 'bottom'): Layer[] | null {
  if (descendants(layers, layer.id).size !== 1) return null;
  const siblings = layers.filter((candidate) => candidate.parentId === layer.parentId); const position = siblings.findIndex((candidate) => candidate.id === layer.id);
  if (position < 0 || (direction === 'up' && position === siblings.length - 1) || (direction === 'down' && position === 0) || (direction === 'top' && position === siblings.length - 1) || (direction === 'bottom' && position === 0)) return [];
  const without = layers.filter((candidate) => candidate.id !== layer.id);
  let insertAt: number;
  if (direction === 'down' || direction === 'bottom') { const target = direction === 'down' ? siblings[position - 1]! : siblings[0]!; insertAt = without.findIndex((candidate) => candidate.id === target.id); }
  else { const target = direction === 'up' ? siblings[position + 1]! : siblings[siblings.length - 1]!; insertAt = blockEnd(without, target.id) + 1; }
  return [...without.slice(0, insertAt), layer, ...without.slice(insertAt)];
}
function styles(presetId: AgentLayerStackStylePresetIdV1): LayerStyle[] { const preset = LAYER_STYLE_PRESETS.find((candidate) => candidate.id === presetId)!; return preset.styles.map((style) => ({ id: createId('style'), type: style.type, enabled: style.enabled ?? true, params: { ...style.params } })); }

/** Builds a revision-neutral local plan. The caller that commits it owns the sole revision bump. */
export function buildAgentLayerStackPlanV1(document: Document | null | undefined, binding: AgentLayerBindingV1 | unknown, input: unknown): AgentLayerStackPlanV1 {
  const command = parseAgentManageLayerStackV1(input); if (!command) return failure('invalid-input');
  if (!document) return failure('document-missing');
  if (command.action === 'add-layer' || command.action === 'add-adjustment-layer') return failure('target-incompatible');
  const bindingHandle = data(binding, 'handle'); if (bindingHandle !== command.layer) return failure('handle-invalid');
  const resolution = resolveAgentLayerHandleV1(document, binding); if (!resolution.ok) return failure(resolution.reason);
  const target = findLayerById(document.layers, resolution.layerId); if (!target) return failure('handle-invalid');
  if (target.locked && command.action !== 'set-lock') return failure('target-locked');
  const replace = (layer: Layer): AgentLayerStackPlanV1 => frozen({ ok: true as const, after: normalize(document, document.layers.map((candidate) => candidate.id === target.id ? layer : candidate)), action: frozen({ action: command.action }) });
  if (command.action === 'rename') return target.name === command.name ? failure('no-op') : replace({ ...target, name: command.name });
  if (command.action === 'set-lock') return target.locked === command.locked ? failure('no-op') : replace({ ...target, locked: command.locked });
  if (command.action === 'set-color-label') return target.colorLabel === command.colorLabel ? failure('no-op') : replace({ ...target, colorLabel: command.colorLabel });
  if (command.action === 'set-mask-enabled') return !target.hasMask ? failure('target-incompatible') : target.maskEnabled === command.maskEnabled ? failure('no-op') : replace({ ...target, maskEnabled: command.maskEnabled });
  if (command.action === 'set-clipping') { if (target.clipToBelow === command.clipToBelow) return failure('no-op'); if (command.clipToBelow && !canLayerClipToBelow(document.layers, target.id)) return failure('invalid-hierarchy'); return replace({ ...target, clipToBelow: command.clipToBelow, adjustmentScope: target.type === 'adjustment' && command.clipToBelow ? 'clipping-base' : target.type === 'adjustment' ? 'backdrop' : target.adjustmentScope }); }
  if (command.action === 'set-adjustment-scope') { if (target.type !== 'adjustment' || (command.adjustmentScope === 'group' && !document.layers.some((layer) => layer.id === target.parentId && layer.type === 'group'))) return failure('target-incompatible'); if (target.adjustmentScope === command.adjustmentScope && target.clipToBelow === (command.adjustmentScope === 'clipping-base')) return failure('no-op'); if (command.adjustmentScope === 'clipping-base' && !canLayerClipToBelow(document.layers, target.id)) return failure('invalid-hierarchy'); return replace({ ...target, adjustmentScope: command.adjustmentScope, clipToBelow: command.adjustmentScope === 'clipping-base' }); }
  if (command.action === 'move') { const next = move(document.layers, target, command.direction); if (next === null) return failure('target-incompatible'); if (next.length === 0) return failure('no-op'); return frozen({ ok: true as const, after: normalize(document, next), action: frozen({ action: command.action }) }); }
  if (command.action === 'group') { const index = document.layers.findIndex((layer) => layer.id === target.id); const group = createGroupLayer({ id: createId('group'), name: 'Group', width: document.width, height: document.height, parentId: target.parentId }); const layers = document.layers.map((layer) => layer.id === target.id ? { ...layer, parentId: group.id } : layer); layers.splice(index, 0, group); return frozen({ ok: true as const, after: normalize(document, layers, group.id), action: frozen({ action: command.action }) }); }
  if (command.action === 'ungroup') { if (target.type !== 'group' || target.hasMask) return failure('target-incompatible'); return frozen({ ok: true as const, after: normalize(document, document.layers.filter((layer) => layer.id !== target.id).map((layer) => layer.parentId === target.id ? { ...layer, parentId: target.parentId } : layer), target.parentId), action: frozen({ action: command.action }) }); }
  if (command.action === 'add-group') { const index = insertionIndexAboveClippingRun(document.layers, target.id, target.parentId); const group = createGroupLayer({ id: createId('group'), name: command.name ?? 'Group', width: document.width, height: document.height, parentId: target.parentId }); const layers = [...document.layers]; layers.splice(index, 0, group); return frozen({ ok: true as const, after: normalize(document, layers, group.id), action: frozen({ action: command.action }) }); }
  if (target.type === 'group') return failure('target-incompatible'); return frozen({ ok: true as const, after: normalize(document, document.layers.map((layer) => layer.id === target.id ? { ...layer, styles: [...layer.styles, ...styles(command.presetId)] } : layer)), action: frozen({ action: command.action, presetId: command.presetId }) });
}
