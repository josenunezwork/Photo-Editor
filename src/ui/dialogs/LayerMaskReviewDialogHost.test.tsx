// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAYER_MASK_REVIEW_COPY as COPY } from './layerMaskReviewCopy';
import { LayerMaskReviewDialogHost } from './LayerMaskReviewDialogHost';
import { closeLayerMaskReview, useLayerMaskReviewStore, type LayerMaskReview } from './layerMaskReviewStore';
import { confirmLayerMaskReview } from './layerMaskReviewConfirm';

vi.mock('./layerMaskReviewStore', async () => {
  const { create } = await import('zustand');
  const store = create<{ review: LayerMaskReview | null }>(() => ({ review: null }));
  return {
    useLayerMaskReviewStore: store,
    hasLayerMaskConsequences: (facts: LayerMaskReview['facts']) =>
      facts.effects > 0 || facts.styles > 0 || facts.kind === 'group' || !!facts.base || facts.dependents > 0,
    closeLayerMaskReview: vi.fn(() => store.setState({ review: null })),
  };
});
vi.mock('./layerMaskReviewConfirm', async () => {
  const { useLayerMaskReviewStore: store } = await import('./layerMaskReviewStore');
  return {
    admitLayerMaskReviewPresentation: () => true,
    bindLayerMaskReviewContent: vi.fn(), focusLayerMaskReviewAction: vi.fn(),
    captureLayerMaskReviewFocus: () => null,
    confirmLayerMaskReview: vi.fn(() => store.setState((state) => ({ review: state.review
      ? { ...state.review, phase: 'published', message: COPY.published } : null }))),
    reviewCurrentLayerMask: vi.fn(),
  };
});

function review(extra: Partial<LayerMaskReview['facts']> = {}): LayerMaskReview {
  return { visit: {}, documentId: 'document', layerId: 'product', operation: 'apply', phase: 'review', message: null,
    facts: { layerName: 'Product', documentName: 'Scene', path: '1. “Product”', kind: 'raster', enabled: true,
      effects: 0, styles: 0, passThrough: false, dependents: 0, base: null, ...extra },
    origin: { opener: null, panel: null, query: null, color: null, filterKey: null } };
}
beforeEach(() => { vi.clearAllMocks(); useLayerMaskReviewStore.setState({ review: review() }); });
afterEach(() => { cleanup(); useLayerMaskReviewStore.setState({ review: null }); });

describe('Apply Mask confirmation', () => {
  it('names the layer and explains permanence and Undo without empty stack diagnostics', () => {
    render(<LayerMaskReviewDialogHost />);
    expect(screen.getByText(COPY.applyConfirmation('Product'))).toBeTruthy();
    expect(COPY.applyConfirmation('Product')).toMatch(/become transparent and the mask is removed\. You can undo this\.$/u);
    expect(screen.queryByText(COPY.consequences)).toBeNull();
    expect(screen.getByRole('dialog').querySelector('dl')).toBeNull();
    expect(screen.queryByText(COPY.effects(0))).toBeNull();
  });
  it('shows only the consequences that exist without the retired 320px cap', () => {
    useLayerMaskReviewStore.setState({ review: review({ effects: 1, dependents: 2 }) });
    render(<LayerMaskReviewDialogHost />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).not.toContain('max-h-[min(320px');
    expect(dialog.className).toContain('max-h-[calc(100vh-24px)]');
    expect(dialog.className).toContain('bg-elevated');
    expect(dialog.className).toContain('data-[state=open]:animate-dialog-in');
    expect(screen.getByText(COPY.effects(1))).toBeTruthy();
    expect(screen.getByText(COPY.effectsApply)).toBeTruthy();
    expect(screen.getByText(COPY.dependents(2))).toBeTruthy();
    expect(screen.queryByText(COPY.effects(0))).toBeNull();
    expect(screen.queryByText(COPY.styles(0))).toBeNull();
    expect((screen.getByRole('button', { name: COPY.apply }) as HTMLButtonElement).type).toBe('submit');
  });
  it('names the layer a delete touches and draws Delete as the danger action', () => {
    useLayerMaskReviewStore.setState({ review: { ...review({ enabled: false }), operation: 'delete' } });
    render(<LayerMaskReviewDialogHost />);
    expect(screen.getByText('The mask on “Product” is deleted. The layer is kept. You can undo this.')).toBeTruthy();
    expect(COPY.deleteConfirmation('Product', true)).toContain('the areas it hides show again');
    expect(screen.getByText(COPY.disabledDelete)).toBeTruthy();
    const action = screen.getByRole('button', { name: COPY.delete });
    expect(action.className).toContain('bg-danger-action');
    expect(action.className.split(' ')).not.toContain('bg-action');
  });
  it('cancels on Escape', () => {
    useLayerMaskReviewStore.setState({ review: review({ effects: 1 }) });
    render(<LayerMaskReviewDialogHost />);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(closeLayerMaskReview).toHaveBeenCalledTimes(1);
  });
  it('returns to the canvas after confirmed success without a completion dialog', () => {
    render(<LayerMaskReviewDialogHost />);
    fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
    expect(confirmLayerMaskReview).toHaveBeenCalledTimes(1);
    expect(closeLayerMaskReview).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('retains a reported publication error for inspection', () => {
    vi.mocked(confirmLayerMaskReview).mockImplementationOnce(() => useLayerMaskReviewStore.setState((state) => ({
      review: { ...state.review!, phase: 'published', message: COPY.publishedWithError },
    })));
    render(<LayerMaskReviewDialogHost />);
    fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText(COPY.publishedWithError)).toBeTruthy();
    expect(closeLayerMaskReview).not.toHaveBeenCalled();
  });
});
