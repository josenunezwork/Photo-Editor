import { describe, expect, it } from 'vitest';
import type { Doubt, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { createFindingLedger } from './layerProgramFindings';

const program: LayerProgram = {
  programId: 'finding-families', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
  intent: [], queries: [], attempts: [], reframe: null, post: [],
  pre: [
    { id: 'base', kind: 'patch', where: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' },
    { id: 'touch', kind: 'patch', over: 'base', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' },
    { id: 'other', kind: 'patch', where: { pick: 3 }, source: { fill: 'match-ring' }, detail: 'none' },
  ],
};

const seam: Doubt = {
  findingId: 'f1', layerId: 'base', primitive: 'seam', about: 'where', from: 'review', gating: false,
  box: { left: 500, top: 500, right: 3500, bottom: 3500 }, note: 'The edited edge is visible.',
};

it('keeps a refusal across root lineage and matching defect regions without closing independent findings', () => {
  const ledger = createFindingLedger();
  ledger.declareCannot(seam, program);
  expect(ledger.exhausted({ ...seam, findingId: 'f2', layerId: 'touch' }, program)).toBe(true);
  expect(ledger.exhausted({ ...seam, findingId: 'f3', layerId: 'other' }, program)).toBe(false);
  expect(ledger.exhausted({ ...seam, findingId: 'f4', layerId: 'other', box: null }, program)).toBe(false);
  expect(ledger.exhausted({
    ...seam, findingId: 'f5', box: { left: 4000, top: 500, right: 4500, bottom: 3500 },
  }, program)).toBe(false);
  expect(ledger.exhausted({ ...seam, findingId: 'f6', primitive: 'protected-detail' }, program)).toBe(false);
  expect(ledger.exhausted({ ...seam, findingId: 'f7', from: 'measured', gating: true }, program)).toBe(false);
});

it('does not close a distinct defect or treat a missing region as a wildcard', () => {
  const ledger = createFindingLedger();
  ledger.declareCannot({ ...seam, box: null }, program);
  expect(ledger.exhausted({ ...seam, findingId: 'f2' }, program)).toBe(false);

  const other = createFindingLedger();
  other.declareCannot(seam, program);
  expect(other.exhausted({ ...seam, findingId: 'f3', box: null }, program)).toBe(false);
  expect(other.exhausted({ ...seam, findingId: 'f4', note: 'The outer bezel has a spill.' }, program)).toBe(false);
});

it('never reuses an old generated id for a new finding after intervening rounds', () => {
  const ledger = createFindingLedger();
  const first = ledger.identify({ state: 'look', doubts: [{ ...seam, findingId: undefined }] }, [], program);
  const second = ledger.identify({ state: 'look', doubts: [{ ...seam, findingId: undefined, layerId: 'other' }] }, [], program);
  expect(second.doubts[0]?.findingId).not.toBe(first.doubts[0]?.findingId);
});

it('does not match old output-space boxes after reframe changes', () => {
  const ledger = createFindingLedger();
  const previous = ledger.identify({ state: 'look', doubts: [seam] }, [], program).doubts;
  const reframed: LayerProgram = {
    ...program, reframe: { kind: 'upscale', scale: 2, width: 100, height: 100 },
  };
  const verdict = ledger.identify({ state: 'look', doubts: [{ ...seam, findingId: undefined }] }, previous, reframed);
  expect(verdict.doubts[0]?.findingId).not.toBe(seam.findingId);
});

it('reserves carried finding ids before inferring identities for newly reported defects', () => {
  const ledger = createFindingLedger();
  const fresh = { ...seam, findingId: undefined, note: 'A second edge is visible next to the original.' };
  const verdict = ledger.identify({ state: 'look', doubts: [fresh, seam] }, [seam], program);
  expect(verdict.doubts[0]?.findingId).not.toBe(seam.findingId);
  expect(verdict.doubts[1]?.findingId).toBe(seam.findingId);
});

describe('tried rungs across re-reviews (sneaker)', () => {
  it('carries tried rungs to a re-worded finding on the same layer and defect kind', () => {
    const findings = createFindingLedger();
    const program = { intent: [], queries: [], reframe: null, attempts: [], steerEpoch: 0,
      pre: [{ id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } }], post: [] } as unknown as LayerProgram;
    const first = findings.identify({ state: 'partial', doubts: [{ layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, note: 'red circular halo' }] }, [], program);
    findings.recordRung(first.doubts[0]!, 'host:retry-source:inpaint:donor');
    // Rungs carry only between findings of the same kind and place: both unboxed here (narrower carry, review round 3).
    const second = findings.identify({ state: 'partial', doubts: [{ layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, note: 'a red ring remains around the box' }] }, first.doubts, program);
    expect(second.doubts[0]!.findingId).not.toBe(first.doubts[0]!.findingId);
    expect([...findings.tried(second.doubts[0]!)]).toContain('host:retry-source:inpaint:donor');
  });
});

it('a different open finding on the same layer does not inherit another finding\'s tried rungs', () => {
  const findings = createFindingLedger();
  const program = { intent: [], queries: [], reframe: null, attempts: [], steerEpoch: 0,
    pre: [{ id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } }], post: [] } as unknown as LayerProgram;
  const blotch = (note: string, left: number): Doubt => ({ layerId: 's1', primitive: 'surface', about: 'what',
    box: { left, top: 1000, right: left + 1000, bottom: 2000 }, from: 'review', gating: true, note });
  const first = findings.identify({ state: 'partial', doubts: [blotch('grey blotch left', 1000)] }, [], program);
  findings.recordRung(first.doubts[0]!, 'host:touch-up-over');
  const second = findings.identify({ state: 'partial', doubts: [blotch('grey blotch left', 1000), blotch('dark blotch right', 7000)] }, first.doubts, program);
  expect(second.doubts[0]!.findingId).toBe(first.doubts[0]!.findingId);
  expect([...findings.tried(second.doubts[1]!)]).toEqual([]);
});
