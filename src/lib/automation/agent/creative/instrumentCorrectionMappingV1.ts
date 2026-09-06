import {
  CREATIVE_TEMPERATURE_MAX_PERMILLE_V1,
  CREATIVE_TEMPERATURE_MIN_PERMILLE_V1,
  CREATIVE_TEMPERATURE_UI_STEP_V1,
  type CreativeCompileResultV1,
  type CreativeCandidateRecordV1,
  type CreativeCorrectionPhraseV1,
  type CreativeTemperatureParametersV1,
} from './creativeSessionTypes';

/** Copying a candidate's reviewed warmth never infers it from a displayed image. */
export function getCreativeCandidateTemperaturePermilleV1(candidate: CreativeCandidateRecordV1): number | null {
  const { intent } = candidate;
  let value: number | null;
  switch (intent.kind) {
    case 'initial': value = intent.templateId === 'cc-warm-evening-v1' ? 180 : null; break;
    case 'correction': value = intent.tint === 0 ? intent.temperaturePermille : null; break;
    case 'light-balance': value = candidate.regionalTemperaturePermille ?? null; break;
    case 'whole-photo': {
      const treatment = intent.treatment;
      switch (treatment.templateId) {
        case 'warm-color': value = 180; break;
        case 'temperature-v1': case 'exposure-temperature-v1': value = treatment.temperaturePermille; break;
        default: value = null;
      }
      break;
    }
  }
  return value !== null && mapCreativeTemperatureV1(value) !== null ? value : null;
}

/** CC4 is the single conversion from the reviewed integer value to engine units. */
export function mapCreativeTemperatureV1(temperaturePermille: number): CreativeTemperatureParametersV1 | null {
  if (!Number.isSafeInteger(temperaturePermille)
    || temperaturePermille < CREATIVE_TEMPERATURE_MIN_PERMILLE_V1
    || temperaturePermille > CREATIVE_TEMPERATURE_MAX_PERMILLE_V1) return null;
  return Object.freeze({ temperature: temperaturePermille / 1000, tint: 0 });
}

/** Phrase parsing/ownership belong to CC1; this resolves only its closed direction. */
export function resolveCreativeCorrectionPhraseV1(
  phrase: CreativeCorrectionPhraseV1,
  currentTemperaturePermille: number,
): CreativeCompileResultV1 {
  if (!phrase || phrase.kind !== 'correction-phrase' || phrase.target !== 'region'
    || phrase.preservation !== 'keep-complement'
    || (phrase.direction !== 'less' && phrase.direction !== 'more')
    || mapCreativeTemperatureV1(currentTemperaturePermille) === null) {
    return { code: 'refused', reason: 'invalid-input' };
  }
  const temperaturePermille = currentTemperaturePermille
    + (phrase.direction === 'less' ? -1 : 1) * CREATIVE_TEMPERATURE_UI_STEP_V1;
  if (mapCreativeTemperatureV1(temperaturePermille) === null) {
    return { code: 'refused', reason: 'unsupported-intent' };
  }
  return Object.freeze({
    code: 'compiled',
    request: Object.freeze({
      kind: 'correction',
      target: 'region',
      preservation: 'keep-complement',
      semanticEditId: phrase.semanticEditId,
      regionAcceptanceId: phrase.regionAcceptanceId,
      parentCandidateId: phrase.parentCandidateId,
      referenceCandidateId: phrase.referenceCandidateId,
      temperaturePermille,
      tint: 0,
    }),
  });
}
