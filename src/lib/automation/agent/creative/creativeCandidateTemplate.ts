import { isExactDataRecord } from '@/lib/automation/guards';
import { CREATIVE_TEMPERATURE_MIN_PERMILLE_V1, CREATIVE_TEMPERATURE_MAX_PERMILLE_V1, type CreativeTypedCandidateV1 } from './creativeSessionTypes';

function keys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  return Object.keys(value).length === expected.length && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}
function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
function temperature(value: unknown): value is number {
  return integer(value, CREATIVE_TEMPERATURE_MIN_PERMILLE_V1, CREATIVE_TEMPERATURE_MAX_PERMILLE_V1);
}

export function parseCreativeTypedCandidateV1(input: unknown): CreativeTypedCandidateV1 | null {
  try {
    if (!isExactDataRecord(input)) return null;
    switch (input.templateId) {
      case 'temperature-v1':
        return keys(input, ['templateId', 'temperaturePermille']) && temperature(input.temperaturePermille)
          ? Object.freeze({ templateId: input.templateId, temperaturePermille: input.temperaturePermille }) : null;
      case 'exposure-v1':
        return keys(input, ['templateId', 'exposureMilliEv']) && integer(input.exposureMilliEv, -2000, 2000)
          ? Object.freeze({ templateId: input.templateId, exposureMilliEv: input.exposureMilliEv }) : null;
      case 'exposure-temperature-v1':
        return keys(input, ['templateId', 'exposureMilliEv', 'temperaturePermille']) && integer(input.exposureMilliEv, -2000, 2000) && temperature(input.temperaturePermille)
          ? Object.freeze({ templateId: input.templateId, exposureMilliEv: input.exposureMilliEv, temperaturePermille: input.temperaturePermille }) : null;
      case 'light-balance-v1':
        return keys(input, ['templateId', 'balanceMillistops', 'liftMillistops']) && integer(input.balanceMillistops, -1000, 1000) && integer(input.liftMillistops, -1000, 1000)
          ? Object.freeze({ templateId: input.templateId, balanceMillistops: input.balanceMillistops, liftMillistops: input.liftMillistops }) : null;
      case 'warm-color': case 'tonal-contrast': case 'soft-detail':
        return keys(input, ['templateId']) ? Object.freeze({ templateId: input.templateId }) : null;
      default: return null;
    }
  } catch { return null; }
}

