import { describe, expect, it } from 'vitest';
import { creativeLightBalanceExposurePairMatchesCatalogV1, mapCreativeTypedCandidateV1 } from './instrumentCatalogV1';

describe('creative closed instrument catalog', () => {
  it('maps independent light axes into two regional exposures with fixed black level', () => {
    const map = (balanceMillistops: number, liftMillistops: number) => mapCreativeTypedCandidateV1({ templateId: 'light-balance-v1', balanceMillistops, liftMillistops }, ['inside', 'outside'])?.map(node => node.params);
    expect(map(1000, 0)).toEqual([{ exposure: 1, blackLevel: 0 }, { exposure: -1, blackLevel: 0 }]);
    expect(map(0, 1000)).toEqual([{ exposure: 1, blackLevel: 0 }, { exposure: 1, blackLevel: 0 }]);
    expect(map(1000, 1000)).toEqual([{ exposure: 2, blackLevel: 0 }, { exposure: 0, blackLevel: 0 }]);
    expect(map(-1000, -1000)).toEqual([{ exposure: -2, blackLevel: 0 }, { exposure: 0, blackLevel: 0 }]);
  });
  it('keeps composite provider effect order and maps every fixed direction exactly', () => {
    expect(mapCreativeTypedCandidateV1({ templateId: 'exposure-temperature-v1', exposureMilliEv: 250, temperaturePermille: -80 }, ['exposure', 'temp'])?.map(node => [node.type, node.params]))
      .toEqual([['exposure', { exposure: .25, blackLevel: 0 }], ['color-temperature', { temperature: -.08, tint: 0 }]]);
    expect(mapCreativeTypedCandidateV1({ templateId: 'warm-color' }, ['warm'])?.[0]?.params).toEqual({ temperature: .18, tint: 0 });
    expect(mapCreativeTypedCandidateV1({ templateId: 'tonal-contrast' }, ['tone'])?.[0]?.params).toEqual({ brightness: 0, contrast: .18 });
    expect(mapCreativeTypedCandidateV1({ templateId: 'soft-detail' }, ['detail'])?.[0]?.params).toEqual({ amount: -.18, radius: 42 });
  });
  it('recognizes only exact existing exposure pairs reproducible by the bounded catalog', () => {
    const pair = mapCreativeTypedCandidateV1({ templateId: 'light-balance-v1', balanceMillistops: 550, liftMillistops: 150 }, ['inside', 'outside'])!;
    expect(creativeLightBalanceExposurePairMatchesCatalogV1(pair[0], pair[1], 'inside', 'outside')).toBe(true);
    expect(creativeLightBalanceExposurePairMatchesCatalogV1({ ...pair[0]!, params: { exposure: 2, blackLevel: 0 } },
      { ...pair[1]!, params: { exposure: 2, blackLevel: 0 } }, 'inside', 'outside')).toBe(false);
    expect(creativeLightBalanceExposurePairMatchesCatalogV1({ ...pair[0]!, params: { exposure: .7000000000001, blackLevel: 0 } }, pair[1], 'inside', 'outside')).toBe(false);
    expect(creativeLightBalanceExposurePairMatchesCatalogV1({ ...pair[0]!, enabled: false }, pair[1], 'inside', 'outside')).toBe(false);
  });
  it('refuses noncanonical values and wrong effect identity cardinality', () => {
    expect(mapCreativeTypedCandidateV1({ templateId: 'light-balance-v1', balanceMillistops: 1001, liftMillistops: 0 }, ['a', 'b'])).toBeNull();
    expect(mapCreativeTypedCandidateV1({ templateId: 'exposure-v1', exposureMilliEv: NaN }, ['a'])).toBeNull();
    expect(mapCreativeTypedCandidateV1({ templateId: 'temperature-v1', temperaturePermille: 0 }, ['a', 'b'])).toBeNull();
    expect(mapCreativeTypedCandidateV1({ templateId: 'exposure-temperature-v1', exposureMilliEv: 0, temperaturePermille: 0 }, ['a', 'a'])).toBeNull();
  });
});
