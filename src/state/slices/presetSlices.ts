import { getLayerStylePreset, loadCustomLayerStylePresets, persistCustomLayerStylePresets, scaleLayerStylePreset, type LayerStylePreset } from '@/engine/layerStylePresets';
import { OP_PRESETS, getPreset, loadCustomPresets, persistCustomPresets, type OpPreset, type OpPresetNode } from '@/engine/ops/presets';
import { getTextStylePreset, loadCustomTextStylePresets, persistCustomTextStylePresets, TEXT_STYLE_PRESETS, type TextStylePreset } from '@/lib/text/textStylePresets';
import { captureLayerStylePreset, detachLayerStylePreset } from '@/lib/layer/layerStylePresetCapture';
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
  const saveLookPreset = (candidate: OpPreset): LookPresetSaveResult => {
    const input = detachPortableLookPreset(candidate);
    if (!input || !input.id || !input.label.trim() || !input.nodes.length) {
      return { code: 'refused', preset: input ?? { id: candidate.id, label: candidate.label, nodes: [] }, reason: 'invalid-candidate' };
    }
    const current = get().customPresets;
    const existing = current.find(preset => preset.id === input.id);
    if (existing && !sameLookPreset(existing, input)) return { code: 'refused', preset: input, reason: 'identity-conflict' };
    const preset = existing ?? { ...input, label: customPresetLabel(input.label, [...OP_PRESETS, ...current]) };
    const receipt = detachPortableLookPreset(preset);
    if (!receipt) return { code: 'refused', preset: input, reason: 'invalid-candidate' };
    const next = existing ? current : [...current, preset];
    const storage = persistCustomPresets(next);
    if (storage.code === 'refused') return { code: 'refused', preset: receipt, reason: storage.reason };
    // A reentrant writer owns its newer list; a successful storage call cannot authorize rollback.
    if (get().customPresets !== current) return { code: 'uncertain', preset: receipt, reason: 'publication-changed' };
    try { set({ customPresets: next }); } catch { /* The exact attempted list proves publication after notification failure. */ }
    return get().customPresets === next && sameLookPreset(preset, receipt) ? { code: 'stored', preset: receipt }
      : { code: 'uncertain', preset: receipt, reason: 'publication-changed' };
  };
  return {
    customPresets: loadCustomPresets(),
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
      const current = get().customPresets;
      const target = current.find(preset => preset.id === presetId);
      if (!target) return { code: 'refused', reason: 'publication-changed' };
      const updated = detachPortableLookPreset({ id: target.id, label: target.label, nodes: [...nodes] });
      const previous = detachPortableLookPreset(target);
      if (!updated || (!options?.allowEmpty && !updated.nodes.length) || !previous) return { code: 'refused', reason: 'invalid-candidate' };
      const receipt = detachPortableLookPreset(updated);
      if (!receipt) return { code: 'refused', reason: 'invalid-candidate' };
      const customPresets = current.map(preset => preset === target ? updated : preset);
      const storage = persistCustomPresets(customPresets);
      if (storage.code === 'refused') return storage;
      if (get().customPresets !== current) return { code: 'uncertain', reason: 'publication-changed' };
      try { set({ customPresets }); } catch { /* Read the attempted list instead of assuming a failed write. */ }
      return get().customPresets === customPresets && sameLookPreset(updated, receipt)
        ? { code: 'updated', preset: receipt, previous }
        : { code: 'uncertain', reason: 'publication-changed' };
    },
    renameCustomPreset: (presetId, label) => {
      const current = get().customPresets;
      const target = current.find(preset => preset.id === presetId);
      if (!target) return { code: 'refused', reason: 'publication-changed' };
      if (!label.trim()) return { code: 'refused', reason: 'invalid-candidate' };
      const others = current.filter(preset => preset !== target);
      const renamed = { ...target, label: customPresetLabel(label, [...OP_PRESETS, ...others]) };
      const customPresets = current.map(preset => preset === target ? renamed : preset);
      const storage = persistCustomPresets(customPresets);
      if (storage.code === 'refused') return storage;
      if (get().customPresets !== current) return { code: 'uncertain', reason: 'publication-changed' };
      try { set({ customPresets }); } catch { /* Read the attempted list instead of assuming a failed write. */ }
      return get().customPresets === customPresets ? { code: 'renamed', label: renamed.label } : { code: 'uncertain', reason: 'publication-changed' };
    },
    deleteCustomPreset: (presetId) => {
      const current = get().customPresets;
      const customPresets = current.filter((preset) => preset.id !== presetId);
      const storage = persistCustomPresets(customPresets);
      if (storage.code === 'refused') return storage;
      if (get().customPresets !== current) return { code: 'uncertain', reason: 'publication-changed' };
      try { set({ customPresets }); } catch { /* Read the attempted list instead of assuming a failed write. */ }
      return get().customPresets === customPresets ? { code: 'deleted' } : { code: 'uncertain', reason: 'publication-changed' };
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

function sameStylePreset<Preset extends { id: string; label: string }>(left: Preset, right: Preset): boolean {
  try { return JSON.stringify(left) === JSON.stringify(right); } catch { return false; }
}

export function createLayerStylePresetSlice<State extends PresetSliceState>(ports: LayerStylePresetPorts<State>): LayerStylePresetSlice {
  const { set, get, createId, customPresetLabel, applyLayerStylePreset } = ports;
  const presetById = (presetId: string) => getLayerStylePreset(presetId) ?? get().customLayerStylePresets.find((entry) => entry.id === presetId);
  const saveLayerStylePreset = (candidate: LayerStylePreset): LayerStylePresetSaveResult => {
    const input = detachLayerStylePreset(candidate);
    if (!input || !input.id || !input.label.trim() || input.label !== input.label.trim().replace(/\s+/g, ' ') || !input.styles.length) {
      return { code: 'refused', preset: input, reason: 'invalid-candidate' };
    }
    if (getLayerStylePreset(input.id)) return { code: 'refused', preset: input, reason: 'identity-conflict' };
    const current = get().customLayerStylePresets;
    const existing = current.find(preset => preset.id === input.id);
    if (existing && !sameStylePreset(existing, input)) return { code: 'refused', preset: input, reason: 'identity-conflict' };
    const preset = existing ?? input;
    const receipt = detachLayerStylePreset(preset);
    if (!receipt) return { code: 'refused', preset: input, reason: 'invalid-candidate' };
    const next = existing ? current : [...current, preset];
    const storage = persistCustomLayerStylePresets(next);
    if (storage.code === 'refused') return { code: 'refused', preset: receipt, reason: storage.reason };
    if (get().customLayerStylePresets !== current) return { code: 'uncertain', preset: receipt, reason: 'publication-changed' };
    try { set({ customLayerStylePresets: next }); } catch { /* Exact list and content determine publication after notification failure. */ }
    return get().customLayerStylePresets === next && sameStylePreset(preset, receipt)
      ? { code: 'stored', preset: receipt } : { code: 'uncertain', preset: receipt, reason: 'publication-changed' };
  };
  return {
    customLayerStylePresets: loadCustomLayerStylePresets(),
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
      const current = get().customLayerStylePresets;
      if (!current.some(preset => preset.id === presetId)) return { code: 'refused', reason: 'unavailable' };
      const next = current.filter(preset => preset.id !== presetId);
      const storage = persistCustomLayerStylePresets(next);
      if (storage.code === 'refused') return storage;
      if (get().customLayerStylePresets !== current) return { code: 'uncertain', reason: 'publication-changed' };
      try { set({ customLayerStylePresets: next }); } catch { /* Preserve a newer publication; never roll it back. */ }
      return get().customLayerStylePresets === next && !next.some(preset => preset.id === presetId) ? { code: 'deleted' } : { code: 'uncertain', reason: 'publication-changed' };
    },
  };
}

