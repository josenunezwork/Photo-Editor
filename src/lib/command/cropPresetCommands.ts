import type { CropAspectRatioPreset } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';
import { isCropDrawHorizonActive, setCropDrawHorizonActive, useCropSession } from '@/tools/cropSession';
import { CROP_PRESETS, STRAIGHTEN_TOOL_COMMAND_TITLE } from '@/tools/cropPresets';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import type { PaletteCommand } from './commandPaletteCore';

/** The command-alias lookup, which callers load on first palette use; the alias tables stay out of boot. */
type AliasKeywords = (title: string) => string | undefined;

type StartPreview = (source: 'canvas' | 'selection', opener?: HTMLElement, refit?: boolean, drawHorizon?: boolean) => boolean;

export function selectCropPreset(preset: CropAspectRatioPreset, start: StartPreview | undefined, opener?: HTMLElement): boolean {
  const state = useEditorStore.getState();
  if (!state.document || !start) return false;
  const previousSession = useCropSession.getState();
  const previousDrawHorizon = isCropDrawHorizonActive();
  const previousTool = state.activeTool;
  const previousRatio = state.toolOptions.cropAspectRatio;
  // The ratio chosen is the ratio given: a Flip left over from the last one would make 9:16 landscape.
  useCropSession.setState({ custom: false, flipped: false });
  setCropDrawHorizonActive(false);
  state.updateToolOptions({ cropAspectRatio: preset });
  state.setActiveTool('crop');
  if (!start('canvas', opener, true)) {
    useCropSession.setState({ custom: previousSession.custom, flipped: previousSession.flipped, turnTo: previousSession.turnTo });
    setCropDrawHorizonActive(previousDrawHorizon);
    state.updateToolOptions({ cropAspectRatio: previousRatio });
    state.setActiveTool(previousTool);
    return false;
  }
  return true;
}

export function selectStraightenTool(start: StartPreview | undefined, opener?: HTMLElement): boolean {
  const state = useEditorStore.getState();
  if (!state.document || !start) return false;
  const previousSession = useCropSession.getState();
  const previousDrawHorizon = isCropDrawHorizonActive();
  const previousTool = state.activeTool;
  const previousRatio = state.toolOptions.cropAspectRatio;
  const drawHorizon = previousSession.turnTo === null;
  useCropSession.setState({ custom: false, flipped: false, constrain: true });
  setCropDrawHorizonActive(drawHorizon);
  state.updateToolOptions({ cropAspectRatio: 'original' });
  state.setActiveTool('crop');
  // An angle that was said leaves no horizon to draw.
  if (!start('canvas', opener, true, drawHorizon)) {
    useCropSession.setState({
      custom: previousSession.custom,
      flipped: previousSession.flipped,
      constrain: previousSession.constrain,
      turnTo: previousSession.turnTo,
    });
    setCropDrawHorizonActive(previousDrawHorizon);
    state.updateToolOptions({ cropAspectRatio: previousRatio });
    state.setActiveTool(previousTool);
    return false;
  }
  return true;
}

/** Answer to a program that invokes one of the crop preview tool options: the frame only previews until applied. */
export const CROP_PREVIEW_AUTOMATION_NOTE = 'The frame stands on the photo; nothing is cut yet. To cut at once, use Crop to Shape.';
/** Answer to a program that invokes Straighten: the frame only previews until applied. */
export const STRAIGHTEN_PREVIEW_AUTOMATION_NOTE = 'The frame stands on the photo; nothing is cut yet. To turn at once, use Rotate Image by Angle.';

export function cropPresetCommands(
  start: StartPreview | undefined,
  hasDocument = !!useEditorStore.getState().document,
  aliasKeywords?: AliasKeywords,
): PaletteCommand[] {
  const enabled = hasDocument && !!start;
  const presets: PaletteCommand[] = CROP_PRESETS.filter(preset => preset.value !== 'free').map(preset => ({
    id: `tool-options:crop:${preset.id}`,
    title: preset.title,
    group: 'Tool Options',
    managesFocusOnClose: true,
    enabled,
    ...(enabled ? {} : { disabledReason: menuCommandsCopy.openOrCreateDocument }),
    run: () => (selectCropPreset(preset.value, start) ? CROP_PREVIEW_AUTOMATION_NOTE : false),
  }));
  presets.push({
    id: 'tool-options:crop:straighten',
    title: STRAIGHTEN_TOOL_COMMAND_TITLE,
    group: 'Tool Options',
    keywords: aliasKeywords?.(STRAIGHTEN_TOOL_COMMAND_TITLE),
    managesFocusOnClose: true,
    enabled,
    ...(enabled ? {} : { disabledReason: menuCommandsCopy.openOrCreateDocument }),
    run: () => (selectStraightenTool(start) ? STRAIGHTEN_PREVIEW_AUTOMATION_NOTE : false),
  });
  return presets;
}
