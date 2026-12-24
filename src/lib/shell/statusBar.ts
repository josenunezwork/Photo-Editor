import { FIRST_RUN_EMPTY_COPY } from './firstRunEmptyCopy';
import { layerRowMetaText, layerTypeLabel } from '@/lib/layer/layerMeta';
import { layerRowMetaTooltip } from '@/lib/layer/layerPanelMeta';
import { quadTransform } from '@/lib/layer/layerQuad';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerContentFrame } from '@/lib/layer/layerContentGeometry';
import type { LayerDocumentBounds } from '@/lib/layer/layerTransform';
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

const RAD_TO_DEG = 180 / Math.PI;

function rounded(value: number, fractionDigits = 0): string {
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
): StatusBarMeta | null {
  if (!enabled && !peek) {
    return null;
  }

  if (peek) {
    return {
      ariaLabel: 'Showing Before, without effects',
      label: 'Before',
      tooltip: 'Showing the photo without effects',
    };
  }

  const splitPercent = Math.round(normalizeEffectComparisonSplit(split) * 100).toString() + '%';

  return {
    ariaLabel: 'Before and After comparison, split at ' + splitPercent,
    label: 'Before ' + splitPercent + ' · After',
    tooltip: 'Before, without effects, on the left; After on the right · split at ' + splitPercent,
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

  const kind = layerTypeLabel(layer);
  const rowMeta = layerRowMetaText(layer, groupChildCount);
  // What the Pro status bar PRINTS. Its layer segment renders 346px of text into
  // 184px of box, and two of the six tokens are `100%` and `Normal` — roughly
  // 79px spent saying a layer is ordinary. The Layers row has passed
  // `omitDefaults` for rounds; this was the one place the tokens were
  // unconditional. `rowMeta` above stays whole for what is SPOKEN and what the
  // tooltip shows, which are never truncated.
  const visibleMeta = layerRowMetaText(layer, groupChildCount, { omitDefaults: true, omitIconWords: false });
  const groupDetail = layer.type === 'group' ? layerRowMetaTooltip(layer, groupChildCount) : null;
  const visibility = layer.visible ? 'visible' : 'hidden';
  const lockState = layer.locked ? 'locked' : 'unlocked';
  const fullLabel = layer.name + ' · ' + kind + ' · ' + rowMeta;
  const label = layer.name + ' · ' + kind + ' · ' + visibleMeta;
  const detailAriaSuffix = groupDetail ? ', ' + groupDetail : '';
  const detailTooltipSuffix = groupDetail ? ' · ' + groupDetail : '';

  return {
    // From `fullLabel`, not `label`: the announcement has no width to run out of,
    // and building it from the shortened label would silently shorten it too.
    ariaLabel: 'Active layer: ' + fullLabel + ', ' + visibility + ', ' + lockState + detailAriaSuffix,
    label,
    tooltip: 'Active layer ' + layer.name + ' · ' + kind + ' · ' + rowMeta + ' · ' + visibility + ' · ' + lockState + detailTooltipSuffix,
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

/** `groupBounds` is where a group's layers sit; a group's own stored offset never moves, so it is not shown. */
export function statusBarGeometryMeta(layer: Layer | null, groupBounds: LayerDocumentBounds | null = null): StatusBarMeta | null {
  if (!layer) {
    return null;
  }

  if (layer.type === 'group') {
    if (!groupBounds) return null;
    const label = 'x ' + rounded(groupBounds.x) + ', y ' + rounded(groupBounds.y) + ' · ' + dimensionText(rounded(groupBounds.w), rounded(groupBounds.h));
    return { ariaLabel: 'Group contents for ' + layer.name + ': ' + label, label, tooltip: 'Group contents for ' + layer.name + ' · ' + label };
  }

  if (layer.type === 'raster' && quadTransform(layer)) {
    const bounds = layerContentBounds(layer);
    const position = 'x ' + rounded(bounds.x) + ', y ' + rounded(bounds.y);
    const size = dimensionText(rounded(bounds.w), rounded(bounds.h));

    return {
      ariaLabel: 'Perspective bounds for ' + layer.name + ': ' + position + ', ' + size,
      label: 'Perspective bounds · ' + position + ' · ' + size,
      tooltip: 'Perspective bounds for ' + layer.name + ' · ' + position + ' · ' + size,
    };
  }

  const rotationDegrees = layer.rotation * RAD_TO_DEG;
  const frame = layerContentFrame(layer);
  const position = 'x ' + rounded(frame.offset.x) + ', y ' + rounded(frame.offset.y);
  const size = dimensionText(rounded(frame.size.w), rounded(frame.size.h));
  const rotation = Math.abs(rotationDegrees) > 1e-6 ? ' · ' + rounded(rotationDegrees, 1) + '°' : '';
  const label = position + ' · ' + size + rotation;

  return {
    ariaLabel: 'Layer geometry for ' + layer.name + ': ' + label,
    label,
    tooltip: 'Layer geometry for ' + layer.name + ' · ' + label,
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
