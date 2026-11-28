import { expect, it } from 'vitest';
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
  expect(ledger.exhausted({ ...seam, findingId: 'f3', layerId: 'other' }, program)).toBe(true);
  expect(ledger.exhausted({ ...seam, findingId: 'f4', layerId: 'other', box: null }, program)).toBe(false);
  expect(ledger.exhausted({
    ...seam, findingId: 'f5', box: { left: 4000, top: 500, right: 4500, bottom: 3500 },
  }, program)).toBe(false);
  expect(ledger.exhausted({ ...seam, findingId: 'f6', primitive: 'protected-detail' }, program)).toBe(false);
  expect(ledger.exhausted({ ...seam, findingId: 'f7', from: 'measured', gating: true }, program)).toBe(false);
});

it('reserves carried finding ids before inferring identities for newly reported defects', () => {
  const ledger = createFindingLedger();
  const fresh = { ...seam, findingId: undefined, note: 'A second edge is visible next to the original.' };
  const verdict = ledger.identify({ state: 'look', doubts: [fresh, seam] }, [seam], program);
  expect(verdict.doubts[0]?.findingId).not.toBe(seam.findingId);
  expect(verdict.doubts[1]?.findingId).toBe(seam.findingId);
});
