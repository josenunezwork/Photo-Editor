// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getLayerStylePreset } from '@/engine/layerStylePresets';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { LayerStyleSelectionWorkspace, layerStyleSwatchCss, type LayerStyleSelectionWorkspaceProps } from './LayerStyleSelectionWorkspace';
import type { LayerStyleSelectionReview, LayerStyleSelectionRow } from './layerStyleSelectionReviewModel';
import { LAYER_STYLE_SELECTION_REVIEW_COPY as COPY } from './layerStyleSelectionReviewCopy';

afterEach(() => { cleanup(); useEditorStore.setState({ layerThumbnails: {} }); });

const row = (id: string, extra: Partial<LayerStyleSelectionRow> = {}): LayerStyleSelectionRow => ({
  id, path: id + ' path', hidden: false, collapsed: false, locked: false, block: null, styles: [], ...extra,
});
const outline = getLayerStylePreset('outline')!;
const review = (extra: Partial<LayerStyleSelectionReview> = {}): LayerStyleSelectionReview => ({
  memberIds: ['a', 'b'], members: [row('a'), row('b', { hidden: true })],
  options: [
    { source: 'builtin', id: 'outline', label: 'Outline', count: 1, styles: [{ type: 'stroke' }], valid: true },
    { source: 'custom', id: 'broken', label: 'Broken', count: 1, styles: [], valid: false },
  ],
  choice: null, preset: null, reason: null, ...extra,
});
function open(props: Partial<LayerStyleSelectionWorkspaceProps> = {}) {
  const onChoose = vi.fn(), onApply = vi.fn();
  render(<LayerStyleSelectionWorkspace bindContent={() => {}} documentName="scene" message="" onApply={onApply} onChoose={onChoose}
    onClose={() => {}} onPresent={() => true} phase="ready" review={review()} {...props} />);
  return { onChoose, onApply };
}

describe('Style Selected Layers review', () => {

  it('draws the swatch from the preset styles', () => {
    expect(layerStyleSwatchCss(outline.styles).boxShadow).toContain('0 0 0 2px #101014');
    expect(layerStyleSwatchCss([{ type: 'color-overlay', params: { color: '#ff3b6b' } }]).background).toBe('#ff3b6b');
  });

  it('keeps a blocked layer and the reason visible and refuses to apply', () => {
    const { onApply } = open({ review: review({ choice: { source: 'builtin', id: 'outline' }, preset: outline, reason: COPY.blocked,
      members: [row('a'), row('b', { block: COPY.group })] }) });
    expect(screen.getByText(COPY.blockedRow('b path', COPY.group)).closest('details')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(COPY.blocked);
    fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
    expect(onApply).not.toHaveBeenCalled();
  });

  it('moves the rules and per-layer notes behind Details', () => {
    open();
    const hidden = [...document.querySelectorAll('details:not([open])')].map((node) => node.textContent ?? '').join('\n');
    for (const line of [COPY.behavior, COPY.complete, COPY.lockPolicy, COPY.hidden]) expect(hidden).toContain(line);
  });

  it('keeps the close tooltip quiet on open so the first Escape closes the dialog', async () => {
    const onClose = vi.fn();
    const closeMeta = dialogCloseMeta(COPY.title);
    render(
      <TooltipProvider>
        <LayerStyleSelectionWorkspace bindContent={() => {}} documentName="scene" message="" onApply={vi.fn()} onChoose={vi.fn()}
          onClose={onClose} onPresent={() => true} phase="applied" review={review()} />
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
