import { expect, it } from 'vitest';
import { GENERAL_IMAGE_LAYER_PROGRAM_LIMITS } from '@/lib/automation/generalImage/layerProgramContract';
import type { PaidRescueTraceEvent } from '@/lib/automation/generalImage/types';
import { summarizePaidRescueTraceForReceipt } from './run';

it('allowlists fields and finite witness metrics, rounds them and caps events and layers', () => {
  const maxLayers = GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxPreLayers + GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxPostLayers;
  const ids = Array.from({ length: maxLayers + 1 }, (_, index) => `layer-${index}`);
  const report = {
    id: ids[0]!, reason: 'eligible', positiveLeaves: 1, confirmedLeaves: 1, mask: [1, 2, 3],
    witnesses: { mark: { footprintPrecision: 0.987654, productCoverage: NaN, chromaHits: Infinity, raw: 1 } },
  } as const;
  const event = {
    kind: 'eligibility', pass: 1, evaluated: true, blocking: false,
    eligibleLayerIds: ids, skippedLayerIds: [], unconfirmedLayerIds: ids,
    reports: ids.map(id => ({ ...report, id })), prompt: 'secret',
  } as const;
  const result = summarizePaidRescueTraceForReceipt(Array.from({ length: 25 }, (_, pass) => ({ ...event, pass: pass + 1 })));
  expect(result.paidRescueTrace).toHaveLength(24);
  expect(result.paidRescueTrace?.[0]).not.toHaveProperty('prompt');
  expect(result.paidRescueTrace?.[0]).toMatchObject({ pass: 2, eligibleLayerIds: ids.slice(0, maxLayers) });
  const [first] = result.paidRescueTrace ?? [];
  if (first?.kind !== 'eligibility') throw new Error('Expected eligibility trace');
  expect(first.reports).toHaveLength(maxLayers);
  expect(first.reports[0]).toEqual({
    id: ids[0], reason: 'eligible', positiveLeaves: 1, confirmedLeaves: 1, witnesses: { mark: { footprintPrecision: 0.9877 } },
  });
  const invalid = { ...report, reason: 'free text', id: 'contains spaces' } as unknown as typeof report;
  expect(summarizePaidRescueTraceForReceipt([{ ...event, reports: [invalid] }]).paidRescueTrace?.[0])
    .toMatchObject({ reports: [] });
});

it('omits the fields when neither eligibility nor prerequisites were evaluated', () => {
  const event: PaidRescueTraceEvent = { kind: 'eligibility', pass: 1, evaluated: false, notEvaluated: 'recipe-replay',
    unconfirmedLayerIds: [], skippedLayerIds: [], blocking: false, eligibleLayerIds: [], reports: [] };
  expect(summarizePaidRescueTraceForReceipt(undefined)).toEqual({});
  expect(summarizePaidRescueTraceForReceipt([event])).toEqual({});
});

it('uses the first gate failure and records admission only for an actual queued rescue', () => {
  const operands = {
    candidateWasPaid: false, resumedLocal: false, evaluatingRepair: false, fastFailed: false,
    activeOpenMemoryCandidate: false, prefersLocalRemoval: true, generativeEditAvailable: true,
    questions: 0, groundingDoubts: 0, hasPaidBlockingUnconfirmedLayers: false,
    unconfirmedQueryLayers: 1, unconfirmedMatteLayers: 0,
  };
  const layer = { id: 'mark', section: 'pre', membershipSingle: 'member', membershipUnion: 'member',
    eligibilityReason: 'not-mark-removal' } as const;
  const event = { kind: 'prerequisites', pass: 1, operands, firstFailing: null, reframe: false, layers: [layer] } as const;
  const comparison = { kind: 'comparison', pass: 1, capacityAvailable: true, canCompareCleanPlate: true,
    removalEvidence: true, unionEvidence: false, admitted: false } as const;
  const summary = (...events: PaidRescueTraceEvent[]) => summarizePaidRescueTraceForReceipt(events).paidRescueApplicabilitySummary;

  expect(summary({ ...event, operands: { ...operands, hasPaidBlockingUnconfirmedLayers: true } }))
    .toBe('member-blocked:hasPaidBlockingUnconfirmedLayers');
  expect(summary(event, { ...comparison, capacityAvailable: false })).toBe('member-blocked:capacityAvailable');
  expect(summary(event, comparison)).toBe('member-blocked:rescueAdmission');
  expect(summary(event, { ...comparison, admitted: true })).toBe('admitted');
  expect(summary({ ...event, reframe: true, layers: [] })).toBe('no-removal-layers');
  expect(summary({ ...event, layers: [{ ...layer, membershipSingle: 'removal-not-member', membershipUnion: 'removal-not-member' }] }))
    .toBe('removal-not-member');
});
