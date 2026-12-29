import { CUSTOM_LAYER_STYLE_PRESET_LIST, getLayerStylePreset, scaleLayerStylePreset, type LayerStylePreset } from '@/engine/layerStylePresets';
import { CUSTOM_PRESET_LIST, OP_PRESETS, getPreset, type OpPreset, type OpPresetNode } from '@/engine/ops/presets';
import { CUSTOM_TEXT_STYLE_PRESET_LIST, getTextStylePreset, TEXT_STYLE_PRESETS, type TextStylePreset } from '@/lib/text/textStylePresets';
import { captureLayerStylePreset, detachLayerStylePreset } from '@/lib/layer/layerStylePresetCapture';
import { changeStoredList, followStoredList, readStoredList, type StoredList, type StoredListChangeResult, type StoredRowChange } from '@/lib/platform/storedList';
import type { PhotoForTextStyle } from '@/lib/text/textStyleOnPhoto';
import { captureTextStylePreset, detachTextStylePreset } from '@/lib/text/textStylePresetCapture';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { captureLookPreset, detachPortableLookPreset, includedLookNodes } from '@/lib/effect/lookPresetCapture';

type SetState<State> = (partial: Partial<PresetSliceState> | ((state: State) => Partial<PresetSliceState>)) => void;

export interface PresetSliceState {
  document: Document | null;
  customPresets: OpPreset[];
  customLayerStylePresets: LayerStylePreset[];
  customTextStylePresets: TextStylePreset[];
}

/**
 * Changes one row in storage, then shows the list as it is stored now, with what other windows saved meanwhile.
 * Callers find the row they change in `readStoredList`, not in the store: the store may not have heard of a change yet.
 */
function changeSharedList<Row extends { readonly id: string }>(list: StoredList<Row>, change: StoredRowChange<Row>, show: (rows: Row[]) => void): StoredListChangeResult<Row> {
  const result = changeStoredList(list, change);
  if (result.code === 'stored') { try { show(result.rows); } catch { /* A subscriber threw; the row is stored and the list is set. */ } }
  return result;
}

export interface PresetMutationOptions { isolationToken?: unknown }

export interface OperationPresetPorts<State extends PresetSliceState> {
  set: SetState<State>;
  get: () => State;
  createId(prefix: string): string;
  customPresetLabel(requestedLabel: string | undefined, existing: readonly { label: string }[]): string;
  applyPreset(preset: OpPreset, options?: PresetMutationOptions): void;
}

export interface LayerStylePresetPorts<State extends PresetSliceState> {
  set: SetState<State>;
  get: () => State;
  createId(prefix: string): string;
  customPresetLabel(requestedLabel: string | undefined, existing: readonly { label: string }[]): string;
  /** `swap` drops the styles earlier presets added to the layer. */
  applyLayerStylePreset(preset: LayerStylePreset, options?: PresetMutationOptions, swap?: boolean): void;
}

export interface TextStylePresetPorts<State extends PresetSliceState> {
  set: SetState<State>;
  get: () => State;
  createId(prefix: string): string;
  customPresetLabel(requestedLabel: string | undefined, existing: readonly { label: string }[]): string;
  applyTextStylePreset(preset: TextStylePreset, options?: PresetMutationOptions, photo?: PhotoForTextStyle): void;
}

export interface OperationPresetSlice {
  customPresets: OpPreset[];
  applyPreset(presetId: string, options?: PresetMutationOptions): void;
  saveCurrentLayerAsPreset(label?: string): void;
  saveLookPreset(candidate: OpPreset): LookPresetSaveResult;
  /** Replaces a saved look's adjustments in place, keeping its id, name and position. Built-in looks cannot be changed. */
  updateCustomPreset(presetId: string, nodes: readonly OpPresetNode[], options?: { readonly allowEmpty?: boolean }): LookPresetUpdateResult;
  /** Changes the name only; a name already in use gets a number, as saving does. */
  renameCustomPreset(presetId: string, label: string): LookPresetRenameResult;
  deleteCustomPreset(presetId: string): LookPresetDeleteResult;
}

