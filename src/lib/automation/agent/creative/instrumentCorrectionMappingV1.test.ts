import { describe, expect, it } from 'vitest';
import { getOpDefinition } from '@/engine/ops/registry';
import { getCreativeCandidateTemperaturePermilleV1, getCreativeTreatmentStartingTemperaturePermilleV1, mapCreativeTemperatureV1, resolveCreativeCorrectionPhraseV1 } from './instrumentCorrectionMappingV1';
import type { CreativeCandidateRecordV1, CreativeCorrectionPhraseV1 } from './creativeSessionTypes';

const phrase: CreativeCorrectionPhraseV1 = {
  kind: 'correction-phrase', direction: 'less', target: 'region', preservation: 'keep-complement',
  semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'parent', referenceCandidateId: 'ref',
};

describe('creative correction numeric mapping', () => {
  it('reads only explicit temperature-bearing intents and the host-retained instrument tone', () => {
    const candidate: CreativeCandidateRecordV1 = {
      identity: { sessionId: 'session', candidateId: 'candidate', parentCandidateId: null, referenceCandidateId: 'ref', intentRevision: 1, sequence: 1,
        source: { documentId: 'doc', revision: 0, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot' } },
      intent: { kind: 'whole-photo', treatment: { templateId: 'exposure-temperature-v1', exposureMilliEv: 100, temperaturePermille: -40 } },
      recipeDigest: 'digest', region: null, ownership: { semanticEditId: 'edit', referenceCandidateId: 'ref', operation: 'whole-photo-catalog',
        baseLayerId: 'base', baseEffectId: 'effect', correctionLayerId: null, correctionEffectId: null, regionAcceptanceId: null, nodeFingerprint: 'fingerprint', status: 'candidate' },
    };
    expect(getCreativeCandidateTemperaturePermilleV1(candidate)).toBe(-40);
    expect(getCreativeCandidateTemperaturePermilleV1({ ...candidate, intent: { kind: 'whole-photo', treatment: { templateId: 'tonal-contrast' } } })).toBeNull();
    const instrument: CreativeCandidateRecordV1 = { ...candidate, intent: { kind: 'light-balance', target: 'both-regions', balanceMillistops: 0, liftMillistops: 0,
      semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'parent', referenceCandidateId: 'ref' } };
    expect(getCreativeCandidateTemperaturePermilleV1(instrument)).toBeNull();
    expect(getCreativeCandidateTemperaturePermilleV1({ ...instrument, regionalTemperaturePermille: 80 })).toBe(80);
  });
  it('starts regional warmth neutrally when the frozen treatment has no temperature field', () => {
    expect(getCreativeTreatmentStartingTemperaturePermilleV1({ templateId: 'tonal-contrast' })).toBe(0);
    expect(getCreativeTreatmentStartingTemperaturePermilleV1({ templateId: 'warm-color' })).toBe(180);
    expect(getCreativeTreatmentStartingTemperaturePermilleV1({ templateId: 'temperature-v1', temperaturePermille: -120 })).toBe(-120);
    expect(getCreativeTreatmentStartingTemperaturePermilleV1({ templateId: 'temperature-v1', temperaturePermille: 1001 })).toBeNull();
  });
  it('maps exact integers to registry bounds without coercion or rounding', () => {
    const registry = getOpDefinition('color-temperature').params.find(param => param.name === 'temperature');
    expect(registry).toMatchObject({ min: -1, max: 1 });
    expect(mapCreativeTemperatureV1(-1000)).toEqual({ temperature: -1, tint: 0 });
    expect(mapCreativeTemperatureV1(80)).toEqual({ temperature: 0.08, tint: 0 });
    expect(mapCreativeTemperatureV1(1000)).toEqual({ temperature: 1, tint: 0 });
    for (const value of [NaN, Infinity, -Infinity, 0.5, -1001, 1001]) expect(mapCreativeTemperatureV1(value)).toBeNull();
  });
  it('moves the absolute coordinate one UI step and retains every binding', () => {
    expect(resolveCreativeCorrectionPhraseV1(phrase, 180)).toEqual({ code: 'compiled', request: {
      kind: 'correction', target: 'region', preservation: 'keep-complement', temperaturePermille: 170, tint: 0,
      semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'parent', referenceCandidateId: 'ref',
    } });
    expect(resolveCreativeCorrectionPhraseV1({ ...phrase, direction: 'more' }, 170)).toMatchObject({ request: { temperaturePermille: 180 } });
    expect(resolveCreativeCorrectionPhraseV1(phrase, 0)).toMatchObject({ request: { temperaturePermille: -10 } });
  });
  it('refuses unachievable movement instead of manufacturing a clamped change', () => {
    expect(resolveCreativeCorrectionPhraseV1(phrase, -1000)).toEqual({ code: 'refused', reason: 'unsupported-intent' });
    expect(resolveCreativeCorrectionPhraseV1({ ...phrase, direction: 'more' }, 1000)).toEqual({ code: 'refused', reason: 'unsupported-intent' });
    expect(resolveCreativeCorrectionPhraseV1(phrase, NaN)).toEqual({ code: 'refused', reason: 'invalid-input' });
  });
});
