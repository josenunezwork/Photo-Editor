import type { AdjustmentParamValue } from '@/model/AdjustmentNode';

/** Three RGB vectors of exposure stops, for the centre and the two signed image axes. */
export type StudioLightField = readonly [number, number, number, number, number, number, number, number, number];

export function readStudioLightField(value: AdjustmentParamValue | undefined): StudioLightField | null {
  if (!Array.isArray(value) || value.length !== 9 || !value.every(Number.isFinite)) return null;
  for (let c = 0; c < 3; c++) {
    if (Math.abs(value[c]!) + Math.abs(value[c + 3]!) + Math.abs(value[c + 6]!) > 0.8) return null;
  }
  return value as unknown as StudioLightField;
}

/** A field measured in a crop remains bound to that rectangle when Keep places it on the document. */
export function studioLightFieldBounds(value: AdjustmentParamValue | undefined): readonly [number, number, number, number] {
  if (Array.isArray(value) && value.length === 4) {
    const [x, y, width, height] = value as [number, number, number, number];
    if (x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1.000001 && y + height <= 1.000001) {
      return [x, y, width, height];
    }
  }
  return [0, 0, 1, 1];
}
