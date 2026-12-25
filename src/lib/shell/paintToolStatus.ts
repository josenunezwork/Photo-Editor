import { healEffectiveDiameter, healEffectiveHardness } from '@/lib/shell/healReadout';
import type { DodgeBurnRange, ToolId } from '@/model/EditorValueTypes';
import { toolHasFamily, toolPaintChipLabel } from '@/model/toolRegistry';
import type { PaintToolOptions } from './toolOptionControls';

const roundedPercent = (value: number) => Math.round(value).toString() + '%';

/**
 * The tonal range a Dodge/Burn stroke targets, in the words its own ToggleGroup
 * renders. Kept module-private: nothing outside this
 * module prints the range.
 */
const DODGE_BURN_RANGE_LABELS: Record<DodgeBurnRange, string> = {
  shadows: 'Shadows',
  midtones: 'Midtones',
  highlights: 'Highlights',
};

export function paintToolStatusText(activeTool: ToolId, options: PaintToolOptions): string | null {
  if (!toolHasFamily(activeTool, 'paint-dab')) {
    return null;
  }

  // Heal states the hardness the dab paints with (clamped like the slider), not the stored number.
  const hardness = activeTool === 'pencil' ? 100 : Math.round(activeTool === 'heal' ? healEffectiveHardness(options.healHardness, options.healAutomatic === true) : options.brushHardness);
  // Heal repairs at most `HEAL_MAX_DIAMETER`, so the chip states the footprint
  // the click reaches rather than the number the Size slider is parked on.
  const statedSize = activeTool === 'heal' ? healEffectiveDiameter(options.brushSize, options.healAutomatic === true) : options.brushSize;
  const parts = [
    'Size ' + Math.round(statedSize).toString() + ' px',
    (activeTool === 'brush' && options.brushTipId) || (activeTool === 'eraser' && options.eraserTipId) ? 'Image tip' : 'Hardness ' + hardness.toString() + '%',
    'Opacity ' + roundedPercent(options.brushOpacity),
    'Flow ' + roundedPercent(options.brushFlow),
    'Spacing ' + Math.round(options.brushSpacing).toString() + '%',
  ];

  switch (activeTool) {
    case 'brush': case 'pencil': case 'eraser': case 'historyBrush':
      break;
    case 'dodgeBurn':
      parts.unshift(options.dodgeBurnMode === 'burn' ? 'Burn' : 'Dodge', DODGE_BURN_RANGE_LABELS[options.dodgeBurnRange ?? 'midtones'], 'Exposure ' + roundedPercent(options.dodgeBurnExposure ?? 50));
      break;
    case 'sponge':
      parts.unshift(options.spongeMode === 'desaturate' ? 'Desaturate' : 'Saturate', 'Rate ' + roundedPercent(options.spongeRate ?? 50));
      break;
    case 'blurSharpen':
      parts.unshift(options.blurSharpenMode === 'sharpen' ? 'Sharpen' : 'Blur', 'Rate ' + roundedPercent(options.blurSharpenRate ?? 50));
      break;
    case 'smudge':
      parts.splice(2, 2);
      parts.unshift('Smudge', 'Rate ' + roundedPercent(options.smudgeRate ?? 50));
      break;
    // Heal has no Flow or Spacing, and only Sampled healing has a source to align.
    case 'heal':
      parts.splice(3, 2);
      if (options.healAutomatic === false) parts.push(options.cloneAligned ? 'Aligned' : 'Same spot');
      parts.push(options.cloneSampleMerged ? 'All layers' : 'This layer');
      break;
    case 'clone':
      parts.push(options.cloneAligned ? 'Aligned' : 'Same spot');
      parts.push(options.cloneSampleMerged ? 'All layers' : 'This layer');
      break;
    default:
      // A new paint tool stops the type check here until its settings are worded.
      return activeTool satisfies never;
  }

  return parts.join(' · ');
}

export function paintToolStatusLabel(activeTool: ToolId): string | null {
  return toolPaintChipLabel(activeTool);
}
