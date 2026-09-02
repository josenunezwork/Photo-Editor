import { layerRowMetaText, layerRowMetaTooltip } from '@/lib/layer/layerMeta';
import { selectionBoundsFootprintPercent } from '@/lib/selection/selectionHud';
import type { Selection } from '@/model/Selection';
import type { Layer } from '@/model/Layer';
import { TOOL_SHORTCUTS } from '@/lib/shell/keymap';
import { vectorLayerKindLabel } from '@/lib/vector/vectorLayer';
import { normalizeEffectComparisonSplit } from '@/lib/effect/effectComparison';
import type { PickedColorReadout, ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import { toolStatusLabel } from '@/model/toolRegistry';
import { colorSettingsSummary, type DocumentColorSettings } from '@/lib/image/colorProfile';

export interface StatusBarMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

export interface PickerStatusBarMeta extends StatusBarMeta {
  swatchHex: string | null;
}

type PickerStatusOptions = Pick<ToolOptionsState, 'pickerSampleMerged' | 'pickerSampleSize' | 'pickerTarget'>;
interface PickerStatusColors {
  backgroundColor: string;
  foregroundColor: string;
}

const RAD_TO_DEG = 180 / Math.PI;

function rounded(value: number, fractionDigits = 0): string {
  const multiplier = 10 ** fractionDigits;
  const next = Math.round(value * multiplier) / multiplier;
  return Number.isInteger(next) ? next.toString() : next.toFixed(fractionDigits);
}

function zoomPercentLabel(zoom: number): string {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return Math.round(safeZoom * 100).toString() + '%';
}

function layerKindLabel(layer: Layer): string {
  if (layer.text) {
    return 'Text layer';
  }

  if (layer.vector) {
    return vectorLayerKindLabel(layer.vector);
  }

  if (layer.type === 'adjustment') {
    return 'Adjustment layer';
  }

  if (layer.type === 'group') {
    return 'Group layer';
  }

  return 'Raster layer';
}

function pickerTargetShortLabel(target: PickedColorReadout['target']): string {
  return target === 'foreground' ? 'FG' : 'BG';
}

function pickerTargetLongLabel(target: PickedColorReadout['target']): string {
  return target === 'foreground' ? 'foreground swatch' : 'background swatch';
}

function pickerSourceShortLabel(source: PickedColorReadout['source']): string {
  return source === 'merged' ? 'Merged' : 'Layer';
}

function pickerSourceLongLabel(source: PickedColorReadout['source']): string {
  return source === 'merged' ? 'visible merged composite' : 'active layer';
}

function pickerSampleSizeShortLabel(size: PickedColorReadout['sampleSize']): string {
  return size === 1 ? 'Point' : size.toString() + 'x' + size.toString();
}

function pickerSampleSizeLongLabel(size: PickedColorReadout['sampleSize']): string {
  return size === 1 ? 'point sample' : size.toString() + ' by ' + size.toString() + ' average';
}

function normalizedStatusHex(color: string): string {
  const trimmed = color.trim();
  return trimmed.length > 0 ? trimmed.toUpperCase() : '#000000';
}

function pickerTargetStatusColor(target: PickedColorReadout['target'], colors?: PickerStatusColors): string | null {
  if (!colors) {
    return null;
  }

  return normalizedStatusHex(target === 'foreground' ? colors.foregroundColor : colors.backgroundColor);
}

export function statusBarToolMeta(activeTool: ToolId): StatusBarMeta {
  // Status labels, not canonical labels: the bar is width-constrained, so `bucket` reads 'Bucket'
  // here while menus and the palette say 'Bucket Fill'. That divergence is declared in the registry
  // on purpose - do not "unify" it back to TOOL_LABELS.
  const label = toolStatusLabel(activeTool);
  const shortcut = TOOL_SHORTCUTS[activeTool];

  return {
    ariaLabel: 'Active tool: ' + label + ', shortcut ' + shortcut,
    label: label + ' (' + shortcut + ')',
    tooltip: label + ' tool - shortcut ' + shortcut,
  };
}

export function statusBarZoomMeta(zoom: number, coverageLabel?: string | null): StatusBarMeta {
  const label = zoomPercentLabel(zoom);
  const coverage = coverageLabel && coverageLabel !== 'No coverage' ? ', ' + coverageLabel : '';
  const coverageTooltip = coverageLabel && coverageLabel !== 'No coverage' ? ' - ' + coverageLabel : '';

  return {
    ariaLabel: 'Viewport zoom ' + label + coverage,
    label,
    tooltip: 'Viewport zoom ' + label + coverageTooltip,
  };
}

export function statusBarColorPipelineMeta(
  settings?: DocumentColorSettings,
  renderPrecision: 'float16' | 'uint8' | null = settings ? 'float16' : null,
): StatusBarMeta {
  if (settings) {
    const configuredSummary = colorSettingsSummary(settings);
    const summary = renderPrecision === 'uint8'
      ? configuredSummary.replace('16-bit float', '8-bit GPU fallback')
      : renderPrecision === 'float16'
        ? configuredSummary
        : configuredSummary.replace('16-bit float', 'render precision initializing');
    return {
      ariaLabel: 'Color pipeline: ' + summary,
      label: renderPrecision === 'uint8'
        ? 'RGB/Linear U8'
        : renderPrecision === 'float16'
          ? 'RGB/Linear F16'
          : 'RGB/Linear',
      tooltip: summary + ' - an embedded document-source profile is browser-converted to sRGB on import and retained in native project metadata; placed-layer originals are not retained',
    };
  }

  return {
    ariaLabel: 'Color pipeline: RGB linear-light compositing, sRGB display',
    label: 'RGB/Linear',
    tooltip: 'RGB pipeline - compositing and filters use linear-light RGB, then convert to sRGB for display',
  };
}

export function statusBarEffectComparisonMeta(
  enabled: boolean,
  split: number,
  peek: boolean,
): StatusBarMeta | null {
  if (!enabled && !peek) {
    return null;
  }

  if (peek) {
    return {
      ariaLabel: 'Before effects preview is active',
      label: 'Before effects',
      tooltip: 'Before effects preview - eligible effects and layer styles are temporarily bypassed',
    };
  }

  const splitPercent = Math.round(normalizeEffectComparisonSplit(split) * 100).toString() + '%';

  return {
    ariaLabel: 'Before and After effects comparison, split at ' + splitPercent,
    label: 'Before ' + splitPercent + ' · After',
    tooltip: 'Before effects on the left and After on the right - split at ' + splitPercent,
  };
}

export function statusBarLayerMeta(layer: Layer | null, groupChildCount?: number): StatusBarMeta {
  if (!layer) {
    return {
      ariaLabel: 'No active layer selected',
      label: 'No layer',
      tooltip: 'No active layer selected',
    };
  }

  const kind = layerKindLabel(layer);
  const rowMeta = layerRowMetaText(layer, groupChildCount);
  const groupDetail = layer.type === 'group' ? layerRowMetaTooltip(layer, groupChildCount) : null;
  const visibility = layer.visible ? 'visible' : 'hidden';
  const lockState = layer.locked ? 'locked' : 'unlocked';
  const label = layer.name + ' · ' + kind + ' · ' + rowMeta;
  const detailAriaSuffix = groupDetail ? ', ' + groupDetail : '';
  const detailTooltipSuffix = groupDetail ? ' - ' + groupDetail : '';

  return {
    ariaLabel: 'Active layer: ' + label + ', ' + visibility + ', ' + lockState + detailAriaSuffix,
    label,
    tooltip: 'Active layer ' + layer.name + ' - ' + kind + ' - ' + rowMeta + ' - ' + visibility + ' - ' + lockState + detailTooltipSuffix,
  };
}

export function statusBarTargetMeta(
  layer: Layer | null,
  editingMask: boolean,
  quickMaskActive: boolean,
): StatusBarMeta {
  if (quickMaskActive) {
    return {
      ariaLabel: 'Editing the selection mask in Quick Mask',
      label: 'Quick Mask',
      tooltip: 'Editing the selection mask in Quick Mask',
    };
  }

  if (!layer) {
    return {
      ariaLabel: 'No edit target selected',
      label: 'No target',
      tooltip: 'No edit target selected',
    };
  }

  if (editingMask && layer.hasMask) {
    if (!layer.maskEnabled) {
      return {
        ariaLabel: 'Editing disabled layer mask for ' + layer.name,
        label: 'Mask off',
        tooltip: 'Editing disabled layer mask for ' + layer.name + ' - enable the mask to affect compositing',
      };
    }

    return {
      ariaLabel: 'Editing layer mask for ' + layer.name,
      label: 'Mask',
      tooltip: 'Editing layer mask for ' + layer.name,
    };
  }

  return {
    ariaLabel: 'Editing pixels for ' + layer.name,
    label: 'Pixels',
    tooltip: 'Editing pixels for ' + layer.name,
  };
}

export function statusBarGeometryMeta(layer: Layer | null): StatusBarMeta | null {
  if (!layer) {
    return null;
  }

  const rotationDegrees = layer.rotation * RAD_TO_DEG;
  const position = 'x ' + rounded(layer.offset.x) + ', y ' + rounded(layer.offset.y);
  const size = rounded(layer.size.w) + ' x ' + rounded(layer.size.h) + ' px';
  const rotation = Math.abs(rotationDegrees) > 1e-6 ? ' · ' + rounded(rotationDegrees, 1) + ' deg' : '';
  const label = position + ' · ' + size + rotation;

  return {
    ariaLabel: 'Layer geometry for ' + layer.name + ': ' + label,
    label,
    tooltip: 'Layer geometry for ' + layer.name + ' - ' + label,
  };
}

export function statusBarSelectionMeta(selection: Selection | null | undefined): StatusBarMeta {
  if (!selection?.bounds) {
    return {
      ariaLabel: 'No active selection',
      label: 'No selection',
      tooltip: 'No active selection mask',
    };
  }

  const bounds = selection.bounds;
  const size = bounds.w.toString() + ' x ' + bounds.h.toString() + ' px';
  const footprintPercent = selectionBoundsFootprintPercent(bounds, selection);
  const footprint = footprintPercent + ' canvas';
  const feather = selection.feather > 0 ? ' · feather ' + rounded(selection.feather, 1) + ' px' : '';
  const label = size + ' · ' + footprint + feather;
  const origin = 'x ' + bounds.x.toString() + ', y ' + bounds.y.toString();

  return {
    ariaLabel: 'Selection bounds: ' + size + ', footprint ' + footprintPercent + ' of canvas' +
      (selection.feather > 0 ? ', feather ' + rounded(selection.feather, 1) + ' px' : '') +
      ' at ' + origin,
    label,
    tooltip: 'Selection bounds ' + origin + ' - ' + size + ' - footprint ' + footprintPercent + ' of canvas' +
      (selection.feather > 0 ? ' - feather ' + rounded(selection.feather, 1) + ' px' : ''),
  };
}

export function statusBarPickerMeta(
  lastPickedColor: PickedColorReadout | null,
  options: PickerStatusOptions,
  colors?: PickerStatusColors,
): PickerStatusBarMeta {
  const configuredSource = options.pickerSampleMerged ? 'merged' : 'layer';

  if (!lastPickedColor) {
    const targetColor = pickerTargetStatusColor(options.pickerTarget, colors);
    const targetLongLabel = pickerTargetLongLabel(options.pickerTarget) + (targetColor ? ' ' + targetColor : '');
    const label = pickerTargetShortLabel(options.pickerTarget) +
      ' · ' + pickerSourceShortLabel(configuredSource) +
      ' · ' + pickerSampleSizeShortLabel(options.pickerSampleSize);

    return {
      ariaLabel: 'Next pick samples into the ' + targetLongLabel +
        ' from the ' + pickerSourceLongLabel(configuredSource) +
        ' using a ' + pickerSampleSizeLongLabel(options.pickerSampleSize),
      label,
      swatchHex: targetColor,
      tooltip: 'Next pick: ' + targetLongLabel +
        ' - ' + pickerSourceLongLabel(configuredSource) +
        ' - ' + pickerSampleSizeLongLabel(options.pickerSampleSize),
    };
  }

  const hex = lastPickedColor.hex.toUpperCase();
  const label = hex + ' to ' + pickerTargetShortLabel(lastPickedColor.target) +
    ' · ' + pickerSourceShortLabel(lastPickedColor.source) +
    ' · ' + pickerSampleSizeShortLabel(lastPickedColor.sampleSize) +
    ' · x ' + lastPickedColor.x.toString() + ', y ' + lastPickedColor.y.toString();

  return {
    ariaLabel: 'Last picked color ' + hex + ' into the ' + pickerTargetLongLabel(lastPickedColor.target) +
      ' from the ' + pickerSourceLongLabel(lastPickedColor.source) +
      ' using a ' + pickerSampleSizeLongLabel(lastPickedColor.sampleSize) +
      ' at x ' + lastPickedColor.x.toString() + ', y ' + lastPickedColor.y.toString(),
    label,
    swatchHex: hex,
    tooltip: 'Last pick: ' + hex +
      ' - ' + pickerTargetLongLabel(lastPickedColor.target) +
      ' - ' + pickerSourceLongLabel(lastPickedColor.source) +
      ' - ' + pickerSampleSizeLongLabel(lastPickedColor.sampleSize) +
      ' - x ' + lastPickedColor.x.toString() + ', y ' + lastPickedColor.y.toString(),
  };
}
