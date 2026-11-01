// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CollectionCounts } from './CollectionCounts';
import { COLLECTION_COPY as COPY } from './collectionCopy';

afterEach(cleanup);
describe('collection processing and delivery evidence', () => {
  it('keeps verified, uncertain and download-handoff counts distinct from checked file writes', () => {
    render(<CollectionCounts execution={{ ready: 10, unresolved: 2 }} delivery={{ written: 3, 'handoff-requested': 4, 'delivery-uncertain': 1, 'awaiting-destination': 2 }} sourceRequired={5} />);
    const execution = screen.getByRole('region', { name: COPY.execution });
    const delivery = screen.getByRole('region', { name: COPY.delivery });
    expect(within(execution).getByText(COPY.count(10))).toBeTruthy();
    expect(within(execution).getByText(COPY.sourceRequired)).toBeTruthy();
    expect(within(delivery).getByText(COPY.count(3))).toBeTruthy();
    expect(within(delivery).getByText(COPY.deliveryStates['handoff-requested'])).toBeTruthy();
    expect(within(delivery).queryByText(COPY.count(10))).toBeNull();
    expect(screen.getByText(COPY.noFalseCompletion)).toBeTruthy();
  });
});
