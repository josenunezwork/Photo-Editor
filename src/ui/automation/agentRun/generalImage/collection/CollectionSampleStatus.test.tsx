// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneralImageCollectionSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionSampleStatus } from './CollectionSampleStatus';
import { isCollectionSampleSettled } from './collectionSampleUi';
import { COLLECTION_SAMPLE_COPY as COPY } from './collectionSampleCopy';

afterEach(cleanup);
const snapshot = { manifest: { canaryPolicy: { kind: 'sample-trial', memberIds: ['first', 'second'] } }, stopped: false, selection: { status: 'selected' }, parentReceipt: { canaryMemberId: 'second', selection: { state: 'selected', settlement: { chosenIndex: 1, chosenMemberId: 'second', selectionKind: 'model-choice', reason: '<img src=x> This sample cell shows a larger target.' } } } } as unknown as GeneralImageCollectionSnapshot;

describe('sample choice history and recovery', () => {
  it('shows the worker-issued cell and bounded reason without reconstructing sheet pixels or execution controls', () => {
    render(<CollectionSampleStatus snapshot={snapshot} />);
    expect(screen.getByText(COPY.selectedFrom(2))).toBeTruthy();
    expect(screen.getByText(COPY.chosenCell(1))).toBeTruthy();
    expect(screen.getByText('<img src=x> This sample cell shows a larger target.')).toBeTruthy();
    expect(screen.getByText(COPY.coverage)).toBeTruthy(); expect(screen.getByText(COPY.history)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull(); expect(screen.queryByRole('button')).toBeNull();
  });
  it('does not treat pending or interrupted selection as a resumable first-member choice', () => {
    const pending = { ...snapshot, stopped: true, selection: { status: 'pending' }, parentReceipt: { ...snapshot.parentReceipt, selection: { state: 'pending' } } } as unknown as GeneralImageCollectionSnapshot;
    expect(isCollectionSampleSettled(pending)).toBe(false);
    render(<CollectionSampleStatus snapshot={pending} />);
    expect(screen.getByText(COPY.interrupted)).toBeTruthy(); expect(screen.getByText(COPY.noRetry)).toBeTruthy();
    expect(screen.queryByText(COPY.selectedFrom(2))).toBeNull();
  });
  it('requires both persisted settlement and the worker parent choice before enabling ordinary Resume', () => {
    expect(isCollectionSampleSettled(snapshot)).toBe(true);
    expect(isCollectionSampleSettled({ ...snapshot, selection: undefined })).toBe(false);
    const unsettled = { ...snapshot, parentReceipt: { ...snapshot.parentReceipt, selection: { state: 'pending' } } } as unknown as GeneralImageCollectionSnapshot;
    expect(isCollectionSampleSettled(unsettled)).toBe(false);
    expect(isCollectionSampleSettled({ ...snapshot, manifest: { ...snapshot.manifest, canaryPolicy: { kind: 'first-eligible' } } })).toBe(true);
  });
});
