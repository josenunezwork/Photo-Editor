// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneralImageCollectionItemSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionNumericRepairHistory } from './CollectionNumericRepairHistory';
import { COLLECTION_NUMERIC_REPAIR_COPY as COPY } from './collectionNumericRepairCopy';

afterEach(cleanup);
const item = { member: { kind: 'image', invocation: { parameters: [{ name: 'strength', value: 0.3 }] } }, executionState: 'ready', repair: { phase: 'repair-executed', negative: { verdict: 'revise', summary: '<img src=x> The original shadows were too dark.', issues: ['Preserve the original shadow detail'], unmetRequirementIds: ['req-1'], metRequirementIds: [] }, variant: { changes: [{ name: 'strength', value: 0.7 }] } } } as unknown as GeneralImageCollectionItemSnapshot;
const requirements = [{ id: 'req-1', text: 'Preserve shadow detail' }];

describe('retained numeric adjustment metadata', () => {
  it('keeps original findings and actual numeric changes inspectable without failed pixels or executable actions', () => {
    render(<CollectionNumericRepairHistory item={item} requirements={requirements} />);
    expect(screen.getByText(item.repair!.negative.summary)).toBeTruthy();
    expect(screen.getByText(COPY.originalValue(0.3))).toBeTruthy();
    expect(screen.getByText(COPY.adjustedValue(0.7))).toBeTruthy();
    expect(screen.getByText(requirements[0]!.text)).toBeTruthy();
    expect(screen.getByText(COPY.finalStates.ready)).toBeTruthy();
    expect(screen.getByText(COPY.metadataOnly)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull(); expect(screen.queryByRole('button')).toBeNull();
  });
  it('does not turn a recorded variant into a final successful outcome', () => {
    const pending = { ...item, executionState: 'reviewing' as const, repair: { ...item.repair!, phase: 'variant-issued' as const } };
    render(<CollectionNumericRepairHistory item={pending} requirements={requirements} />);
    expect(screen.getByText(COPY.tracePhases['variant-issued'])).toBeTruthy();
    expect(screen.queryByText(COPY.finalStates.ready)).toBeNull();
  });
  it('does not invent adjustment history for a legacy item', () => {
    render(<CollectionNumericRepairHistory item={{ ...item, repair: undefined }} requirements={requirements} />);
    expect(screen.queryByText(COPY.history)).toBeNull();
  });
});
