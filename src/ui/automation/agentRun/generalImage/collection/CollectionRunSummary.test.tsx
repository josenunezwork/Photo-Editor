// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { generalImageModelMoney } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { CollectionRunSummary } from './CollectionRunSummary';
import { COLLECTION_RUN_SUMMARY_COPY as COPY } from './collectionRunSummaryCopy';
import { COLLECTION_COPY } from './collectionCopy';
import { summarySnapshot } from './collectionRunSummaryModel.fixture';

afterEach(cleanup);
describe('collection progress presentation', () => {
  it('shows aggregate counts, conservative totals and configured recipients during work', () => {
    render(<CollectionRunSummary snapshot={summarySnapshot()} phase="running" pauseReason={null} readOnly={false} />);
    expect(screen.getByRole('region', { name: COPY.title })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(COLLECTION_COPY.phases.running);
    expect(screen.getByText(COPY.verifiedCount(15, 498))).toBeTruthy();
    expect(screen.getByText(COPY.accounted)).toBeTruthy();
    expect(screen.getByText(generalImageModelMoney(6_000_000))).toBeTruthy();
    expect(screen.getByText(generalImageModelMoney(9_000_000))).toBeTruthy();
    expect(screen.getByText(COPY.configuredMeaning)).toBeTruthy();
    expect(screen.getByText(GENERAL_IMAGE_TEST_POLICY.critic.model)).toBeTruthy();
    expect(screen.getByText(COPY.deliveryMeaning)).toBeTruthy();
  });
  it('shows a factual pause and retains saved history without a live in-progress claim', () => {
    const { rerender } = render(<CollectionRunSummary snapshot={summarySnapshot()} phase="paused" pauseReason="source" readOnly={false} />);
    expect(screen.getByText(COLLECTION_COPY.pauses.source)).toBeTruthy();
    rerender(<CollectionRunSummary snapshot={summarySnapshot()} phase="running" pauseReason="source" readOnly />);
    expect(screen.getByRole('status').textContent).toBe(COPY.history);
    expect(screen.queryByText(COPY.active)).toBeNull();
    expect(screen.queryByText(COLLECTION_COPY.pauses.source)).toBeNull();
  });
});
