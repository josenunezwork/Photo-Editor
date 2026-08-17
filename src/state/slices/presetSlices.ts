import { getLayerStylePreset, loadCustomLayerStylePresets, persistCustomLayerStylePresets, type LayerStylePreset } from '@/engine/layerStylePresets';
import { getPreset, isSupportedOpPresetNode, loadCustomPresets, persistCustomPresets, type OpPreset } from '@/engine/ops/presets';
import { getTextStylePreset, loadCustomTextStylePresets, persistCustomTextStylePresets, TEXT_STYLE_PRESETS, type TextStylePreset } from '@/lib/textStylePresets';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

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
  deleteCustomPreset(presetId: string): void;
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

function activeLayer(document: Document | null): Layer | null {
  return document?.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
}

export function createOperationPresetSlice<State extends PresetSliceState>(ports: OperationPresetPorts<State>): OperationPresetSlice {
  const { set, get, createId, customPresetLabel, applyPreset } = ports;
  return {
    customPresets: loadCustomPresets(),
    applyPreset: (presetId, options) => {
      const preset = getPreset(presetId) ?? get().customPresets.find((entry) => entry.id === presetId);
      if (preset?.nodes.length) applyPreset(preset, options);
    },
    saveCurrentLayerAsPreset: (label) => {
      const layer = activeLayer(get().document);
      if (!layer || layer.type === 'group' || !layer.effects.length) return;
      // A 3D LUT refers to local binary data and cannot be faithfully embedded
      // in a reusable Look. Keep the remaining procedural effects portable.
      const nodes = layer.effects
        .map((effect) => ({ type: effect.type, enabled: effect.enabled, opacity: effect.opacity, params: JSON.parse(JSON.stringify(effect.params)) as typeof effect.params }))
        .filter(isSupportedOpPresetNode);
      if (nodes.length === 0) return;
      const currentPresets = get().customPresets;
      const customPresets = [...currentPresets, { id: createId('preset'), label: customPresetLabel(label, currentPresets), nodes }];
      persistCustomPresets(customPresets);
      set({ customPresets });
    },
    deleteCustomPreset: (presetId) => {
      const customPresets = get().customPresets.filter((preset) => preset.id !== presetId);
      persistCustomPresets(customPresets);
      set({ customPresets });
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
      const layer = activeLayer(get().document);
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
      const layer = activeLayer(get().document);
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
