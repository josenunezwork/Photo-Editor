// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import type { BlendIf } from '@/model/Layer';
import type { BlendIfReviewOwner } from '@/ui/panels/properties/blendIfReviewOwner';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { BlendIfReview } from './BlendIfReview';
import { BLEND_IF_EDITOR_COPY as COPY } from './blendIfReviewCopy';

afterEach(cleanup);

const original: BlendIf = {
  channel: 'gray',
  thisLayer: { blackFull: 10, blackFade: 20, whiteFade: 200, whiteFull: 240 },
  underlying: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
};
const owner = { token: 'owner-1' } as unknown as BlendIfReviewOwner;

function open() {
  const dispatch = vi.fn(() => 'applied' as const);
  render(<BlendIfReview available dispatch={dispatch} message="" onClose={() => {}} onPresent={() => true}
    opener={new WeakRef(document.body)} original={original} owner={owner} />);
  return { dispatch };
}
const field = (band: string, endpoint: string) => screen.getByLabelText(COPY.fieldLabel(band, endpoint)) as HTMLInputElement;

describe('Blend If ranges dialog', () => {
  it('puts the range numbers in the strip captions instead of a second value grid', () => {
    open();
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('dl')).toBeNull();
    const captions = [...dialog.querySelectorAll('[data-blend-if-strip-values]')].map((node) => node.textContent);
    expect(captions).toEqual([COPY.stripValues(original.thisLayer), COPY.stripValues(original.thisLayer),
      COPY.stripValues(original.underlying), COPY.stripValues(original.underlying)]);
    expect(screen.getAllByText(COPY.stripValuesLabel(original.thisLayer))).toHaveLength(2);
  });

  it('resets one band from its icon button and applies the typed values', () => {
    const { dispatch } = open();
    const reset = screen.getByRole('button', { name: COPY.resetLabel(COPY.bands.thisLayer) });
    expect(reset.textContent).toBe('');
    fireEvent.click(reset);
    expect(field(COPY.bands.thisLayer, COPY.endpoints.blackFull).value).toBe('0');
    expect(field(COPY.bands.thisLayer, COPY.endpoints.whiteFull).value).toBe('255');
    const input = field(COPY.bands.underlying, COPY.endpoints.blackFade);
    fireEvent.focus(input);
    input.value = '30';
    fireEvent.input(input);
    fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
    expect(dispatch).toHaveBeenCalledWith(owner, {
      channel: 'gray',
      thisLayer: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
      underlying: { blackFull: 0, blackFade: 30, whiteFade: 255, whiteFull: 255 },
    });
  });

  it('uses section labels instead of boxed fieldsets and keeps the rules behind Details', () => {
    open();
    for (const band of [COPY.bands.thisLayer, COPY.bands.underlying]) {
      expect(screen.getByRole('group', { name: band }).className).toContain('border-0');
    }
    const hidden = [...document.querySelectorAll('details:not([open])')].map((node) => node.textContent ?? '').join('\n');
    for (const line of [COPY.stripHelp, COPY.orderHelp, COPY.defaultHelp]) expect(hidden).toContain(line);
    expect(screen.getByRole('dialog').getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText(COPY.description)).toBeTruthy();
  });

  it('keeps the close tooltip quiet on open so the first Escape closes the dialog', async () => {
    const onClose = vi.fn();
    const closeMeta = dialogCloseMeta(COPY.title);
    render(
      <TooltipProvider>
        <BlendIfReview available={false} dispatch={vi.fn(() => 'applied' as const)} message="" onClose={onClose} onPresent={() => true}
          opener={new WeakRef(document.body)} original={original} owner={owner} />
      </TooltipProvider>,
    );
    const closeButton = screen.getByRole('button', { name: closeMeta.ariaLabel });
    act(() => closeButton.focus());
    await act(async () => {});

    expect(screen.queryAllByText(closeMeta.tooltip)).toHaveLength(0);
    fireEvent.keyDown(closeButton, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // After a user interaction inside the dialog, focusing the close button shows the tooltip again.
    fireEvent.pointerMove(screen.getByRole('dialog'));
    // Focus handed back within a second of Escape stays quiet, so the person walks there with Tab.
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' });
    act(() => closeButton.blur());
    act(() => closeButton.focus());
    await act(async () => {});
    expect(screen.queryAllByText(closeMeta.tooltip).length).toBeGreaterThan(0);
  });
});
