import { describe, expect, it } from 'vitest';
import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { catalogueCheckGroupMembers, type CatalogueCheckEntry } from './useCatalogueCheckQueue';

const head = { headTileDocumentId: 't', revisionAtAdd: null, versionCount: 0 };
const entry = (ordinal: number, groupKey: string, decidable = true, kind: ProjectMethodNeedCheckGroupKind = 'would-enlarge') => ({
  row: { ordinal, documentRefId: `p${ordinal}`, recordedHead: decidable ? head : null },
  group: { kind, groupKey, title: groupKey, fix: '' },
  detail: null,
  decidable,
}) as unknown as CatalogueCheckEntry;

describe('catalogueCheckGroupMembers', () => {
  it('takes the decidable photos of the same reason and counts the rest as skipped', () => {
    const list = [entry(0, 'a'), entry(1, 'a', false), entry(2, 'b'), entry(3, 'a'), entry(4, 'a')];
    const { decidable, skipped } = catalogueCheckGroupMembers(list, list[0]!);
    expect(decidable.map(item => item.row.ordinal)).toEqual([0, 3, 4]);
    expect(skipped).toBe(1);
  });
  it('offers nothing for one decidable photo, which one key already settles', () => {
    const list = [entry(0, 'a'), entry(1, 'a', false), entry(2, 'b'), entry(3, 'b')];
    expect(catalogueCheckGroupMembers(list, list[0]!)).toEqual({ decidable: [], skipped: 0 });
    expect(catalogueCheckGroupMembers(list, list[2]!).decidable).toHaveLength(2);
  });
  it('keeps two steps held for different reasons apart even when their kind is the same', () => {
    const list = [entry(0, 'capability-held:x', true, 'capability-held'), entry(1, 'capability-held:y', true, 'capability-held')];
    expect(catalogueCheckGroupMembers(list, list[0]!).decidable).toEqual([]);
  });
});
