import { FIRST_RUN_EMPTY_COPY } from './firstRunEmptyCopy';
import { selectionBoundsFootprintPercent } from '@/lib/selection/selectionBarCopy';
import type { Selection } from '@/model/Selection';
import type { Layer } from '@/model/Layer';
import { normalizeEffectComparisonSplit } from '@/lib/effect/effectComparison';
import type { PickedColorReadout, ToolOptionsState } from '@/model/EditorValueTypes';
import { colorSettingsSummary, type DocumentColorSettings } from '@/lib/image/documentColorSettings';
import { dimensionText, gridText } from './copyFormat';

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

export function rounded(value: number, fractionDigits = 0): string {
  const multiplier = 10 ** fractionDigits;
  const next = Math.round(value * multiplier) / multiplier;
  return Number.isInteger(next) ? next.toString() : next.toFixed(fractionDigits);
}

function pickerTargetShortLabel(target: PickedColorReadout['target']): string {
  return target === 'foreground' ? 'FG' : 'BG';
}

function pickerTargetLongLabel(target: PickedColorReadout['target']): string {
  return target === 'foreground' ? 'foreground swatch' : 'background swatch';
}

function pickerSourceShortLabel(source: PickedColorReadout['source']): string {
  return source === 'merged' ? 'All layers' : 'This layer';
}

function pickerSourceLongLabel(source: PickedColorReadout['source']): string {
  return source === 'merged' ? 'visible merged composite' : 'active layer';
}

function pickerSampleSizeShortLabel(size: PickedColorReadout['sampleSize']): string {
  return size === 1 ? 'Point' : gridText(size);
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
      tooltip: summary + ' · an embedded document-source profile is browser-converted to sRGB on import and retained in native project metadata; placed-layer originals are not retained',
    };
  }

  return {
    ariaLabel: 'Color pipeline: RGB linear-light compositing, sRGB display',
    label: 'RGB/Linear',
    tooltip: 'RGB pipeline · compositing and filters use linear-light RGB, then convert to sRGB for display',
  };
}

export function statusBarEffectComparisonMeta(
  enabled: boolean,
  split: number,
  peek: boolean,
  /** Before is the photo as it was opened, not only the edited one without its effects. */
  asOpened = false,
): StatusBarMeta | null {
  const before = asOpened ? 'as it was opened' : 'without effects';
  if (!enabled && !peek) {
    return null;
  }

  if (peek) {
    return {
      ariaLabel: 'Showing Before, ' + before,
      label: 'Before',
      tooltip: 'Showing the photo ' + before,
    };
  }

  const splitPercent = Math.round(normalizeEffectComparisonSplit(split) * 100).toString() + '%';

  return {
    ariaLabel: 'Before and After comparison, split at ' + splitPercent,
    label: 'Before ' + splitPercent + ' · After',
    tooltip: 'Before, ' + before + ', on the left; After on the right · split at ' + splitPercent,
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
        tooltip: 'Editing disabled layer mask for ' + layer.name + ' · enable the mask to see it',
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

export function statusBarSelectionMeta(selection: Selection | null | undefined): StatusBarMeta {
  if (!selection?.bounds) {
    return {
      ariaLabel: 'No active selection',
      label: 'No selection',
      tooltip: FIRST_RUN_EMPTY_COPY.selectionHint,
    };
  }

  const bounds = selection.bounds;
  const size = dimensionText(bounds.w, bounds.h);
  const footprintPercent = selectionBoundsFootprintPercent(bounds, selection);
  // The percentage is the bounding box's share of the canvas, never the selected
  // area's. The visible label gets the compact phrasing because the field
  // truncates at 220 px; aria and the tooltip are not width-constrained and get
  // the full sentence.
  const footprint = 'box ' + footprintPercent + ' of canvas';
  const feather = selection.feather > 0 ? ' · feather ' + rounded(selection.feather, 1) + ' px' : '';
  const label = size + ' · ' + footprint + feather;
  const origin = 'x ' + bounds.x.toString() + ', y ' + bounds.y.toString();

  return {
    ariaLabel: 'Selection bounds: ' + size + ', bounding box covers ' + footprintPercent + ' of the canvas' +
      (selection.feather > 0 ? ', feather ' + rounded(selection.feather, 1) + ' px' : '') +
      ' at ' + origin,
    label,
    tooltip: 'Selection bounds ' + origin + ' · ' + size + ' · bounding box covers ' + footprintPercent + ' of the canvas' +
      (selection.feather > 0 ? ' · feather ' + rounded(selection.feather, 1) + ' px' : ''),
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
        ' · ' + pickerSourceLongLabel(configuredSource) +
        ' · ' + pickerSampleSizeLongLabel(options.pickerSampleSize),
    };
  }

  // The position stays out of the label: the live pointer readout beside it has the same shape.
  const hex = lastPickedColor.hex.toUpperCase();
  const label = hex + ' to ' + pickerTargetShortLabel(lastPickedColor.target) +
    ' · ' + pickerSourceShortLabel(lastPickedColor.source) +
    ' · ' + pickerSampleSizeShortLabel(lastPickedColor.sampleSize);

  return {
    ariaLabel: 'Last picked color ' + hex + ' into the ' + pickerTargetLongLabel(lastPickedColor.target) +
      ' from the ' + pickerSourceLongLabel(lastPickedColor.source) +
      ' using a ' + pickerSampleSizeLongLabel(lastPickedColor.sampleSize) +
      ' at x ' + lastPickedColor.x.toString() + ', y ' + lastPickedColor.y.toString(),
    label,
    swatchHex: hex,
    tooltip: 'Last pick: ' + hex +
      ' · ' + pickerTargetLongLabel(lastPickedColor.target) +
      ' · ' + pickerSourceLongLabel(lastPickedColor.source) +
      ' · ' + pickerSampleSizeLongLabel(lastPickedColor.sampleSize) +
      ' · x ' + lastPickedColor.x.toString() + ', y ' + lastPickedColor.y.toString(),
  };
}
