// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { LayerAlignmentWorkspace, type LayerAlignmentWorkspaceProps } from './LayerAlignmentWorkspace';
import type { LayerAlignmentReview, LayerAlignmentRow } from './layerAlignmentReviewModel';
import { LAYER_ALIGNMENT_REVIEW_COPY as COPY } from './layerAlignmentReviewCopy';

afterEach(() => { cleanup(); useEditorStore.setState({ layerThumbnails: {} }); });

const choices = { left: { x: 0, y: 5 }, right: { x: 60, y: 5 }, top: { x: 10, y: 0 }, bottom: { x: 10, y: 70 },
  'horizontal-center': { x: 30, y: 5 }, 'vertical-center': { x: 10, y: 35 } };
const row = (id: string, extra: Partial<LayerAlignmentRow> = {}): LayerAlignmentRow => ({
  id, path: id + ' path', current: { x: 10, y: 5 }, hidden: false, collapsed: false, transformed: false, block: null,
  choices: { canvas: choices, selection: null }, ...extra,
});
const review = (extra: Partial<LayerAlignmentReview> = {}): LayerAlignmentReview => ({
  memberIds: ['a', 'b'], members: [row('a'), row('b')], reason: null,
  bounds: { canvas: { x: 0, y: 0, w: 100, h: 80 }, selection: null }, ...extra,
});
function open(props: Partial<LayerAlignmentWorkspaceProps> = {}) {
  const onApply = vi.fn();
  render(<LayerAlignmentWorkspace bindContent={() => {}} documentName="scene" message="" onApply={onApply} onClose={() => {}}
    onPresent={() => true} phase="ready" review={review()} {...props} />);
  return { onApply };
}
const closedDetailsText = () => [...document.querySelectorAll('details:not([open])')].map((node) => node.textContent ?? '').join('\n');

