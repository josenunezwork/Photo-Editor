import type { CropAspectRatioPreset } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { useCropSession } from '@/tools/cropSession';
import { CROP_PRESETS, STRAIGHTEN_TOOL_COMMAND_TITLE } from '@/tools/cropPresets';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { commandAliasKeywords } from './commandAliases';
import type { PaletteCommand } from './commandPaletteCore';

type StartPreview = (source: 'canvas' | 'selection', opener?: HTMLElement, reset?: boolean, drawHorizon?: boolean) => boolean;

export function selectCropPreset(preset: CropAspectRatioPreset, start: StartPreview | undefined, opener?: HTMLElement): boolean {
  const state = useEditorStore.getState();
  if (!state.document || !start) return false;
  useCropSession.setState({ custom: false });
  state.updateToolOptions({ cropAspectRatio: preset });
  state.setActiveTool('crop');
  return start('canvas', opener, true);
}

export function selectStraightenTool(start: StartPreview | undefined, opener?: HTMLElement): boolean {
  const state = useEditorStore.getState();
  if (!state.document || !start) return false;
  useCropSession.setState({ custom: false, constrain: true });
  state.updateToolOptions({ cropAspectRatio: 'original' });
  state.setActiveTool('crop');
  return start('canvas', opener, true, true);
}

export function cropPresetCommands(start: StartPreview | undefined, hasDocument = !!useEditorStore.getState().document): PaletteCommand[] {
  const enabled = hasDocument && !!start;
  const presets: PaletteCommand[] = CROP_PRESETS.filter(preset => preset.value !== 'free').map(preset => ({
    id: `tool-options:crop:${preset.id}`,
    title: preset.title,
    group: 'Tool Options',
    managesFocusOnClose: true,
    enabled,
    ...(enabled ? {} : { disabledReason: menuCommandsCopy.openOrCreateDocument }),
    run: () => selectCropPreset(preset.value, start),
  }));
  presets.push({
    id: 'tool-options:crop:straighten',
    title: STRAIGHTEN_TOOL_COMMAND_TITLE,
    group: 'Tool Options',
    keywords: commandAliasKeywords(STRAIGHTEN_TOOL_COMMAND_TITLE),
    managesFocusOnClose: true,
    enabled,
    ...(enabled ? {} : { disabledReason: menuCommandsCopy.openOrCreateDocument }),
    run: () => selectStraightenTool(start),
  });
  return presets;
}
