import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageCompositionPlan } from './compositionTypes';

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const text = (value: unknown, maximum = 300): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
const finite = (value: unknown, minimum: number, maximum: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
const name = (value: unknown): value is string => text(value, 80);
const color = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
const fixedNumbers = (value: unknown, length: number, minimum: number, maximum: number): readonly number[] | null => {
  if (!Array.isArray(value) || value.length !== length || !value.every(item => finite(item, minimum, maximum))) return null;
  return value;
};

const colorBalanceValues = (value: unknown): readonly [number, number, number] | null => {
  const values = readDenseDataArray(value, 3);
  if (!values || values.length !== 3) return null;
  const [shadows, midtones, highlights] = values;
  return finite(shadows, -1, 1) && finite(midtones, -1, 1) && finite(highlights, -1, 1) ? [shadows, midtones, highlights] : null;
};

export function parseGeneralImageCompositionPlan(value: unknown): GeneralImageCompositionPlan | null {
  const adjustment = readExactDataRecord(value, { required: ['kind', 'regionId', 'adjustment', 'values', 'name'] });
  if (adjustment?.kind === 'masked-adjustment' && typeof adjustment.regionId === 'string' && ID.test(adjustment.regionId) && name(adjustment.name)) {
    const values = readExactDataRecord(adjustment.values, adjustment.adjustment === 'color-balance'
      ? { required: ['cyanRed', 'magentaGreen', 'yellowBlue', 'preserveLuminosity'] }
      : adjustment.adjustment === 'hue-saturation'
      ? { required: ['hue', 'saturation', 'lightness', 'overlap'] }
      : adjustment.adjustment === 'brightness-contrast'
        ? { required: ['brightness', 'contrast'] }
        : adjustment.adjustment === 'gaussian-blur'
          ? { required: ['stdDevX', 'stdDevY'] }
          : { required: [] });
    if (!values) return null;
    if (adjustment.adjustment === 'brightness-contrast' && finite(values.brightness, -1, 1) && finite(values.contrast, -1, 1)) return { kind: 'masked-adjustment', regionId: adjustment.regionId, adjustment: 'brightness-contrast', values: { brightness: values.brightness, contrast: values.contrast }, name: adjustment.name };
    if (adjustment.adjustment === 'gaussian-blur' && finite(values.stdDevX, 0, 300) && finite(values.stdDevY, 0, 300)) return { kind: 'masked-adjustment', regionId: adjustment.regionId, adjustment: 'gaussian-blur', values: { stdDevX: values.stdDevX, stdDevY: values.stdDevY }, name: adjustment.name };
    if (adjustment.adjustment === 'color-balance') {
      const cyanRed = colorBalanceValues(values.cyanRed), magentaGreen = colorBalanceValues(values.magentaGreen), yellowBlue = colorBalanceValues(values.yellowBlue);
      return cyanRed && magentaGreen && yellowBlue && values.preserveLuminosity === true
        ? { kind: 'masked-adjustment', regionId: adjustment.regionId, adjustment: 'color-balance', values: { cyanRed, magentaGreen, yellowBlue, preserveLuminosity: true }, name: adjustment.name } : null;
    }
    const hue = fixedNumbers(values.hue, 7, -1, 1); const saturation = fixedNumbers(values.saturation, 7, -1, 1); const lightness = fixedNumbers(values.lightness, 7, -1, 1);
    if (adjustment.adjustment === 'hue-saturation' && hue && saturation && lightness && finite(values.overlap, 0, 1)) return { kind: 'masked-adjustment', regionId: adjustment.regionId, adjustment: 'hue-saturation', values: { hue, saturation, lightness, overlap: values.overlap }, name: adjustment.name };
    return null;
  }
  const cutout = readExactDataRecord(value, { required: ['kind', 'regionId', 'name'] });
  if (cutout?.kind === 'source-cutout' && typeof cutout.regionId === 'string' && ID.test(cutout.regionId) && name(cutout.name)) return { kind: 'source-cutout', regionId: cutout.regionId, name: cutout.name };
  const textBehind = readExactDataRecord(value, { required: ['kind', 'regionId', 'text', 'color', 'fontSize', 'x', 'y', 'name'] });
  if (textBehind?.kind === 'text-behind-subject' && typeof textBehind.regionId === 'string' && ID.test(textBehind.regionId) && text(textBehind.text, 500) && color(textBehind.color) && finite(textBehind.fontSize, 6, 512) && finite(textBehind.x, -4_194_304, 4_194_304) && finite(textBehind.y, -4_194_304, 4_194_304) && name(textBehind.name)) return { kind: 'text-behind-subject', regionId: textBehind.regionId, text: textBehind.text, color: textBehind.color, fontSize: textBehind.fontSize, x: textBehind.x, y: textBehind.y, name: textBehind.name };
  const transform = readExactDataRecord(value, { required: ['kind', 'regionId', 'x', 'y', 'scale', 'rotation', 'name'] });
  return transform?.kind === 'layer-transform' && typeof transform.regionId === 'string' && ID.test(transform.regionId) && finite(transform.x, -4_194_304, 4_194_304) && finite(transform.y, -4_194_304, 4_194_304) && finite(transform.scale, 0.01, 100) && finite(transform.rotation, -360, 360) && name(transform.name)
    ? { kind: 'layer-transform', regionId: transform.regionId, x: transform.x, y: transform.y, scale: transform.scale, rotation: transform.rotation, name: transform.name }
    : null;
}
