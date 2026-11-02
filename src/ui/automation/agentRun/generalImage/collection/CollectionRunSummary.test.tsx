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
    expect(screen.getByText(COPY.verifiedCount(15, 500))).toBeTruthy();
    expect(screen.getByText(COPY.unsupported)).toBeTruthy();
    expect(screen.getByText(COPY.duplicates)).toBeTruthy();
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

  it('shows processing finished alongside incomplete qualification when terminal rows need repair', () => {
    const base = summarySnapshot();
    const snapshot = { ...base, counts: { ...base.counts, total: 9, images: 9, unsupported: 0, duplicates: 0,
      ready: 7, needsRepair: 1, unresolved: 1, unattempted: 0, active: 0, written: 7, awaitingDelivery: 0, deliveryUncertain: 0, handoffRequested: 0 } };
    render(<CollectionRunSummary snapshot={snapshot} phase="complete" pauseReason={null} readOnly={false} />);
    expect(screen.getByRole('status').textContent).toBe(COLLECTION_COPY.phases.complete);
    expect(screen.getByText(COPY.processingSettled)).toBeTruthy();
    expect(screen.getByText(COPY.verifiedCount(7, 9))).toBeTruthy();
    expect(screen.getByText(COPY.qualificationIncomplete)).toBeTruthy();
    expect(screen.getByText(COPY.deliveryIncomplete)).toBeTruthy();
    expect(screen.queryByText(COPY.qualified)).toBeNull();
    expect(screen.queryByText(COPY.allWritten)).toBeNull();
  });

  it('distinguishes qualified outputs and download handoff from confirmed written delivery', () => {
    const base = summarySnapshot();
    const snapshot = { ...base, counts: { ...base.counts, total: 9, images: 9, unsupported: 0, duplicates: 0,
      ready: 9, needsRepair: 0, unresolved: 0, unattempted: 0, active: 0, written: 0, awaitingDelivery: 0, deliveryUncertain: 0, handoffRequested: 9 } };
    const { rerender } = render(<CollectionRunSummary snapshot={snapshot} phase="complete" pauseReason={null} readOnly={false} />);
    expect(screen.getByText(COPY.qualified)).toBeTruthy();
    expect(screen.getByText(COPY.deliveryIncomplete)).toBeTruthy();
    expect(screen.queryByText(COPY.allWritten)).toBeNull();
    rerender(<CollectionRunSummary snapshot={{ ...snapshot, counts: { ...snapshot.counts, written: 9, handoffRequested: 0 } }} phase="complete" pauseReason={null} readOnly={false} />);
    expect(screen.getByText(COPY.qualified)).toBeTruthy();
    expect(screen.getByText(COPY.allWritten)).toBeTruthy();
    expect(screen.queryByText(COPY.deliveryIncomplete)).toBeNull();
  });
});
