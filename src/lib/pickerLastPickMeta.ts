import type { PickedColorReadout } from '@/model/EditorValueTypes';

export interface PickerLastPickMeta {
  ariaLabel: string;
  color: string;
  copyAriaLabel: string;
  copyTooltip: string;
  detail: string;
  label: string;
  oppositeAriaLabel: string;
  oppositeTarget: 'background' | 'foreground';
  oppositeTooltip: string;
  saveAriaLabel: string;
  saveTooltip: string;
  tooltip: string;
}

function pickerTargetGuideLabel(target: PickedColorReadout['target']): string {
  return target === 'foreground' ? 'Foreground swatch' : 'Background swatch';
}

function pickerTargetLowerGuideLabel(target: PickedColorReadout['target']): string {
  return target === 'foreground' ? 'foreground swatch' : 'background swatch';
}

function pickerSampleSizeGuideLabel(size: PickedColorReadout['sampleSize']): string {
  return size === 1 ? 'Point sample' : size.toString() + 'x' + size.toString() + ' average';
}

function pickerSampleSizeCompactLabel(size: PickedColorReadout['sampleSize']): string {
  return size === 1 ? 'Point' : size.toString() + 'x' + size.toString();
}

/** A tiny eager Menu Bar seam; the broader tool-status catalog stays lazy. */
export function pickerLastPickMeta(readout: PickedColorReadout | null): PickerLastPickMeta | null {
  if (!readout) return null;

  const color = readout.hex.trim().toUpperCase() || '#000000';
  const target = readout.target === 'foreground' ? 'FG' : 'BG';
  const source = readout.source === 'merged' ? 'Merged' : 'Layer';
  const sample = pickerSampleSizeCompactLabel(readout.sampleSize);
  const position = 'x ' + readout.x.toString() + ', y ' + readout.y.toString();
  const detail = target + ' · ' + source + ' · ' + sample + ' · ' + position;
  const oppositeTarget = readout.target === 'foreground' ? 'background' : 'foreground';
  const oppositeTargetLabel = pickerTargetLowerGuideLabel(oppositeTarget);

  return {
    ariaLabel: 'Last color picker sample: ' + color + ' into ' + pickerTargetGuideLabel(readout.target) +
      ' from ' + (readout.source === 'merged' ? 'merged composite' : 'active layer') +
      ' using ' + pickerSampleSizeGuideLabel(readout.sampleSize).toLowerCase() +
      ' at ' + position,
    color,
    copyAriaLabel: 'Copy last picked color ' + color + ' to clipboard',
    copyTooltip: 'Copy ' + color + ' to clipboard',
    detail,
    label: 'Last ' + color,
    oppositeAriaLabel: 'Send last picked color ' + color + ' to the ' + oppositeTargetLabel,
    oppositeTarget,
    oppositeTooltip: 'Send ' + color + ' to the ' + oppositeTargetLabel,
    saveAriaLabel: 'Save last picked color ' + color + ' to the saved palette',
    saveTooltip: 'Save ' + color + ' to the saved palette',
    tooltip: 'Last pick: ' + color + ' - ' + detail,
  };
}