export type LookPresetWriteReason = 'storage-unavailable' | 'storage-write-failed' | 'invalid-candidate' | 'identity-conflict' | 'publication-changed' | 'save-unconfirmed';
export type LookPresetSaveResult = Readonly<{ code: 'stored'; preset: OpPreset }>
  | Readonly<{ code: 'refused' | 'uncertain'; preset: OpPreset; reason: LookPresetWriteReason }>;
export type LookPresetUpdateResult = Readonly<{ code: 'updated'; preset: OpPreset; previous: OpPreset }>
  | Readonly<{ code: 'refused' | 'uncertain'; reason: LookPresetWriteReason }>;
export type LookPresetRenameResult = Readonly<{ code: 'renamed'; label: string }>
  | Readonly<{ code: 'refused' | 'uncertain'; reason: LookPresetWriteReason }>;
export type LookPresetDeleteResult = Readonly<{ code: 'deleted' }>
  | Readonly<{ code: 'refused' | 'uncertain'; reason: LookPresetWriteReason }>;

function sameLookPreset(a: OpPreset, b: OpPreset): boolean {
  try { return a.id === b.id && a.label === b.label && JSON.stringify(a.nodes) === JSON.stringify(b.nodes); }
  catch { return false; }
}

export interface LayerStylePresetSlice {
  customLayerStylePresets: LayerStylePreset[];
  applyLayerStylePreset(presetId: string, options?: PresetMutationOptions, scale?: number): void;
  swapLayerStylePreset(presetId: string): void;
  saveCurrentLayerStylesAsPreset(label?: string): void;
  saveLayerStylePreset(candidate: LayerStylePreset): LayerStylePresetSaveResult;
  deleteCustomLayerStylePreset(presetId: string): StylePresetDeleteResult;
}

export interface TextStylePresetSlice {
  customTextStylePresets: TextStylePreset[];
  applyTextStylePreset(presetId: string, options?: PresetMutationOptions, photo?: PhotoForTextStyle): void;
  saveCurrentTextStyleAsPreset(label?: string): void;
  saveTextStylePreset(candidate: TextStylePreset): TextStylePresetSaveResult;
  deleteCustomTextStylePreset(presetId: string): StylePresetDeleteResult;
}

export function createOperationPresetSlice<State extends PresetSliceState>(ports: OperationPresetPorts<State>): OperationPresetSlice {
  const { set, get, createId, customPresetLabel, applyPreset } = ports;
  const show = (customPresets: OpPreset[]) => set({ customPresets });
  followStoredList(CUSTOM_PRESET_LIST, show);
  const saveLookPreset = (candidate: OpPreset): LookPresetSaveResult => {
    const input = detachPortableLookPreset(candidate);
    if (!input || !input.id || !input.label.trim() || !input.nodes.length) {
      return { code: 'refused', preset: input ?? { id: candidate.id, label: candidate.label, nodes: [] }, reason: 'invalid-candidate' };
    }
    const stored = readStoredList(CUSTOM_PRESET_LIST);
    const existing = stored.find(preset => preset.id === input.id);
    if (existing && !sameLookPreset(existing, input)) return { code: 'refused', preset: input, reason: 'identity-conflict' };
    const preset = existing ?? { ...input, label: customPresetLabel(input.label, [...OP_PRESETS, ...stored]) };
    const receipt = detachPortableLookPreset(preset);
    if (!receipt) return { code: 'refused', preset: input, reason: 'invalid-candidate' };
    const result = changeSharedList(CUSTOM_PRESET_LIST, { put: preset }, show);
    return result.code === 'stored' ? { code: 'stored', preset: receipt } : { ...result, preset: receipt };
  };
  return {
    customPresets: readStoredList(CUSTOM_PRESET_LIST),
    applyPreset: (presetId, options) => {
      const preset = getPreset(presetId) ?? get().customPresets.find((entry) => entry.id === presetId);
      if (preset?.nodes.length) applyPreset(preset, options);
    },
    saveCurrentLayerAsPreset: (label) => {
      const layer = activeLayerOf(get().document);
      if (!layer || layer.type === 'group' || !layer.effects.length) return;
      const rows = captureLookPreset(layer.effects);
      const nodes = includedLookNodes(rows, new Set(rows.filter(row => row.node).map(row => row.id)));
      if (nodes.length === 0) return;
      const currentPresets = get().customPresets;
      saveLookPreset({ id: createId('preset'), label: customPresetLabel(label, currentPresets), nodes });
    },
    saveLookPreset,
    updateCustomPreset: (presetId, nodes, options) => {
      if (getPreset(presetId)) return { code: 'refused', reason: 'identity-conflict' };
      const stored = readStoredList(CUSTOM_PRESET_LIST);
      const target = stored.find(preset => preset.id === presetId);
      if (!target) return { code: 'refused', reason: 'publication-changed' };
      const updated = detachPortableLookPreset({ id: target.id, label: target.label, nodes: [...nodes] });
      const previous = detachPortableLookPreset(target);
      if (!updated || (!options?.allowEmpty && !updated.nodes.length) || !previous) return { code: 'refused', reason: 'invalid-candidate' };
      const receipt = detachPortableLookPreset(updated);
      if (!receipt) return { code: 'refused', reason: 'invalid-candidate' };
      const result = changeSharedList(CUSTOM_PRESET_LIST, { put: updated }, show);
      return result.code === 'stored' ? { code: 'updated', preset: receipt, previous } : result;
    },
    renameCustomPreset: (presetId, label) => {
      const stored = readStoredList(CUSTOM_PRESET_LIST);
      const target = stored.find(preset => preset.id === presetId);
      if (!target) return { code: 'refused', reason: 'publication-changed' };
      if (!label.trim()) return { code: 'refused', reason: 'invalid-candidate' };
      const others = stored.filter(preset => preset !== target);
      const renamed = { ...target, label: customPresetLabel(label, [...OP_PRESETS, ...others]) };
      const result = changeSharedList(CUSTOM_PRESET_LIST, { put: renamed }, show);
      return result.code === 'stored' ? { code: 'renamed', label: renamed.label } : result;
    },
    deleteCustomPreset: (presetId) => {
      const result = changeSharedList(CUSTOM_PRESET_LIST, { remove: presetId }, show);
      return result.code === 'stored' ? { code: 'deleted' } : result;
    },
  };
}

