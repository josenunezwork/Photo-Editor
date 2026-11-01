// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionItemSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionReviewGrid, type CollectionReviewDisplay } from './CollectionReviewGrid';
import { COLLECTION_REVIEW_COPY as COPY } from './collectionReviewCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const item = (index: number) => ({ memberId: `member-${index}`, name: `Photo ${index}` }) as GeneralImageCollectionItemSnapshot;
const display: CollectionReviewDisplay = { png: new Blob(['preview'], { type: 'image/png' }), width: 192, height: 96, before: { x: 0, y: 0, width: 96, height: 96 }, after: { x: 96, y: 0, width: 96, height: 96 } };
describe('bounded collection display grid', () => {
  it('mounts no more than 25 cards even if a caller supplies a larger collection', () => {
    render(<CollectionReviewGrid items={Array.from({ length: 500 }, (_, index) => item(index))} previews={new Map()} mode="after" renderDetails={row => <p>{row.name}</p>} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(25);
    expect(screen.getAllByText(COPY.unavailable)).toHaveLength(25);
  });
  it('uses the checked pair rectangles and revokes URLs on replacement and unmount', () => {
    const create = vi.fn().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second');
    const revoke = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke });
    const row = item(0);
    const { rerender, unmount } = render(<CollectionReviewGrid items={[row]} previews={new Map([[row.memberId, display]])} mode="before" renderDetails={() => null} />);
    expect(screen.getByRole('img', { name: COPY.previewLabel('before', row.name) }).getAttribute('viewBox')).toBe('0 0 96 96');
    rerender(<CollectionReviewGrid items={[row]} previews={new Map([[row.memberId, { ...display, png: new Blob(['new']) }]])} mode="after" renderDetails={() => null} />);
    expect(revoke).toHaveBeenCalledWith('blob:first');
    expect(screen.getByRole('img', { name: COPY.previewLabel('after', row.name) }).getAttribute('viewBox')).toBe('96 0 96 96');
    unmount(); expect(revoke).toHaveBeenCalledWith('blob:second'); expect(create).toHaveBeenCalledTimes(2);
  });
  it('labels legacy result-only previews honestly in before mode', () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn().mockReturnValue('blob:legacy'), revokeObjectURL: vi.fn() });
    const row = item(0);
    render(<CollectionReviewGrid items={[row]} previews={new Map([[row.memberId, { ...display, before: null }]])} mode="before" renderDetails={() => null} />);
    expect(screen.getByText(COPY.legacy)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
});
