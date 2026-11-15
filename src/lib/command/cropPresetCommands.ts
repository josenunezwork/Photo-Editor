import type { CropAspectRatioPreset } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { useCropSession } from '@/tools/cropSession';
import { CROP_PRESETS } from '@/tools/cropPresets';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import type { PaletteCommand } from './commandPaletteCore';

type StartPreview = (source: 'canvas' | 'selection', opener?: HTMLElement, reset?: boolean) => boolean;

export function selectCropPreset(preset: CropAspectRatioPreset, start: StartPreview | undefined, opener?: HTMLElement): boolean {
  const state = useEditorStore.getState();
  if (!state.document || !start) return false;
  useCropSession.setState({ custom: false });
  state.updateToolOptions({ cropAspectRatio: preset });
  state.setActiveTool('crop');
  return start('canvas', opener, true);
}

export function cropPresetCommands(start: StartPreview | undefined, hasDocument = !!useEditorStore.getState().document): PaletteCommand[] {
  const enabled = hasDocument && !!start;
  return CROP_PRESETS.filter(preset => preset.value !== 'free').map(preset => ({
    id: `tool-options:crop:${preset.id}`,
    title: preset.title,
    group: 'Tool Options',
    managesFocusOnClose: true,
    enabled,
    ...(enabled ? {} : { disabledReason: menuCommandsCopy.openOrCreateDocument }),
    run: () => selectCropPreset(preset.value, start),
  }));
}
