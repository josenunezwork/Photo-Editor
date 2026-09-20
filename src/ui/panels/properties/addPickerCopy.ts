/** Copy and ids shared by the Inspector's keyboard-filtered Add pickers. */

export const ADJUSTMENT_PICKER_ACTIVE_OPTION_ID = 'adjustment-picker-active-option';
export const LAYER_STYLE_PICKER_ACTIVE_OPTION_ID = 'layer-style-picker-active-option';
export const LUT_IMPORT_ACTION_LABEL = 'Import 3D LUT…';
export const LUT_IMPORT_INPUT_LABEL = 'Import 3D LUT';
export const LUT_IMPORT_AVAILABLE_TOOLTIP = 'Import a local 3D LUT file';
export const LUT_IMPORT_UNAVAILABLE_ERROR = 'Select a raster or adjustment layer before importing a 3D LUT.';
export const LUT_IMPORT_UNAVAILABLE_TOOLTIP = 'Select a raster or adjustment layer to import a 3D LUT';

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
