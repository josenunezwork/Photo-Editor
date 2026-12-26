/** Copy and ids shared by the Inspector's keyboard-filtered Add pickers. */

export const ADJUSTMENT_PICKER_ACTIVE_OPTION_ID = 'adjustment-picker-active-option';
export const LAYER_STYLE_PICKER_ACTIVE_OPTION_ID = 'layer-style-picker-active-option';
export const LUT_IMPORT_ACTION_LABEL = 'Import 3D LUT…';
export const LUT_IMPORT_INPUT_LABEL = 'Import 3D LUT';
export const LUT_IMPORT_AVAILABLE_TOOLTIP = 'Import a local 3D LUT file';
export const LUT_IMPORT_UNAVAILABLE_ERROR = 'Select a raster or adjustment layer before importing a 3D LUT.';
export const LUT_IMPORT_SIZE_ERROR = 'This LUT is empty or larger than 2 MiB. Your photo is unchanged. Choose another LUT.';
export const LUT_IMPORT_CHANGED_ERROR = 'The document changed during import. The LUT was not added. Choose the file again.';
export const LUT_IMPORT_FAILED = 'The LUT could not be read. Your photo is unchanged. Check the file or choose another LUT.';
export const LUT_IMPORT_UNAVAILABLE_TOOLTIP = 'Select a raster or adjustment layer to import a 3D LUT';

export function lutImportedMessage(title: string | null | undefined): string {
  const clean = title?.trim();
  return clean ? `Imported 3D LUT “${clean}”.` : 'Imported 3D LUT.';
}

export function lutImportFailedMessage(reason: string | null): string {
  if (!reason) return LUT_IMPORT_FAILED;
  const sizeRange = /^LUT_3D_SIZE must be between 2 and (\d+)\.$/.exec(reason);
  if (sizeRange) {
    return `This color table size is not supported (2 to ${sizeRange[1]} steps supported). Export a standard 3D .cube file and try again. Your photo is unchanged.`;
  }
  if (reason === '1D LUTs are not supported.') {
    return '1D color tables are not supported. Choose a 3D .cube file instead. Your photo is unchanged.';
  }
  if (/LUT_3D_SIZE|DOMAIN_MIN|DOMAIN_MAX|TITLE/.test(reason)) {
    return 'This .cube file could not be read as a 3D color table. Export a standard 3D .cube file and try again. Your photo is unchanged.';
  }
  return `${reason} Your photo is unchanged.`;
}
export const ADJUSTMENT_PICKER_ROUTE_LABEL = 'Adjustment layer';

/** On the photo while a neutral adjustment is tried: adding it starts from no change, not from this example. */
export function adjustmentExampleLabel(opLabel: string): string {
  return opLabel + ' example, starts neutral';
}

export function adjustmentPickerPrimaryActionLabel(
  opLabel: string,
  layerName: string,
  description: string,
  canAddDirectly: boolean,
): string {
  const action = canAddDirectly
    ? `Add ${opLabel} to ${layerName}`
    : `Add ${opLabel} as an adjustment layer`;

  return `${action}. ${description}`;
}

export function adjustmentPickerNewLayerActionLabel(opLabel: string): string {
  return `Add ${opLabel} as an adjustment layer`;
}

export function adjustmentPickerActiveOptionAnnouncement(
  label: string | null,
  description: string | null,
  position: number,
  total: number,
  canAddDirectly: boolean,
): string {
  const announcement = addPickerActiveOptionAnnouncement(label, description, position, total);

  return label && description && total > 0 && !canAddDirectly
    ? announcement + ' Enter adds an adjustment layer.'
    : announcement;
}

export function addPickerActiveOptionAnnouncement(
  label: string | null,
  description: string | null,
  position: number,
  total: number,
): string {
  if (!label || !description || total === 0) {
    return 'No matching options.';
  }

  return label + ', ' + position.toString() + ' of ' + total.toString() + '. ' + description;
}
