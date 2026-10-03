import { getLayerStylePreset, loadCustomLayerStylePresets, persistCustomLayerStylePresets, type LayerStylePreset } from '@/engine/layerStylePresets';
import { getPreset, loadCustomPresets, persistCustomPresets, type OpPreset } from '@/engine/ops/presets';
import { getTextStylePreset, loadCustomTextStylePresets, persistCustomTextStylePresets, TEXT_STYLE_PRESETS, type TextStylePreset } from '@/lib/text/textStylePresets';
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
  applyLayerStylePreset(preset: LayerStylePreset, options?: PresetMutationOptions): void;
}

export interface TextStylePresetPorts<State extends PresetSliceState> {
  set: SetState<State>;
  get: () => State;
  createId(prefix: string): string;
  customPresetLabel(requestedLabel: string | undefined, existing: readonly { label: string }[]): string;
  applyTextStylePreset(preset: TextStylePreset, options?: PresetMutationOptions): void;
}

export interface OperationPresetSlice {
  customPresets: OpPreset[];
  applyPreset(presetId: string, options?: PresetMutationOptions): void;
  saveCurrentLayerAsPreset(label?: string): void;
  saveLookPreset(candidate: OpPreset): LookPresetSaveResult;
  deleteCustomPreset(presetId: string): LookPresetDeleteResult;
}

export type LookPresetWriteReason = 'storage-unavailable' | 'storage-write-failed' | 'invalid-candidate' | 'identity-conflict' | 'publication-changed' | 'save-unconfirmed';
export type LookPresetSaveResult = Readonly<{ code: 'stored'; preset: OpPreset }>
  | Readonly<{ code: 'refused' | 'uncertain'; preset: OpPreset; reason: LookPresetWriteReason }>;
export type LookPresetDeleteResult = Readonly<{ code: 'deleted' }>
  | Readonly<{ code: 'refused' | 'uncertain'; reason: LookPresetWriteReason }>;

function sameLookPreset(a: OpPreset, b: OpPreset): boolean {
  try { return a.id === b.id && a.label === b.label && JSON.stringify(a.nodes) === JSON.stringify(b.nodes); }
  catch { return false; }
}

export interface LayerStylePresetSlice {
  customLayerStylePresets: LayerStylePreset[];
  applyLayerStylePreset(presetId: string, options?: PresetMutationOptions): void;
  saveCurrentLayerStylesAsPreset(label?: string): void;
  deleteCustomLayerStylePreset(presetId: string): void;
}

export interface TextStylePresetSlice {
  customTextStylePresets: TextStylePreset[];
  applyTextStylePreset(presetId: string, options?: PresetMutationOptions): void;
  saveCurrentTextStyleAsPreset(label?: string): void;
  deleteCustomTextStylePreset(presetId: string): void;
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
    const preset = existing ?? { ...input, label: customPresetLabel(input.label, current) };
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

export function createLayerStylePresetSlice<State extends PresetSliceState>(ports: LayerStylePresetPorts<State>): LayerStylePresetSlice {
  const { set, get, createId, customPresetLabel, applyLayerStylePreset } = ports;
  return {
    customLayerStylePresets: loadCustomLayerStylePresets(),
    applyLayerStylePreset: (presetId, options) => {
      const preset = getLayerStylePreset(presetId) ?? get().customLayerStylePresets.find((entry) => entry.id === presetId);
      if (preset?.styles.length) applyLayerStylePreset(preset, options);
    },
    saveCurrentLayerStylesAsPreset: (label) => {
      const layer = activeLayerOf(get().document);
      if (!layer || layer.type === 'group' || !layer.styles.length) return;
      const styles = layer.styles.map((style) => ({ type: style.type, enabled: style.enabled, params: JSON.parse(JSON.stringify(style.params)) as LayerStylePreset['styles'][number]['params'] }));
      const currentPresets = get().customLayerStylePresets;
      const customLayerStylePresets = [...currentPresets, { id: createId('stylepreset'), label: customPresetLabel(label, currentPresets), styles }];
      persistCustomLayerStylePresets(customLayerStylePresets);
      set({ customLayerStylePresets });
    },
    deleteCustomLayerStylePreset: (presetId) => {
      const customLayerStylePresets = get().customLayerStylePresets.filter((preset) => preset.id !== presetId);
      persistCustomLayerStylePresets(customLayerStylePresets);
      set({ customLayerStylePresets });
    },
  };
}

export function createTextStylePresetSlice<State extends PresetSliceState>(ports: TextStylePresetPorts<State>): TextStylePresetSlice {
  const { set, get, createId, customPresetLabel, applyTextStylePreset } = ports;
  return {
    customTextStylePresets: loadCustomTextStylePresets(),
    applyTextStylePreset: (presetId, options) => {
      const preset = getTextStylePreset(presetId) ?? get().customTextStylePresets.find((entry) => entry.id === presetId);
      if (preset) applyTextStylePreset(preset, options);
    },
    saveCurrentTextStyleAsPreset: (label) => {
      const layer = activeLayerOf(get().document);
      if (!layer?.text) return;
      const patch: TextStylePreset['patch'] = { align: layer.text.align, bold: layer.text.bold, color: layer.text.color, fontFamily: layer.text.fontFamily, fontSize: layer.text.fontSize, fontWeight: layer.text.fontWeight, fontStretch: layer.text.fontStretch, italic: layer.text.italic, letterSpacing: layer.text.letterSpacing, lineHeight: layer.text.lineHeight };
      const currentPresets = get().customTextStylePresets;
      const customTextStylePresets = [...currentPresets, { id: createId('textstyle'), label: customPresetLabel(label, [...TEXT_STYLE_PRESETS, ...currentPresets]), patch }];
      persistCustomTextStylePresets(customTextStylePresets);
      set({ customTextStylePresets });
    },
    deleteCustomTextStylePreset: (presetId) => {
      const customTextStylePresets = get().customTextStylePresets.filter((preset) => preset.id !== presetId);
      persistCustomTextStylePresets(customTextStylePresets);
      set({ customTextStylePresets });
    },
  };
}
