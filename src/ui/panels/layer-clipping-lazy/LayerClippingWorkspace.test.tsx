// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { LayerClippingWorkspace } from './LayerClippingWorkspace';
import { buildClippingReview } from './layerClippingReviewModel';
import { LAYER_CLIPPING_REVIEW_COPY as COPY } from './layerClippingReviewCopy';

afterEach(cleanup);

it('keeps the copy suffix in the bounded layer name and path', () => {
  const name = 'Product name '.repeat(10) + ' copy 2';
  const layer = createRasterLayer({ id: 'copy', name, width: 8, height: 8 });
  const document = createDocument({ name: 'Clipping review', layers: [layer], activeLayerId: layer.id, width: 8, height: 8 });
  const [row] = buildClippingReview(document, layer.id).rows;

  expect(row).toMatchObject({ shortened: true, name: expect.stringMatching(/….* copy 2$/), path: expect.stringMatching(/ copy 2$/) });
  expect(row?.name.length).toBeLessThanOrEqual(96);
});

it('names the complete relationship result group and exposes each reviewed layer inside it', () => {
  const base = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
  const target = createRasterLayer({ id: 'target', name: 'Target', width: 8, height: 8 });
  const document = createDocument({ name: 'Clipping review', layers: [base, target], activeLayerId: target.id, width: 8, height: 8 });
  const review = buildClippingReview(document, target.id, target.id, 'clip');
  expect(review.rows.length).toBeGreaterThan(0);
  render(<LayerClippingWorkspace review={review} documentName={document.name} documentNameShortened={false}
    phase="ready" message="" bindContent={vi.fn()} onPresent={() => true} onChoose={vi.fn()}
    onApply={vi.fn()} onRefresh={vi.fn()} onClose={vi.fn()} />);
  const results = screen.getByRole('group', { name: COPY.title });
  expect(within(results).getAllByRole('article')).toHaveLength(review.rows.length);
  for (const row of review.rows) {
    expect(within(results).getByRole('heading', { name: row.path, level: 3 })).toBeTruthy();
  }
});
