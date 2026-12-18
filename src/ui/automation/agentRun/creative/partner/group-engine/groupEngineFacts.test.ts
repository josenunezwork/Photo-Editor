import { describe, expect, it } from 'vitest';
import type { GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import { groupEngineFacts, groupEngineFactsAsShown, missingGroupEngineFact, mostMicros } from './groupEngineFacts';

const COST: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_400_000, onOpenEngine: () => undefined,
  recipients: 'Engine / model', sharePreviews: true, imageServiceEnabled: false, consentKey: 'key',
};
const input = (engineCost: AskSetEngineCostSummary | null | undefined) => ({
  plan: { projectId: 'p', jobId: 'j', words: 'remove the sticker' },
  members: [{ refId: 'a', headKey: 'ha' }, { refId: 'b', headKey: 'hb' }],
  engineCost,
});
const ledger = (remainingMicros: number): GeneralImageSpendLedgerSnapshot => ({
  assignmentId: 'x', allowanceMicros: 0, settledMicros: 0, heldMicros: 0, unconfirmedMicros: 0, remainingMicros, calls: [],
});

describe('groupEngineFacts', () => {
  it('builds the facts the approval is tied to from what the prompt would show', () => {
    expect(groupEngineFacts(input(COST))).toEqual({
      projectId: 'p', jobId: 'j', words: 'remove the sticker', members: [{ refId: 'a', headKey: 'ha' }, { refId: 'b', headKey: 'hb' }],
      recipients: 'Engine / model', sharePreviews: true, wholePhotos: false, limitMicros: 1_400_000, consentKey: 'key',
    });
  });

  it.each([
    ['no-recipient', { ...COST, recipients: undefined }],
    ['no-recipient', { ...COST, recipients: '  ' }],
    ['no-limit', { ...COST, spendingLimitMicros: null }],
    ['no-consent-key', { ...COST, consentKey: undefined }],
    ['no-consent-key', { ...COST, consentKey: '' }],
  ] as const)('is null and names %s when it is missing', (missing, cost) => {
    expect(groupEngineFacts(input(cost))).toBeNull();
    expect(missingGroupEngineFact(cost)).toBe(missing);
  });

  it('is null with no engine cost at all', () => {
    expect(groupEngineFacts(input(null))).toBeNull();
    expect(groupEngineFacts(input(undefined))).toBeNull();
    expect(missingGroupEngineFact(null)).toBe('no-recipient');
  });

  it('wholePhotos follows imageServiceEnabled; sharePreviews follows the setting', () => {
    expect(groupEngineFacts(input({ ...COST, imageServiceEnabled: true }))?.wholePhotos).toBe(true);
    expect(groupEngineFacts(input({ ...COST, imageServiceEnabled: undefined }))?.wholePhotos).toBe(false);
    expect(groupEngineFacts(input({ ...COST, sharePreviews: false }))?.sharePreviews).toBe(false);
  });

  it('as shown, a missing fact is empty or 0 so a comparison names it', () => {
    expect(groupEngineFactsAsShown(input({ ...COST, recipients: undefined, spendingLimitMicros: null, consentKey: undefined })))
      .toMatchObject({ recipients: '', limitMicros: 0, consentKey: '' });
  });
});

describe('mostMicros', () => {
  it('is the smaller of the limit and what is left', () => {
    expect(mostMicros(1_400_000, ledger(900_000))).toBe(900_000);
    expect(mostMicros(1_400_000, ledger(2_000_000))).toBe(1_400_000);
  });

  it('is the limit when the ledger is unknown, and null when the limit is', () => {
    expect(mostMicros(1_400_000, null)).toBe(1_400_000);
    expect(mostMicros(1_400_000, undefined)).toBe(1_400_000);
    expect(mostMicros(null, ledger(5))).toBeNull();
  });
});
