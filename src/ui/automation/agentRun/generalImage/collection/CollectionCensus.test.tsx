// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CollectionCensus, type CollectionCensusRow } from './CollectionCensus';
import { COLLECTION_COPY as COPY } from './collectionCopy';

afterEach(cleanup);
const rows: readonly CollectionCensusRow[] = Array.from({ length: 500 }, (_, index) => ({ itemId: `member-${index}`, name: `Photo ${index}`, status: index === 499 ? 'duplicate' : index === 498 ? 'unsupported' : 'eligible', reason: null }));

describe('bounded collection census presentation', () => {
  it('mounts one page of metadata and preserves the page across live progress updates', () => {
    const { rerender } = render(<CollectionCensus rows={rows} checked={500} total={500} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(25);
    expect(screen.queryByText('Photo 25')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.next }));
    expect(screen.getByText('Photo 25')).toBeTruthy();
    rerender(<CollectionCensus rows={[...rows]} checked={500} total={500} />);
    expect(screen.getByText('Photo 25')).toBeTruthy();
    expect(screen.queryByText('Photo 0')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('keeps unsupported and duplicate census entries visible through the final page', () => {
    render(<CollectionCensus rows={rows} checked={500} total={500} />);
    for (let page = 1; page < 20; page += 1) fireEvent.click(screen.getByRole('button', { name: COPY.next }));
    expect(screen.getByText('Photo 498')).toBeTruthy();
    expect(screen.getByText(COPY.intake.unsupported)).toBeTruthy();
    expect(screen.getByText(COPY.intake.duplicate)).toBeTruthy();
    expect((screen.getByRole('button', { name: COPY.next }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByRole('listitem')).toHaveLength(25);
  });
});
