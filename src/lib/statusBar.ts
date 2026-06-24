import { layerRowMetaText } from '@/lib/layerMeta';
import type { Selection } from '@/model/Selection';
import type { Layer } from '@/model/Layer';
import { TOOL_SHORTCUTS } from '@/lib/keymap';
import type { PickedColorReadout, ToolId, ToolOptionsState } from '@/state/editorStore';

export interface StatusBarMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

export interface PickerStatusBarMeta extends StatusBarMeta {
  swatchHex: string | null;
}

type PickerStatusOptions = Pick<ToolOptionsState, 'pickerSampleMerged' | 'pickerSampleSize' | 'pickerTarget'>;

const RAD_TO_DEG = 180 / Math.PI;

const TOOL_LABELS: Record<ToolId, string> = {
  move: 'Move',
  transform: 'Free Transform',
  marquee: 'Marquee',
  lasso: 'Lasso',
  wand: 'Magic Wand',
  crop: 'Crop',
  brush: 'Brush',
  pencil: 'Pencil',
  eraser: 'Eraser',
  bucket: 'Bucket',
  gradient: 'Gradient',
  clone: 'Clone',
  liquify: 'Liquify',
  text: 'Text',
  picker: 'Color Picker',
  zoom: 'Zoom',
  hand: 'Hand',
};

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

export function statusBarToolMeta(activeTool: ToolId): StatusBarMeta {
  const label = TOOL_LABELS[activeTool];
  const shortcut = TOOL_SHORTCUTS[activeTool];

  return {
    ariaLabel: 'Active tool: ' + label + ', shortcut ' + shortcut,
    label: label + ' (' + shortcut + ')',
    tooltip: label + ' tool - shortcut ' + shortcut,
  };
}

export function statusBarZoomMeta(zoom: number): StatusBarMeta {
  const label = zoomPercentLabel(zoom);

  return {
    ariaLabel: 'Viewport zoom ' + label,
    label,
    tooltip: 'Viewport zoom ' + label,
  };
}

export function statusBarColorPipelineMeta(): StatusBarMeta {
  return {
    ariaLabel: 'Color pipeline: RGB linear-light compositing, sRGB display',
    label: 'RGB/Linear',
    tooltip: 'RGB pipeline - compositing and filters use linear-light RGB, then convert to sRGB for display',
  };
}

export function statusBarLayerMeta(layer: Layer | null): StatusBarMeta {
  if (!layer) {
    return {
      ariaLabel: 'No active layer selected',
      label: 'No layer',
      tooltip: 'No active layer selected',
    };
  }

  const kind = layerKindLabel(layer);
  const rowMeta = layerRowMetaText(layer);
  const visibility = layer.visible ? 'visible' : 'hidden';
  const lockState = layer.locked ? 'locked' : 'unlocked';
  const label = layer.name + ' · ' + kind + ' · ' + rowMeta;

  return {
    ariaLabel: 'Active layer: ' + label + ', ' + visibility + ', ' + lockState,
    label,
    tooltip: 'Active layer ' + layer.name + ' - ' + kind + ' - ' + rowMeta + ' - ' + visibility + ' - ' + lockState,
  };
}

export function statusBarTargetMeta(layer: Layer | null, editingMask: boolean): StatusBarMeta {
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
  const feather = selection.feather > 0 ? ' · feather ' + rounded(selection.feather, 1) + ' px' : '';
  const label = size + feather;
  const origin = 'x ' + bounds.x.toString() + ', y ' + bounds.y.toString();

  return {
    ariaLabel: 'Selection bounds: ' + label + ' at ' + origin,
    label,
    tooltip: 'Selection bounds ' + origin + ' - ' + label,
  };
}

export function statusBarPickerMeta(
  lastPickedColor: PickedColorReadout | null,
  options: PickerStatusOptions,
): PickerStatusBarMeta {
  const configuredSource = options.pickerSampleMerged ? 'merged' : 'layer';

  if (!lastPickedColor) {
    const label = pickerTargetShortLabel(options.pickerTarget) +
      ' · ' + pickerSourceShortLabel(configuredSource) +
      ' · ' + pickerSampleSizeShortLabel(options.pickerSampleSize);

    return {
      ariaLabel: 'Next pick samples into the ' + pickerTargetLongLabel(options.pickerTarget) +
        ' from the ' + pickerSourceLongLabel(configuredSource) +
        ' using a ' + pickerSampleSizeLongLabel(options.pickerSampleSize),
      label,
      swatchHex: null,
      tooltip: 'Next pick: ' + pickerTargetLongLabel(options.pickerTarget) +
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