describe('Align Layers review', () => {
  it('shows an icon tile, a short subtitle and one diagram card per alignment', () => {
    open();
    expect(document.querySelector('[data-dialog-icon-tile]')).toBeTruthy();
    expect(screen.getByText(COPY.subtitle)).toBeTruthy();
    expect(document.querySelectorAll('[data-align-diagram]').length).toBe(6);
  });

  it('names the layers as chips, with no empty thumbnail boxes, when no thumbnails exist', () => {
    open();
    expect(document.querySelectorAll('[data-align-member-chips] li').length).toBe(2);
    expect(document.querySelector('[data-align-member-chips]')?.textContent).toContain('a path');
    expect(document.querySelectorAll('img').length).toBe(0);
  });

  it('shows real thumbnails once every layer has one', () => {
    useEditorStore.setState({ layerThumbnails: { a: { layer: 'data:image/png;base64,AA' }, b: { layer: 'data:image/png;base64,BB' } } as never });
    open();
    expect(document.querySelectorAll('img').length).toBe(2);
    expect(document.querySelector('[data-align-member-chips]')).toBeNull();
  });

  it('applies the chosen alignment and reference', () => {
    const { onApply } = open();
    fireEvent.click(screen.getByRole('radio', { name: COPY.kinds.right }));
    fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
    expect(onApply).toHaveBeenCalledWith('right', 'canvas');
  });

  it('keeps the selection reason and does not apply when the reference is unavailable', () => {
    const { onApply } = open();
    fireEvent.click(within(screen.getByRole('radiogroup', { name: COPY.reference })).getByRole('radio', { name: new RegExp(COPY.targets.selection) }));
    expect(screen.getAllByText(COPY.selectionUnavailable).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
    expect(onApply).not.toHaveBeenCalled();
  });

  it('keeps each blocked layer visible, outside the closed Details', () => {
    open({ review: review({ members: [row('a'), row('b', { block: COPY.block('locked'), choices: { canvas: null, selection: null } })] }) });
    expect(screen.getByText(COPY.blockedRow('b path', COPY.block('locked'))).closest('details')).toBeNull();
  });

  it('moves the explanations behind How it works and keeps them reachable', () => {
    open();
    const hidden = closedDetailsText();
    for (const line of [COPY.description, COPY.behavior, COPY.geometry, COPY.selectionBounds, COPY.complete, COPY.coordinates({ x: 10, y: 5 })]) expect(hidden).toContain(line);
    expect(COPY.coordinates({ x: 13.137084989847608, y: 30 })).toBe('X 13.1 px, Y 30 px');
    expect(screen.getByText(COPY.bounds(0, 0, 100, 80))).toBeTruthy();
  });

  it('does not change or apply while the review is not ready', () => {
    const { onApply } = open({ phase: 'applied' });
    fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
    expect(onApply).not.toHaveBeenCalled();
  });

  it('keeps the close tooltip quiet on open so the first Escape closes the dialog', async () => {
    const onClose = vi.fn();
    const closeMeta = dialogCloseMeta(COPY.title);
    render(
      <TooltipProvider>
        <LayerAlignmentWorkspace bindContent={() => {}} documentName="scene" message="" onApply={vi.fn()} onClose={onClose}
          onPresent={() => true} phase="applied" review={review()} />
      </TooltipProvider>,
    );
    const closeButton = screen.getByRole('button', { name: closeMeta.ariaLabel });
    act(() => closeButton.focus());
    await act(async () => {});

    expect(screen.queryAllByText(closeMeta.tooltip)).toHaveLength(0);
    fireEvent.keyDown(closeButton, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.pointerMove(screen.getByRole('dialog'));
    // Focus handed back within a second of Escape stays quiet, so the person walks there with Tab.
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' });
    act(() => closeButton.blur());
    act(() => closeButton.focus());
    await act(async () => {});
    expect(screen.queryAllByText(closeMeta.tooltip).length).toBeGreaterThan(0);
  });
});

describe('Align Layers consumed visit', () => {
  it('keeps the chosen Reference visibly checked after the visit is consumed', () => {
    for (const phase of ['applied', 'unchanged', 'refused', 'retired', 'uncertain'] as const) {
      cleanup();
      const { rerender } = render(<LayerAlignmentWorkspace bindContent={() => {}} documentName="scene" message="" onApply={vi.fn()} onClose={() => {}}
        onPresent={() => true} phase="ready" review={review({ bounds: { canvas: { x: 0, y: 0, w: 100, h: 80 }, selection: { x: 10, y: 10, w: 50, h: 40 } } })} />);
      const refGroup = () => screen.getByRole('radiogroup', { name: COPY.reference });
      const canvasCard = () => within(refGroup()).getByRole('radio', { name: new RegExp(COPY.targets.canvas) });
      const selectionCard = () => within(refGroup()).getByRole('radio', { name: new RegExp(COPY.targets.selection) });
      fireEvent.click(selectionCard());
      expect(selectionCard().getAttribute('aria-checked'), `ready`).toBe('true');
      rerender(<LayerAlignmentWorkspace bindContent={() => {}} documentName="scene" message="" onApply={vi.fn()} onClose={() => {}}
        onPresent={() => true} phase={phase} review={review({ bounds: { canvas: { x: 0, y: 0, w: 100, h: 80 }, selection: { x: 10, y: 10, w: 50, h: 40 } } })} />);
      expect([canvasCard().getAttribute('aria-checked'), selectionCard().getAttribute('aria-checked')], `phase=${phase}`).toEqual(['false', 'true']);
    }
  });

  it('disables the Reference radios for keyboard and assistive tech once the visit is consumed', () => {
    const baseProps: LayerAlignmentWorkspaceProps = { bindContent: () => {}, documentName: 'scene', message: '', onApply: vi.fn(), onClose: () => {},
      onPresent: () => true, phase: 'ready', review: review({ bounds: { canvas: { x: 0, y: 0, w: 100, h: 80 }, selection: { x: 10, y: 10, w: 50, h: 40 } } }) };
    const { rerender } = render(<LayerAlignmentWorkspace {...baseProps} />);
    const refGroup = () => screen.getByRole('radiogroup', { name: COPY.reference });
    const canvasCard = () => within(refGroup()).getByRole('radio', { name: new RegExp(COPY.targets.canvas) });
    const selectionCard = () => within(refGroup()).getByRole('radio', { name: new RegExp(COPY.targets.selection) });
    fireEvent.click(selectionCard());
    rerender(<LayerAlignmentWorkspace {...baseProps} phase="retired" />);
    const disabled = (el: HTMLElement) => el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true' || Boolean(el.closest('[inert]'));
    expect([disabled(canvasCard()), disabled(selectionCard())]).toEqual([true, true]);
    expect(selectionCard().getAttribute('aria-checked')).toBe('true');
  });
});
