// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeneralImageCohortSnapshot } from '@/lib/automation/generalImage/cohortStoreTypes';
import { CohortRepresentativeSelection, cohortCanaryItem } from './CohortRepresentativeSelection';
import { COHORT_COPY as COPY } from './cohortCopy';

afterEach(cleanup);
const first = { itemId: 'first', name: 'First.png' };
const second = { itemId: 'second', name: 'Second.png' };
const snapshot = { manifest: { canarySelectionPolicy: { kind: 'representative' }, items: [{ itemId: first.itemId }, { itemId: second.itemId }] }, items: [first, second], selection: { status: 'selected', revision: 1, receipt: { chosenIndex: 1, chosenItemId: second.itemId, selectionKind: 'model-choice' }, decision: { kind: 'chosen', chosenIndex: 1, reason: '<img src=x> Angled example', groups: [{ label: 'Angled views', indexes: [0, 1] }], hints: [{ index: 0, suitability: 'uncertain', reason: 'Small target in preview' }] } } } as unknown as GeneralImageCohortSnapshot;

describe('stored representative presentation', () => {
  it('uses the chosen member rather than array position and keeps recommendations inert', () => {
    expect(cohortCanaryItem(snapshot)?.itemId).toBe(second.itemId);
    render(<CohortRepresentativeSelection snapshot={snapshot} />);
    expect(screen.getByText(COPY.representativeChosen(second.name))).toBeTruthy();
    expect(screen.getByText('<img src=x> Angled example')).toBeTruthy();
    expect(screen.getByText(COPY.representativeAdvisory)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(snapshot.items).toEqual([first, second]);
  });

  it('never infers first-photo execution for pending or blocked representative selection', () => {
    for (const selection of [{ status: 'pending', revision: 0 }, { status: 'selecting', revision: 1 }, { status: 'blocked', revision: 2 }]) {
      expect(cohortCanaryItem({ ...snapshot, selection } as unknown as GeneralImageCohortSnapshot)).toBeNull();
    }
    expect(cohortCanaryItem({ ...snapshot, selection: undefined })).toBeNull();
    const legacy = { ...snapshot, manifest: { ...snapshot.manifest, canarySelectionPolicy: undefined } };
    expect(cohortCanaryItem(legacy)?.itemId).toBe(first.itemId);
  });

  it('labels settled first-photo fallback independently of a successful model choice', () => {
    const fallback = { ...snapshot, selection: { status: 'selected', revision: 1, receipt: { chosenIndex: 0, chosenItemId: first.itemId, selectionKind: 'first-photo-fallback' }, decision: null } } as unknown as GeneralImageCohortSnapshot;
    render(<CohortRepresentativeSelection snapshot={fallback} />);
    expect(screen.getByText(COPY.representativeFallback(first.name))).toBeTruthy();
    expect(screen.getByText(COPY.representativeFallbackMeaning)).toBeTruthy();
    expect(screen.queryByText(COPY.representativeChosen(first.name))).toBeNull();
  });

  it('shows Stop instead of ongoing selection when the parent stops before reservation', () => {
    const stopped = { ...snapshot, stopped: true, selection: { status: 'pending', revision: 0 } } as unknown as GeneralImageCohortSnapshot;
    render(<CohortRepresentativeSelection snapshot={stopped} />);
    expect(screen.getByRole('status').textContent).toBe(COPY.phase.stopped);
    expect(screen.queryByText(COPY.phase.selecting)).toBeNull();
    expect(cohortCanaryItem(stopped)).toBeNull();
  });
});
