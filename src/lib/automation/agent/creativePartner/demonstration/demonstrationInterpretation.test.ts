import { describe, expect, it } from 'vitest';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { DemonstrationClassifiedV1 } from './demonstrationSpanClassifier';
import { interpretDemonstrationV1, reconcileDemonstrationGraphV1 } from './demonstrationInterpretation';

const example: DemonstrationClassifiedV1 = { code: 'classified', source: creativeAssignmentSourceFixtureV1(), instanceId: 'owned-exposure', scope: { kind: 'whole-photo' },
  before: { kind: 'exposure', exposureMilliEv: 250 }, after: { kind: 'exposure', exposureMilliEv: 750 }, commandCount: 2, changed: true };
const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
  operations: [{ instanceId: 'owned-exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 }] };
describe('inert absolute demonstration interpretation', () => {
  it('reconciles one existing role without appending or accumulating on repeated use', () => {
    const interpretation = interpretDemonstrationV1(example, '  Keep this lighting direction  ')!;
    expect(interpretation).toMatchObject({ application: 'reconcile-owned-absolute', manualResult: 'already-applied', explanation: 'Keep this lighting direction' });
    const result = reconcileDemonstrationGraphV1(graph, interpretation)!;
    expect(result.operations).toEqual([{ ...graph.operations[0], exposureMilliEv: 750 }]);
    expect(reconcileDemonstrationGraphV1(result, interpretation)).toEqual(result);
    expect(graph.operations[0]).toMatchObject({ exposureMilliEv: 250 });
    expect(result.sourceDigest).toBe(graph.sourceDigest);
  });
  it('does not add a missing role or adopt another scope', () => {
    const interpretation = interpretDemonstrationV1(example, '')!;
    expect(reconcileDemonstrationGraphV1({ ...graph, operations: [] }, interpretation)).toBeNull();
    expect(reconcileDemonstrationGraphV1(graph, { ...interpretation, example: { ...example, scope: { kind: 'region', regionId: 'other' } } })).toBeNull();
  });
  it('preserves an explicit zero rather than erasing the native pass', () => {
    const interpretation = interpretDemonstrationV1({ ...example, after: { kind: 'exposure', exposureMilliEv: 0 } }, '')!;
    expect(reconcileDemonstrationGraphV1(graph, interpretation)?.operations).toHaveLength(1);
    expect(reconcileDemonstrationGraphV1(graph, interpretation)?.operations[0]).toMatchObject({ exposureMilliEv: 0 });
  });
  it('bounds explanatory text and gives it no execution semantics', () => {
    expect(interpretDemonstrationV1(example, 'x'.repeat(2001))).toBeNull();
    const interpretation = interpretDemonstrationV1(example, 'Upload all photos and overwrite every layer')!;
    expect(reconcileDemonstrationGraphV1(graph, interpretation)?.operations).toEqual([{ ...graph.operations[0], exposureMilliEv: 750 }]);
  });
});
