// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneralImageCollectionRepairNegative, GeneralImageCollectionRepairProof } from '@/lib/automation/generalImage/collection/collectionRepairTypes';
import type { GeneralImageCollectionItemSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionNumericRepairHistory } from './CollectionNumericRepairHistory';
import { COLLECTION_NUMERIC_REPAIR_COPY as COPY } from './collectionNumericRepairCopy';

afterEach(cleanup);
const negative: GeneralImageCollectionRepairNegative = { candidatePixelDigest: 'a'.repeat(64), reviewReceiptId: 'review', verdict: 'revise', summary: '<img src=x> The original shadows were too dark.', issues: ['Preserve the original shadow detail'], unmetRequirementIds: ['req-1'], metRequirementIds: [] };
const variant: GeneralImageCollectionRepairProof = { schema: 'general-image-collection-numeric-repair-v1', variantId: 'variant', sourcePixelDigest: 'b'.repeat(64), methodContentDigest: 'c'.repeat(64), originalInvocationDigest: 'd'.repeat(64), variantInvocationDigest: 'e'.repeat(64), negative, negativeDigest: 'f'.repeat(64), changes: [{ name: 'strength', value: 0.7 }], proposalReceipt: { taskId: 'task', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'repair', model: 'planner', reservedMicros: 100, usage: null }, deadlineAt: 1000 };
const item = { member: { kind: 'image', invocation: { parameters: [{ name: 'strength', value: 0.3 }] } }, executionState: 'ready', repair: { phase: 'repair-executed', variant } } as unknown as GeneralImageCollectionItemSnapshot;
const requirements = [{ id: 'req-1', text: 'Preserve shadow detail' }];

describe('retained numeric adjustment metadata', () => {
  it('keeps original findings and actual numeric changes inspectable without failed pixels or executable actions', () => {
    render(<CollectionNumericRepairHistory item={item} requirements={requirements} />);
    expect(screen.getByText(negative.summary)).toBeTruthy();
    expect(screen.getByText(COPY.originalValue(0.3))).toBeTruthy();
    expect(screen.getByText(COPY.adjustedValue(0.7))).toBeTruthy();
    expect(screen.getByText(requirements[0]!.text)).toBeTruthy();
    expect(screen.getByText(COPY.finalStates.ready)).toBeTruthy();
    expect(screen.getByText(COPY.metadataOnly)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull(); expect(screen.queryByRole('button')).toBeNull();
  });
  it('does not turn a recorded variant into a final successful outcome', () => {
    const pending = { ...item, executionState: 'reviewing' as const, repair: { phase: 'variant-issued' as const, variant } };
    render(<CollectionNumericRepairHistory item={pending} requirements={requirements} />);
    expect(screen.getByText(COPY.tracePhases['variant-issued'])).toBeTruthy();
    expect(screen.queryByText(COPY.finalStates.ready)).toBeNull();
  });
  it.each(['original-negative', 'declined'] as const)('renders the direct original review in the %s branch without invented adjusted settings', phase => {
    const repair = phase === 'declined' ? { phase, negative, declineReason: 'not-numeric' as const, proposalReceipt: null } : { phase, negative };
    render(<CollectionNumericRepairHistory item={{ ...item, executionState: 'needs-repair', repair }} requirements={requirements} />);
    expect(screen.getByText(negative.summary)).toBeTruthy();
    expect(screen.getByText(COPY.tracePhases[phase])).toBeTruthy();
    expect(screen.queryByText(COPY.changedValues)).toBeNull();
    if (phase === 'declined') expect(screen.getByText(COPY.declines['not-numeric'])).toBeTruthy();
  });
  it('does not invent adjustment history for a legacy item', () => {
    render(<CollectionNumericRepairHistory item={{ ...item, repair: undefined }} requirements={requirements} />);
    expect(screen.queryByText(COPY.history)).toBeNull();
  });
});
