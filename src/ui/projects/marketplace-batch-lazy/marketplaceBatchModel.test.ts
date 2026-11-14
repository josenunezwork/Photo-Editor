import { describe, expect, it } from 'vitest';
import type { ProfileVerdict } from '@/lib/marketplace/checker';
import { RULE_LABELS } from './marketplaceBatchCopy';
import { exportPlan, orderMarketplaceResults, ruleReasons, type ResultCard } from './marketplaceBatchModel';
describe('marketplace results', () => {
  it('orders errors, failures, warnings, passes, then names', () => {
    const cards = ['pass:z', 'fail:b', 'warn:a', 'error:x', 'fail:a'].map(value => { const [verdict, name] = value.split(':'); return { verdict, name } as ResultCard; });
    expect(orderMarketplaceResults(cards).map(c => c.name)).toEqual(['x', 'a', 'b', 'a', 'z']);
  });
  it('prioritizes drift and excludes passing rules', () => {
    const verdict = { profileId: 'amazon-main', overall: 'fail', notChecked: ['text', 'props', 'packaging-claims'], driftOverride: true, rules: [{ rule: 'fill', verdict: 'warn', value: 0.123456, limit: 'fill limit' }, { rule: 'drift', verdict: 'fail', value: 1, limit: 'drift limit' }, { rule: 'size', verdict: 'pass', value: 1, limit: 'ok' }] } as ProfileVerdict;
    expect(ruleReasons(verdict).map(r => [r.rule, r.value])).toEqual([['drift', '1'], ['fill', '0.1235']]);
  });
  it('exports passing outputs and optionally warnings with unique names', () => {
    const blob = new Blob(['png']); const output = (path: string, overall: string) => ({ path, profileId: 'amazon-main', verdict: { overall } });
    const result = { report: { images: [{ stem: 'same', outputs: [output('one', 'pass'), output('two', 'warn')] }, { stem: 'same', outputs: [output('three', 'pass'), output('four', 'fail')] }] }, files: new Map([['one', blob], ['two', blob], ['three', blob], ['four', blob]]) } as unknown as Parameters<typeof exportPlan>[0];
    expect(exportPlan(result, false).map(x => x.fileName)).toEqual(['same-amazon-main.png', 'same-amazon-main_2.png']);
    expect(exportPlan(result, true).map(x => x.fileName)).toEqual(['same-amazon-main.png', 'same-amazon-main_2.png', 'same-amazon-main_3.png']);
  });
  it('labels every current rule', () => { expect(Object.keys(RULE_LABELS).sort()).toEqual(['background','fill','size','aspect','centre','halo','fringe','holes','components','shadow','drift','subjectArea','subjectVisible','sourceFrame','enlargement','segmentation','specks','subjectContrast','backdropLeak','debris'].sort()); });
});