/** Snapshot callers reserve identity and normalized label once; native retries preserve both. */
export type StylePresetWriteReason = LookPresetWriteReason | 'unavailable';
export type StylePresetSaveResult<Preset> = Readonly<{ code: 'stored'; preset: Preset }>
  | Readonly<{ code: 'refused' | 'uncertain'; preset: Preset | null; reason: StylePresetWriteReason }>;
export type LayerStylePresetSaveResult = StylePresetSaveResult<LayerStylePreset>;
export type TextStylePresetSaveResult = StylePresetSaveResult<TextStylePreset>;
export type StylePresetDeleteResult = Readonly<{ code: 'deleted' }>
  | Readonly<{ code: 'refused' | 'uncertain'; reason: StylePresetWriteReason }>;

/** Compared as storage reads them back: `parse` may put the fields in another order. */
function sameStylePreset<Preset extends { id: string }>(list: StoredList<Preset>, left: Preset, right: Preset): boolean {
  try { return JSON.stringify(list.parse(left)) === JSON.stringify(list.parse(right)); } catch { return false; }
}

function saveStylePreset<Preset extends { id: string }>(
  list: StoredList<Preset>, input: Preset, detach: (preset: Preset) => Preset | null, show: (rows: Preset[]) => void,
): StylePresetSaveResult<Preset> {
  const existing = readStoredList(list).find(preset => preset.id === input.id);
  if (existing && !sameStylePreset(list, existing, input)) return { code: 'refused', preset: input, reason: 'identity-conflict' };
  const preset = existing ?? input;
  const receipt = detach(preset);
  if (!receipt) return { code: 'refused', preset: input, reason: 'invalid-candidate' };
  const result = changeSharedList(list, { put: preset }, show);
  return result.code === 'stored' ? { code: 'stored', preset: receipt } : { ...result, preset: receipt };
}

