import { describe, expect, it } from 'vitest';
import { getOpDefinition } from '@/engine/ops/registry';
import { mapCreativeTemperatureV1, resolveCreativeCorrectionPhraseV1 } from './instrumentCorrectionMappingV1';
import type { CreativeCorrectionPhraseV1 } from './creativeSessionTypes';

const phrase: CreativeCorrectionPhraseV1 = {
  kind: 'correction-phrase', direction: 'less', target: 'region', preservation: 'keep-complement',
  semanticEditId: 'edit', regionAcceptanceId: 'region', parentCandidateId: 'parent', referenceCandidateId: 'ref',
};

describe('creative correction numeric mapping', () => {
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
