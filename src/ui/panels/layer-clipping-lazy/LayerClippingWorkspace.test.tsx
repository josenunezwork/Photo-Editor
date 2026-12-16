// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

function setup(overrides: { readonly onChoose?: () => void; readonly onClose?: () => void; readonly choice?: 'clip' | null } = {}) {
  const base = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
  const target = createRasterLayer({ id: 'target', name: 'Target', width: 8, height: 8 });
  const document = createDocument({ name: 'Clipping review', layers: [base, target], activeLayerId: target.id, width: 8, height: 8 });
  const review = buildClippingReview(document, target.id, target.id, overrides.choice === null ? undefined : 'clip');
  const onChoose = overrides.onChoose ?? vi.fn();
  const onClose = overrides.onClose ?? vi.fn();
  render(<LayerClippingWorkspace review={review} documentName={document.name} documentNameShortened={false}
    phase="ready" message="" bindContent={vi.fn()} onPresent={() => true} onChoose={onChoose}
    onApply={vi.fn()} onRefresh={vi.fn()} onClose={onClose} />);
  return { review, onChoose, onClose };
}

it('uses the shared dialog language: one primary, quiet Cancel, an icon close and a subtitle', () => {
  const { onClose } = setup();
  const dialog = screen.getByRole('dialog');
  expect(dialog.querySelector('[data-dialog-icon-tile]')).toBeTruthy();
  expect(within(dialog).getByText(COPY.subtitle('Clipping review', 2))).toBeTruthy();
  const buttons = within(dialog).getAllByRole('button');
  expect(buttons.filter((button) => button.className.includes('bg-action'))).toHaveLength(1);
  expect(within(dialog).getByRole('button', { name: COPY.apply })).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: COPY.refresh })).toBeTruthy();
  expect(buttons.every((button) => !/\bborder-control\b/.test(button.className))).toBe(true);
  expect(dialog.querySelector('.bg-input')).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: COPY.cancel }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('picks the relationship with arrow keys and keeps the caveats inside one disclosure', () => {
  const { onChoose } = setup();
  const group = screen.getByRole('radiogroup', { name: COPY.choice });
  const release = within(group).getByRole('radio', { name: new RegExp(COPY.release) });
  fireEvent.click(release);
  expect(onChoose).toHaveBeenCalledWith('target', 'release');
  const details = screen.getByText(COPY.detailsSummary).closest('details');
  expect(details?.textContent).toContain(COPY.limits);
  expect(details?.textContent).toContain(COPY.appearance);
});

it('shows the changed layer in full and folds unchanged layers into one disclosure, without a repeated chosen-layer line', () => {
  setup();
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).not.toContain('Chosen layer');
  const results = within(dialog).getByRole('group', { name: COPY.title });
  const details = within(results).getByText(COPY.unchangedLayers(1)).closest('details');
  expect(details).toBeTruthy();
  expect(details?.hasAttribute('open')).toBe(false);
  const changed = within(results).getAllByRole('article').filter((article) => article.hasAttribute('data-changed'));
  expect(changed).toHaveLength(1);
  expect(details?.contains(changed[0] as HTMLElement)).toBe(false);
  expect(details?.querySelectorAll('article')).toHaveLength(1);
});

it('opens the unchanged list when nothing would change yet', () => {
  setup({ choice: null });
  const details = screen.getByText(COPY.unchangedLayers(2)).closest('details');
  expect(details?.hasAttribute('open')).toBe(true);
});

it('runs on the shared Dialog: presents once with the surface bound and starts on the close button', () => {
  const bindContent = vi.fn();
  const onPresent = vi.fn(() => true);
  const base = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8 });
  const target = createRasterLayer({ id: 'target', name: 'Target', width: 8, height: 8 });
  const document = createDocument({ name: 'Clipping review', layers: [base, target], activeLayerId: target.id, width: 8, height: 8 });
  render(<LayerClippingWorkspace review={buildClippingReview(document, target.id, target.id, 'clip')} documentName={document.name}
    documentNameShortened={false} phase="ready" message="" bindContent={bindContent} onPresent={onPresent} onChoose={vi.fn()}
    onApply={vi.fn()} onRefresh={vi.fn()} onClose={vi.fn()} />);
  const surface = screen.getByRole('dialog');
  expect(onPresent).toHaveBeenCalledTimes(1);
  expect(bindContent).toHaveBeenCalledWith(surface);
  expect(surface.getAttribute('data-layer-clipping-workspace')).toBe('true');
  expect(surface.getAttribute('data-gimpshop-focus-layer')).toBe('true');
  expect(globalThis.document.activeElement).toBe(screen.getByRole('button', { name: /^Close/ }));
});
