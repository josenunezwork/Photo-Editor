import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageCompositionPlan } from './compositionTypes';

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const text = (value: unknown, maximum = 300): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
const finite = (value: unknown, minimum: number, maximum: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
const name = (value: unknown): value is string => text(value, 80);
const color = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

export function parseGeneralImageCompositionPlan(value: unknown): GeneralImageCompositionPlan | null {
  const adjustment = readExactDataRecord(value, { required: ['kind', 'regionId', 'adjustment', 'values', 'name'] });
  if (adjustment?.kind === 'masked-adjustment' && ID.test(String(adjustment.regionId)) && ['hue-saturation', 'brightness-contrast', 'gaussian-blur'].includes(String(adjustment.adjustment)) && name(adjustment.name) && adjustment.values !== null && typeof adjustment.values === 'object' && !Array.isArray(adjustment.values)) {
    const values = Object.entries(adjustment.values as Record<string, unknown>);
    return values.length > 0 && values.length <= 8 && values.every(([key, item]) => /^[a-z][a-z0-9-]{0,40}$/.test(key) && finite(item, -10_000, 10_000)) ? { kind: 'masked-adjustment', regionId: adjustment.regionId as string, adjustment: adjustment.adjustment as 'hue-saturation' | 'brightness-contrast' | 'gaussian-blur', values: Object.fromEntries(values) as Record<string, number>, name: adjustment.name } : null;
  }
  const cutout = readExactDataRecord(value, { required: ['kind', 'regionId', 'name'] });
  if (cutout?.kind === 'source-cutout' && ID.test(String(cutout.regionId)) && name(cutout.name)) return { kind: 'source-cutout', regionId: cutout.regionId as string, name: cutout.name };
  const textBehind = readExactDataRecord(value, { required: ['kind', 'regionId', 'text', 'color', 'fontSize', 'x', 'y', 'name'] });
  if (textBehind?.kind === 'text-behind-subject' && ID.test(String(textBehind.regionId)) && text(textBehind.text, 500) && color(textBehind.color) && finite(textBehind.fontSize, 6, 512) && finite(textBehind.x, -4_194_304, 4_194_304) && finite(textBehind.y, -4_194_304, 4_194_304) && name(textBehind.name)) return { kind: 'text-behind-subject', regionId: textBehind.regionId as string, text: textBehind.text, color: textBehind.color, fontSize: textBehind.fontSize, x: textBehind.x, y: textBehind.y, name: textBehind.name };
  const transform = readExactDataRecord(value, { required: ['kind', 'regionId', 'x', 'y', 'scale', 'rotation', 'name'] });
  return transform?.kind === 'layer-transform' && ID.test(String(transform.regionId)) && finite(transform.x, -4_194_304, 4_194_304) && finite(transform.y, -4_194_304, 4_194_304) && finite(transform.scale, 0.01, 100) && finite(transform.rotation, -360, 360) && name(transform.name)
    ? { kind: 'layer-transform', regionId: transform.regionId as string, x: transform.x, y: transform.y, scale: transform.scale, rotation: transform.rotation, name: transform.name }
    : null;
}
