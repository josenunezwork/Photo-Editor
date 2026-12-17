// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { CatalogueResultTile, CatalogueTile, type CataloguePreviewCache } from './CatalogueTile';
import { CATALOGUE_CHECK_COPY as COPY } from './catalogueCheckCopy';

afterEach(cleanup);

const photo: LibraryDocumentRef = {
  id: 'library-doc-ref-secret-uuid',
  title: 'ceramic-bowl-01.png',
  thumbnail: null,
  width: 960,
  height: 720,
  layerCount: 1,
  addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
};

it('renders filename and formatted dimensions on storefront tiles without white letterbox bars or internal ids', () => {
  const { container } = render(<ul><CatalogueTile photo={photo} /></ul>);
  const item = screen.getByRole('listitem');
  expect(item.getAttribute('title')).toBe('ceramic-bowl-01.png');
  expect(screen.getByText('ceramic-bowl-01.png')).toBeTruthy();
  expect(screen.getByText('960 × 720 px')).toBeTruthy();
  expect(container.textContent).not.toContain('library-doc-ref-secret-uuid');
  expect(container.querySelector('.bg-white')).toBeNull();
});

it('renders compact findings tiles with unitless dimensions and omits zero dimensions', () => {
  const { rerender } = render(<ul><CatalogueTile compact photo={photo} /></ul>);
  expect(screen.getByText('ceramic-bowl-01.png')).toBeTruthy();
  expect(screen.getByText('960 × 720')).toBeTruthy();

  rerender(<ul><CatalogueTile compact photo={{ ...photo, width: 0, height: 0 }} /></ul>);
  expect(screen.queryByText(/×/)).toBeNull();
});

it('shows preview unavailable fallback in CatalogueResultTile when the worker returns no preview', async () => {
  const cache: CataloguePreviewCache = new Map();
  const worker = {
    run: vi.fn().mockResolvedValue(null),
    close: vi.fn(),
  };
  render(
    <ul>
      <CatalogueResultTile
        after
        cache={cache}
        photo={photo}
        result={{
          candidateId: 'cand-1',
          digest: 'digest-1',
          jobId: 'job-1',
          ordinal: 0,
        }}
        worker={worker}
      />
    </ul>,
  );
  expect(await screen.findByText(COPY.noResultPreview)).toBeTruthy();
  expect(screen.getByText('ceramic-bowl-01.png')).toBeTruthy();
  expect(screen.getByText('960 × 720 px')).toBeTruthy();
});
