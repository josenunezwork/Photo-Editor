import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentDraftV1, CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { createTasteExperimentV1, refineTasteExperimentV1, tasteProbesInSlotOrderV1, widenTasteExperimentV1 } from './tasteExperiment';
import { borrowTasteAttributesV1 } from './tasteAttributeBorrow';
import { proposeTasteVetoV1, settleTasteVetoV1, tasteVetoBoundsV1 } from './tasteVeto';

const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
  operations: [{ kind: 'exposure', instanceId: 'light', scope: { kind: 'whole-photo' }, exposureMilliEv: 100 },
    { kind: 'temperature', instanceId: 'warmth', scope: { kind: 'whole-photo' }, temperaturePermille: 0, tintPermille: 0 }] };
async function draft(next = graph, branchId = 'base'): Promise<CreativeAssignmentDraftV1> {
  return (await createCreativeAssignmentDraftV1({ assignmentId: 'assignment', branchId, parentBranchId: null, intentRevision: 0, graph: next }))!;
}
describe('local taste graph proposals', () => {
  it('counterbalances the displayed slots and refines the graph the person actually picks', async () => {
    const base = await draft();
    const experiment = createTasteExperimentV1(base, 'warmth')!;
    for (const seed of [1, 2, 10000, 450000]) {
      const first = tasteProbesInSlotOrderV1(experiment, seed, 0);
      const second = tasteProbesInSlotOrderV1(experiment, seed, 1);
      expect(first.map(probe => probe.coordinate)).toEqual(second.map(probe => probe.coordinate).reverse());
      for (const ordered of [first, second]) {
        const picked = ordered[0]!;
        expect(refineTasteExperimentV1(experiment, await draft(picked.graph, 'picked'))?.center).toBe(picked.coordinate);
      }
    }
    expect(refineTasteExperimentV1(experiment, await draft())).toBeNull();
    console.info('taste slots: reached=8 triggered=8 adversarialRejected=1');
  });
  it('changes only the named absolute coordinate while retaining full graph order and ownership', async () => {
    const base = await draft(); const experiment = createTasteExperimentV1(base, 'warmth')!;
    expect(experiment.probes.map(item => item.coordinate)).toEqual([-120, 120]);
    for (const probe of experiment.probes) {
      expect(probe.graph.operations[0]).toEqual(graph.operations[0]);
      expect(probe.graph.operations.map(item => item.instanceId)).toEqual(['light', 'warmth']);
      expect(probe.graph.sourceDigest).toBe(base.sourceDigest);
    }
    expect(base.graph).toEqual(graph);
  });
  it('uses current CP limits rather than the wider legacy temperature range', async () => {
    const base = await draft({ ...graph, operations: [graph.operations[0]!, { ...graph.operations[1]!, kind: 'temperature', temperaturePermille: 590, tintPermille: 0 }] });
    expect(createTasteExperimentV1(base, 'warmth')!.probes.map(item => item.coordinate)).toEqual([470, 600]);
    expect(createTasteExperimentV1(await draft(), 'light')!.probes.map(item => item.coordinate)).toEqual([-150, 350]);
  });
  it('refines around the actual chosen endpoint and widens from the frozen original center', async () => {
    const base = await draft(); const experiment = createTasteExperimentV1(base, 'warmth')!;
    const selected = await draft(experiment.probes[1]!.graph, 'chosen');
    const refined = refineTasteExperimentV1(experiment, selected)!;
    expect(refined.interval).toBe(60); expect(refined.probes.map(item => item.coordinate)).toEqual([60, 180]);
    expect(widenTasteExperimentV1(experiment)!.probes.map(item => item.coordinate)).toEqual([-240, 240]);
    expect(refineTasteExperimentV1(experiment, base)).toBeNull();
  });
  it('does not add a missing slot, change tint, accept malformed graphs or unbounded intervals', async () => {
    const base = await draft();
    expect(createTasteExperimentV1(base, 'missing')).toBeNull();
    expect(createTasteExperimentV1(base, 'light', 0)).toBeNull();
    expect(createTasteExperimentV1(base, 'light', Infinity)).toBeNull();
    expect(createTasteExperimentV1({ ...base, graph: { ...graph, extra: true } } as CreativeAssignmentDraftV1, 'light')).toBeNull();
    const tint = await draft({ ...graph, operations: [graph.operations[0]!, { ...graph.operations[1]!, kind: 'temperature', temperaturePermille: 0, tintPermille: 20 }] });
    expect(createTasteExperimentV1(tint, 'warmth')).toBeNull();
  });
  it('borrows A warmth and B exposure into the complete baseline exactly once', async () => {
    const base = await draft();
    const a = await draft(createTasteExperimentV1(base, 'warmth')!.probes[1]!.graph, 'A');
    const b = await draft(createTasteExperimentV1(base, 'light')!.probes[0]!.graph, 'B');
    const result = borrowTasteAttributesV1(base, [
      { source: a, sourceInstanceId: 'warmth', targetInstanceId: 'warmth' },
      { source: b, sourceInstanceId: 'light', targetInstanceId: 'light' },
    ])!;
    expect(result.graph.operations).toEqual([
      { ...graph.operations[0], exposureMilliEv: -150 }, { ...graph.operations[1], temperaturePermille: 120 },
    ]);
    expect(result.provenance.map(item => item.sourceBranchId)).toEqual(['A', 'B']);
    expect(base.graph).toEqual(graph);
  });
  it('refuses foreign assignments, unsupported scope/order and duplicated properties', async () => {
    const base = await draft(); const selection = { source: base, sourceInstanceId: 'warmth', targetInstanceId: 'warmth' };
    expect(borrowTasteAttributesV1(base, [selection, selection])).toBeNull();
    expect(borrowTasteAttributesV1(base, [{ ...selection, source: { ...base, assignmentId: 'foreign' } }])).toBeNull();
    const extra = await draft({ ...graph, operations: [...graph.operations, { kind: 'vibrance', instanceId: 'color', scope: { kind: 'whole-photo' }, vibrancePermille: 10, saturationPermille: 0 }] }, 'other');
    expect(borrowTasteAttributesV1(base, [{ ...selection, source: extra }])).toBeNull();
  });
  it('creates one counterexample and only confirmation supplies an assignment-local veto', async () => {
    const base = await draft(); const veto = proposeTasteVetoV1(base, 'warmth', 'too-high')!;
    expect(veto.counterexample.coordinate).toBe(-120);
    expect(tasteVetoBoundsV1([veto], base.sourceDigest, 'warmth').maximum).toBeNull();
    expect(settleTasteVetoV1(veto, base, true)).toBeNull();
    const counter = await draft(veto.counterexample.graph, 'counter');
    const confirmed = settleTasteVetoV1(veto, counter, true)!;
    expect(tasteVetoBoundsV1([confirmed], base.sourceDigest, 'warmth')).toEqual({ minimum: null, maximum: -1, contradictory: false });
    expect(settleTasteVetoV1(confirmed, counter, true)).toBeNull();
    expect(tasteVetoBoundsV1([confirmed], 'b'.repeat(64), 'warmth').maximum).toBeNull();
  });
  it('withdraws a rejected interpretation and exposes contradictory confirmed bounds', async () => {
    const base = await draft();
    const high = proposeTasteVetoV1(base, 'warmth', 'too-high')!;
    const low = proposeTasteVetoV1(base, 'warmth', 'too-low')!;
    const withdrawn = settleTasteVetoV1(high, await draft(high.counterexample.graph, 'lower'), false)!;
    expect(tasteVetoBoundsV1([withdrawn], base.sourceDigest, 'warmth').maximum).toBeNull();
    const confirmed = [settleTasteVetoV1(high, await draft(high.counterexample.graph, 'lower'), true)!,
      settleTasteVetoV1(low, await draft(low.counterexample.graph, 'higher'), true)!];
    expect(tasteVetoBoundsV1(confirmed, base.sourceDigest, 'warmth').contradictory).toBe(true);
  });
});