export function createTextStylePresetSlice<State extends PresetSliceState>(ports: TextStylePresetPorts<State>): TextStylePresetSlice {
  const { set, get, createId, customPresetLabel, applyTextStylePreset } = ports;
  const saveTextStylePreset = (candidate: TextStylePreset): TextStylePresetSaveResult => {
    const input = detachTextStylePreset(candidate);
    if (!input || !input.id || !input.label.trim() || input.label !== input.label.trim().replace(/\s+/g, ' ')) {
      return { code: 'refused', preset: input, reason: 'invalid-candidate' };
    }
    if (getTextStylePreset(input.id)) return { code: 'refused', preset: input, reason: 'identity-conflict' };
    const current = get().customTextStylePresets;
    const existing = current.find(preset => preset.id === input.id);
    if (existing && !sameStylePreset(existing, input)) return { code: 'refused', preset: input, reason: 'identity-conflict' };
    const preset = existing ?? input;
    const receipt = detachTextStylePreset(preset);
    if (!receipt) return { code: 'refused', preset: input, reason: 'invalid-candidate' };
    const next = existing ? current : [...current, preset];
    const storage = persistCustomTextStylePresets(next);
    if (storage.code === 'refused') return { code: 'refused', preset: receipt, reason: storage.reason };
    if (get().customTextStylePresets !== current) return { code: 'uncertain', preset: receipt, reason: 'publication-changed' };
    try { set({ customTextStylePresets: next }); } catch { /* Exact list and content determine publication after notification failure. */ }
    return get().customTextStylePresets === next && sameStylePreset(preset, receipt)
      ? { code: 'stored', preset: receipt } : { code: 'uncertain', preset: receipt, reason: 'publication-changed' };
  };
  return {
    customTextStylePresets: loadCustomTextStylePresets(),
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
      const current = get().customTextStylePresets;
      if (!current.some(preset => preset.id === presetId)) return { code: 'refused', reason: 'unavailable' };
      const next = current.filter(preset => preset.id !== presetId);
      const storage = persistCustomTextStylePresets(next);
      if (storage.code === 'refused') return storage;
      if (get().customTextStylePresets !== current) return { code: 'uncertain', reason: 'publication-changed' };
      try { set({ customTextStylePresets: next }); } catch { /* Preserve a newer publication; never roll it back. */ }
      return get().customTextStylePresets === next && !next.some(preset => preset.id === presetId) ? { code: 'deleted' } : { code: 'uncertain', reason: 'publication-changed' };
    },
  };
}
