// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { LayerPhotographicMergeWorkspace, type LayerPhotographicMergeWorkspaceProps } from './LayerPhotographicMergeWorkspace';
import type { LayerPhotographicMergeReview, PhotographicMergeMember } from './layerPhotographicMergeReviewModel';
import { LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY as WORKFLOW } from '@/ui/panels/layerPhotographicMergeWorkflowCopy';
import { LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY as COPY } from './layerPhotographicMergeReviewCopy';

afterEach(() => { cleanup(); useEditorStore.setState({ layerThumbnails: {} }); });

const member = (id: string, extra: Partial<PhotographicMergeMember> = {}): PhotographicMergeMember => ({
  id, path: id + ' path', block: null, inputIndex: 1, filtered: false, collapsed: false, ancestorHidden: false,
  locked: false, mask: false, maskEnabled: false, styleCount: 0, effectCount: 0, clipped: false, ...extra,
});
const proposal = { name: 'HDR Merge', above: 'top path', parent: COPY.root };
const review = (extra: Partial<LayerPhotographicMergeReview> = {}): LayerPhotographicMergeReview => ({
  members: [member('bottom'), member('top', { inputIndex: 2 })],
  proposals: { 'exposure-fusion': proposal, 'focus-stack': { ...proposal, name: 'Focus Stack' } },
  width: 40, height: 30, inputBytes: 9600, workingBytes: 50000, inputLimit: 1e9, workingLimit: 2e9, reason: null, ...extra,
});
function open(props: Partial<LayerPhotographicMergeWorkspaceProps> = {}) {
  const onApply = vi.fn();
  render(<LayerPhotographicMergeWorkspace bindContent={() => {}} documentName="scene" message="" onApply={onApply} onClose={() => {}}
    onPresent={() => true} onRefresh={() => {}} phase="ready" review={review()} {...props} />);
  return { onApply };
}
const closedDetailsText = () => [...document.querySelectorAll('details:not([open])')].map((node) => node.textContent ?? '').join('\n');

