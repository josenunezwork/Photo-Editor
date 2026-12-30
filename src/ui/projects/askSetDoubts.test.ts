import { describe, expect, it } from 'vitest';
import type { AskSetGridResult } from './askSetGridBridge';
import { askSetDoubtGroups, askSetOnly, askSetSays } from './askSetDoubts';

const photo = (refId: string, doubt: AskSetGridResult['doubt'], more: Partial<AskSetGridResult> = {}) => ({ refId, doubt, why: doubt ?? undefined, included: false, setAside: false, ...more }) as AskSetGridResult;
const many = (doubt: AskSetGridResult['doubt'], count: number) => Array.from({ length: count }, (_, i) => photo(`${doubt}-${i}`, doubt));

describe('the photos of a set to look at', () => {
  it('stand by reason, the largest group first, without those the person ticked; what they took out comes last', () => {
    const groups = askSetDoubtGroups([...many('busy-background', 1), ...many('multiple-products', 3), photo('mine', 'multiple-products', { included: true }), photo('good', null, { setAside: true })]);
    expect(groups.map(({ kind, refIds }) => [kind, refIds.length])).toEqual([['multiple-products', 3], ['busy-background', 1], ['set-aside', 1]]);
    expect(askSetSays(groups, 'busy-background')).toEqual(['busy-background-0']);
  });

  it('share one chip where the reasons are many and rare, and that chip shows and hands over just those', () => {
    const results = [...many('multiple-products', 5), ...many('busy-background', 4), ...many('ragged-edge', 3), ...many('person-or-animal', 2), ...many('source-unreadable', 1)];
    const groups = askSetDoubtGroups(results);
    expect(groups.map(({ kind, refIds }) => [kind, refIds.length])).toEqual([['multiple-products', 5], ['busy-background', 4], ['ragged-edge', 3], ['others', 3]]);
    const ids = results.map(({ refId }) => refId), rare = ['person-or-animal-0', 'person-or-animal-1', 'source-unreadable-0'];
    const shown = askSetOnly({ pinned: [], ready: ids, rest: ['plain'], order: [...ids, 'plain'] }, id => id, { byRef: new Map(results.map(result => [result.refId, result])) }, 'others');
    expect(shown.order).toEqual(rare);
    expect(askSetSays(groups, 'others')).toEqual(rare);
  });
});