export function createLayerStylePresetSlice<State extends PresetSliceState>(ports: LayerStylePresetPorts<State>): LayerStylePresetSlice {
  const { set, get, createId, customPresetLabel, applyLayerStylePreset } = ports;
  const presetById = (presetId: string) => getLayerStylePreset(presetId) ?? get().customLayerStylePresets.find((entry) => entry.id === presetId);
  const show = (customLayerStylePresets: LayerStylePreset[]) => set({ customLayerStylePresets });
  followStoredList(CUSTOM_LAYER_STYLE_PRESET_LIST, show);
  const saveLayerStylePreset = (candidate: LayerStylePreset): LayerStylePresetSaveResult => {
    const input = detachLayerStylePreset(candidate);
    if (!input || !input.id || !input.label.trim() || input.label !== input.label.trim().replace(/\s+/g, ' ') || !input.styles.length) {
      return { code: 'refused', preset: input, reason: 'invalid-candidate' };
    }
    if (getLayerStylePreset(input.id)) return { code: 'refused', preset: input, reason: 'identity-conflict' };
    return saveStylePreset(CUSTOM_LAYER_STYLE_PRESET_LIST, input, detachLayerStylePreset, show);
  };
  return {
    customLayerStylePresets: readStoredList(CUSTOM_LAYER_STYLE_PRESET_LIST),
    applyLayerStylePreset: (presetId, options, scale = 1) => {
      const preset = presetById(presetId);
      if (preset?.styles.length) applyLayerStylePreset(scaleLayerStylePreset(preset, scale), options);
    },
    swapLayerStylePreset: (presetId) => {
      const preset = presetById(presetId);
      if (preset?.styles.length) applyLayerStylePreset(preset, undefined, true);
    },
    saveCurrentLayerStylesAsPreset: label => {
      const layer = activeLayerOf(get().document);
      if (!layer || layer.type === 'group' || !layer.styles.length) return;
      const styles = captureLayerStylePreset(layer.styles);
      if (!styles) return;
      const current = get().customLayerStylePresets;
      saveLayerStylePreset({ id: createId('stylepreset'), label: customPresetLabel(label, current), styles });
    },
    saveLayerStylePreset,
    deleteCustomLayerStylePreset: presetId => {
      if (!get().customLayerStylePresets.some(preset => preset.id === presetId)) return { code: 'refused', reason: 'unavailable' };
      const result = changeSharedList(CUSTOM_LAYER_STYLE_PRESET_LIST, { remove: presetId }, show);
      return result.code === 'stored' ? { code: 'deleted' } : result;
    },
  };
}

export function createTextStylePresetSlice<State extends PresetSliceState>(ports: TextStylePresetPorts<State>): TextStylePresetSlice {
  const { set, get, createId, customPresetLabel, applyTextStylePreset } = ports;
  const show = (customTextStylePresets: TextStylePreset[]) => set({ customTextStylePresets });
  followStoredList(CUSTOM_TEXT_STYLE_PRESET_LIST, show);
  const saveTextStylePreset = (candidate: TextStylePreset): TextStylePresetSaveResult => {
    const input = detachTextStylePreset(candidate);
    if (!input || !input.id || !input.label.trim() || input.label !== input.label.trim().replace(/\s+/g, ' ')) {
      return { code: 'refused', preset: input, reason: 'invalid-candidate' };
    }
    if (getTextStylePreset(input.id)) return { code: 'refused', preset: input, reason: 'identity-conflict' };
    return saveStylePreset(CUSTOM_TEXT_STYLE_PRESET_LIST, input, detachTextStylePreset, show);
  };
  return {
    customTextStylePresets: readStoredList(CUSTOM_TEXT_STYLE_PRESET_LIST),
    applyTextStylePreset: (presetId, options, photo) => {
      const preset = getTextStylePreset(presetId) ?? get().customTextStylePresets.find((entry) => entry.id === presetId);
      if (preset) applyTextStylePreset(preset, options, photo);
    },
    saveCurrentTextStyleAsPreset: label => {
      const layer = activeLayerOf(get().document);
      if (!layer?.text) return;
      const patch = captureTextStylePreset(layer.text);
      if (!patch) return;
      const current = get().customTextStylePresets;
      saveTextStylePreset({ id: createId('textstyle'), label: customPresetLabel(label, [...TEXT_STYLE_PRESETS, ...current]), patch });
    },
    saveTextStylePreset,
    deleteCustomTextStylePreset: presetId => {
      if (!get().customTextStylePresets.some(preset => preset.id === presetId)) return { code: 'refused', reason: 'unavailable' };
      const result = changeSharedList(CUSTOM_TEXT_STYLE_PRESET_LIST, { remove: presetId }, show);
      return result.code === 'stored' ? { code: 'deleted' } : result;
    },
  };
}
