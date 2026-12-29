import {
  CREATIVE_TEMPERATURE_MAX_PERMILLE_V1,
  CREATIVE_TEMPERATURE_MIN_PERMILLE_V1,
  type CreativeTemperatureParametersV1,
} from './creativeSessionTypes';

/** CC4 is the single conversion from the reviewed integer value to engine units. */
export function mapCreativeTemperatureV1(temperaturePermille: number): CreativeTemperatureParametersV1 | null {
  if (!Number.isSafeInteger(temperaturePermille)
    || temperaturePermille < CREATIVE_TEMPERATURE_MIN_PERMILLE_V1
    || temperaturePermille > CREATIVE_TEMPERATURE_MAX_PERMILLE_V1) return null;
  return Object.freeze({ temperature: temperaturePermille / 1000, tint: 0 });
}