describe('Photographic Merge review', () => {
  it('picks the operation from cards with arrow keys and creates that operation', () => {
    const { onApply } = open();
    const group = screen.getByRole('radiogroup', { name: COPY.operation });
    const fusion = within(group).getByRole('radio', { name: new RegExp(COPY.kinds['exposure-fusion']) });
    expect(fusion.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(fusion, { key: 'ArrowRight' });
    expect(within(group).getByRole('radio', { name: new RegExp(COPY.kinds['focus-stack']) }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(COPY.name('Focus Stack', 'top path'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.create }));
    expect(onApply).toHaveBeenCalledWith('focus-stack');
  });

  it('shows the selected layers as a thumbnail strip from the published Layers thumbnails', () => {
    useEditorStore.setState({ layerThumbnails: { bottom: { layer: 'data:image/png;base64,AAAA' }, top: { layer: 'data:image/png;base64,BBBB' } } });
    open();
    const strip = screen.getByRole('list', { name: COPY.members(2) });
    const images = within(strip).getAllByRole('img');
    expect(images.map((image) => image.getAttribute('alt'))).toEqual(['bottom path', 'top path']);
    expect(images[0]?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(screen.getByText(COPY.strip(2, 'scene'))).toBeTruthy();
  });

  it('names the layers as chips, with no empty thumbnail boxes, when thumbnails are missing', () => {
    open();
    const strip = screen.getByRole('list', { name: COPY.members(2) });
    expect(within(strip).queryAllByRole('img')).toHaveLength(0);
    expect(within(strip).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['bottom path', 'top path']);
  });

  it('keeps a blocking reason and each blocked layer visible, outside the closed Details', () => {
    const { onApply } = open({ review: review({ reason: COPY.blocked, members: [member('bottom'), member('top', { block: COPY.hidden, inputIndex: null })] }) });
    expect(screen.getByRole('status').textContent).toBe(COPY.blocked);
    const row = screen.getByText(COPY.blockedRow('top path', COPY.hidden));
    expect(row.closest('details')).toBeNull();
    expect(screen.getByRole('list', { name: COPY.toFix })).toBeTruthy();
    // Nothing is promised while the merge is blocked.
    expect(screen.queryByText(COPY.placement)).toBeNull();
    expect(screen.queryByText(COPY.name('HDR Merge', 'top path'))).toBeNull();
    const merge = screen.getByRole('button', { name: COPY.create });
    expect(document.getElementById(merge.getAttribute('aria-describedby') ?? '')?.textContent).toBe(COPY.blocked);
    fireEvent.click(merge);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('says where the layer goes, naming a group only when there is one', () => {
    open();
    expect(screen.queryByText(COPY.parent(COPY.root))).toBeNull();
    cleanup();
    open({ review: review({ proposals: { 'exposure-fusion': { ...proposal, parent: 'Set' }, 'focus-stack': proposal } }) });
    expect(screen.getByText(COPY.parent('Set'))).toBeTruthy();
  });

  it('moves the explanations behind Details and keeps them reachable', () => {
    open({ review: review({ members: [member('bottom', { effectCount: 2 }), member('top', { inputIndex: 2 })] }) });
    const hidden = closedDetailsText();
    for (const line of [COPY.complete, COPY.behavior, COPY.fidelity, COPY.memoryCaveat, COPY.memory(9600, 50000, 1e9, 2e9), COPY.effects(2)]) {
      expect(hidden).toContain(line);
    }
    // A layer with none says nothing about them.
    expect(hidden).not.toContain(COPY.effects(0));
    expect(hidden).not.toContain(COPY.styles(0));
    expect(screen.getByText(COPY.sources).closest('details')).toBeNull();
  });

  it('does not change the operation or create while the review is not ready', () => {
    const { onApply } = open({ phase: 'running' });
    const focus = screen.getByRole('radio', { name: new RegExp(COPY.kinds['focus-stack']) });
    fireEvent.click(focus);
    expect(focus.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: COPY.creating }));
    expect(onApply).not.toHaveBeenCalled();
  });

  it('says nothing until there is something to say, then names the state in its own tone', () => {
    const tone = () => screen.getByRole('status').parentElement!.className;
    const props = { bindContent: () => {}, documentName: 'scene', onApply: vi.fn(), onClose: () => {}, onPresent: () => true, onRefresh: () => {}, review: review() };
    const { rerender } = render(<LayerPhotographicMergeWorkspace {...props} message="" phase="ready" />);
    expect(screen.getByRole('status').textContent).toBe('');
    expect(tone()).toBe('sr-only');
    rerender(<LayerPhotographicMergeWorkspace {...props} message={WORKFLOW.busy} phase="running" />);
    expect(tone()).toContain('bg-control-fill');
    expect(document.querySelector('[data-busy-mark]')).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.creating }).getAttribute('aria-disabled')).toBe('true');
    rerender(<LayerPhotographicMergeWorkspace {...props} message={WORKFLOW.confirmed('HDR Merge', 2)} phase="confirmed" />);
    expect(tone()).toContain('bg-success-surface');
  });

  it('leaves one next step after each outcome and moves focus to it', () => {
    const footer = () => screen.getAllByRole('button').filter((button) => button.closest('[data-layer-photographic-merge-dialog]') && button.getAttribute('aria-label') === null)
      .map((button) => button.textContent);
    const props = { bindContent: () => {}, documentName: 'scene', message: 'outcome', onApply: vi.fn(), onClose: () => {}, onPresent: () => true, onRefresh: () => {}, review: review() };
    for (const [phase, buttons, focused] of [
      ['confirmed', [WORKFLOW.done], WORKFLOW.done],
      ['retired', [WORKFLOW.close, WORKFLOW.fresh], WORKFLOW.fresh],
      ['refused', [WORKFLOW.close, WORKFLOW.fresh], WORKFLOW.fresh],
      ['unconfirmed', [WORKFLOW.close], WORKFLOW.close],
    ] as const) {
      const { rerender, unmount } = render(<LayerPhotographicMergeWorkspace {...props} phase="running" />);
      screen.getByRole('button', { name: COPY.creating }).focus();
      rerender(<LayerPhotographicMergeWorkspace {...props} phase={phase} />);
      expect(footer()).toEqual(buttons);
      expect(document.activeElement?.textContent).toBe(focused);
      unmount();
    }
  });

  it('keeps the close tooltip quiet on open so the first Escape closes the dialog', async () => {
    const onClose = vi.fn();
    const closeMeta = dialogCloseMeta(COPY.title);
    render(
      <TooltipProvider>
        <LayerPhotographicMergeWorkspace bindContent={() => {}} documentName="scene" message="" onApply={vi.fn()} onClose={onClose}
          onPresent={() => true} onRefresh={() => {}} phase="confirmed" review={review()} />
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
