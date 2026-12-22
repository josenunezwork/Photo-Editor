// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import type { EffectColorReviewOwner, EffectColorSource } from '@/ui/panels/properties/effectColorReviewOwner';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { EffectColorReview } from './EffectColorReview';
import { EFFECT_COLOR_EDITOR_COPY as COPY } from './effectColorReviewCopy';

afterEach(cleanup);

const owner = { token: 'test-token', label: 'Color', effectLabel: 'Photo Filter' } as unknown as EffectColorReviewOwner;
const SOURCES: readonly EffectColorSource[] = [
  { key: 'foreground', group: 'working', label: 'Foreground', detail: '', hex: '#f2f2f4' },
  { key: 'background', group: 'working', label: 'Background', detail: '', hex: '#17171a' },
];

function mount(sources: readonly EffectColorSource[] = SOURCES, dispatch = vi.fn(() => 'applied' as const)) {
  const onClose = vi.fn();
  render(<EffectColorReview available dispatch={dispatch} message="" onClose={onClose} onPresent={() => true}
    opener={new WeakRef(document.body)} original="#ec8a00" owner={owner} sources={sources} />);
  return { dispatch, onClose };
}

describe('EffectColorReview', () => {
  it('uses the dialog language: tile header with subtitle, one filled primary, quiet secondaries', () => {
    mount();
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(screen.getByText('Photo Filter · Color')).toBeTruthy();
    expect(dialog.querySelectorAll('fieldset')).toHaveLength(1);
    expect(dialog.innerHTML).not.toContain('bg-input');
    const filled = [...dialog.querySelectorAll('button')].filter((button) => button.className.includes('bg-action'));
    expect(filled.map((button) => button.textContent)).toEqual([COPY.apply]);
    for (const name of [COPY.cancel, COPY.restore]) expect(screen.getByRole('button', { name }).className).not.toContain('border');
  });

  it('focuses the HEX field on open and hides empty source groups', () => {
    mount();
    expect(document.activeElement).toBe(screen.getByLabelText(COPY.hex));
    expect(screen.queryByText(COPY.groups.saved)).toBeNull();
    expect(screen.queryByText(COPY.groups.captured)).toBeNull();
    expect(screen.getByText(COPY.groups.working)).toBeTruthy();
  });

  it('shows one quiet line when no colors can be reused', () => {
    mount([]);
    expect(screen.getAllByText(COPY.empty)).toHaveLength(1);
    expect(screen.queryByText(COPY.groups.working)).toBeNull();
  });

  it('keeps choosing, restoring and applying behaviour', () => {
    const { dispatch } = mount();
    const input = screen.getByLabelText(COPY.hex) as HTMLInputElement;
    fireEvent.click(screen.getByRole('button', { name: COPY.sourceChoiceLabel('Background', '#17171a') }));
    expect(input.value).toBe('#17171a');
    expect(screen.getByText(COPY.changed)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.restore }));
    expect(input.value).toBe('#ec8a00');
    expect(screen.getByText(COPY.unchanged)).toBeTruthy();
    fireEvent.change(input, { target: { value: 'zzz' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
    expect(dispatch).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(COPY.invalid);
    fireEvent.change(input, { target: { value: '#fff' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('keeps the close tooltip quiet on open so the first Escape closes the dialog', async () => {
    const onClose = vi.fn();
    const closeMeta = dialogCloseMeta(COPY.title);
    render(
      <TooltipProvider>
        <EffectColorReview available={false} dispatch={vi.fn(() => 'applied' as const)} message="" onClose={onClose} onPresent={() => true}
          opener={new WeakRef(document.body)} original="#ec8a00" owner={owner} sources={SOURCES} />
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
