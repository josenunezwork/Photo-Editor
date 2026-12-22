// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import { BackgroundReplacementDialog } from './BackgroundReplacementDialog';

afterEach(cleanup);

describe('BackgroundReplacementDialog', () => {
  it('renders a DialogIconTile header, subtitle, backdrop preview, and focuses the selected choice card rather than ×', () => {
    render(<BackgroundReplacementDialog existingMask={false} keep={() => true} close={() => {}} />);

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    expect(screen.getByText(COPY.maskInfo)).toBeTruthy();

    const whiteCard = screen.getByRole('radio', { name: new RegExp(COPY.white) });
    const closeButton = screen.getByRole('button', { name: new RegExp(`Close ${COPY.title}`) });
    expect(whiteCard.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(whiteCard);
    expect(document.activeElement).not.toBe(closeButton);

    const preview = dialog.querySelector<HTMLElement>('[data-backdrop-preview]');
    expect(preview?.dataset.backdropPreview).toBe('white');
    expect(dialog.querySelector<HTMLElement>('[data-backdrop-preview-swatch]')?.dataset.backdropPreviewSwatch).toBe('#ffffff');
  });

  it('offers three choice cards when there is no existing mask and updates the backdrop preview and kept value', async () => {
    const keep = vi.fn(() => true);
    const close = vi.fn();
    const user = userEvent.setup();
    render(<BackgroundReplacementDialog existingMask={false} keep={keep} close={close} />);

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);

    // Arrow key moves selection to Custom color and reveals the ColorSwatch control.
    await user.keyboard('{ArrowRight}');
    const customCard = screen.getByRole('radio', { name: new RegExp(COPY.color) });
    expect(customCard.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: COPY.customColor })).toBeTruthy();
    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector<HTMLElement>('[data-backdrop-preview]')?.dataset.backdropPreview).toBe('custom');
    expect(dialog.querySelector<HTMLElement>('[data-backdrop-preview-swatch]')?.dataset.backdropPreviewSwatch).toBe('#e8ecf2');

    // Move to Transparent (no backdrop layer) and verify checkerboard preview + null color on Keep.
    await user.keyboard('{ArrowRight}');
    const transparentCard = screen.getByRole('radio', { name: /Transparent/ });
    expect(transparentCard.getAttribute('aria-checked')).toBe('true');
    expect(dialog.querySelector<HTMLElement>('[data-backdrop-preview]')?.dataset.backdropPreview).toBe('none');
    expect(dialog.querySelector<HTMLElement>('[data-backdrop-preview-swatch]')?.classList.contains('checkerboard')).toBe(true);

    await user.click(screen.getByRole('button', { name: COPY.keep }));
    expect(keep).toHaveBeenCalledWith(null);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('omits the transparent choice when an existing mask is present and keeps #ffffff by default', async () => {
    const keep = vi.fn(() => true);
    const close = vi.fn();
    const user = userEvent.setup();
    render(<BackgroundReplacementDialog existingMask keep={keep} close={close} />);

    expect(screen.getByText(COPY.existingMaskInfo)).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.queryByRole('radio', { name: /Transparent/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: COPY.keep }));
    expect(keep).toHaveBeenCalledWith('#ffffff');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('shows an accessible alert without closing when keep returns false, and clears it on choice change', async () => {
    const keep = vi.fn(() => false);
    const close = vi.fn();
    const user = userEvent.setup();
    render(<BackgroundReplacementDialog existingMask={false} keep={keep} close={close} />);

    await user.click(screen.getByRole('button', { name: COPY.keep }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(COPY.unavailable);
    expect(close).not.toHaveBeenCalled();

    await user.click(screen.getByRole('radio', { name: new RegExp(COPY.color) }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows each backdrop card swatch in its real colour with a hairline border across all selection states, keeping selection on the card border and check badge', async () => {
    const user = userEvent.setup();
    render(<BackgroundReplacementDialog existingMask={false} keep={() => true} close={() => {}} />);

    const whiteCard = screen.getByRole('radio', { name: new RegExp(COPY.white) });
    const customCard = screen.getByRole('radio', { name: new RegExp(COPY.color) });
    const transparentCard = screen.getByRole('radio', { name: /Transparent/ });
    const cards = [whiteCard, customCard, transparentCard];

    const assertSwatchesStayTrue = (selectedCard: HTMLElement) => {
      const whiteSwatch = whiteCard.querySelector<HTMLElement>('[data-backdrop-choice-swatch]');
      const customSwatch = customCard.querySelector<HTMLElement>('[data-backdrop-choice-swatch]');
      const transparentSwatch = transparentCard.querySelector<HTMLElement>('[data-backdrop-choice-swatch]');
      expect(whiteSwatch).toBeTruthy();
      expect(customSwatch).toBeTruthy();
      expect(transparentSwatch).toBeTruthy();

      expect(whiteSwatch?.dataset.backdropChoiceSwatch).toBe('#ffffff');
      expect(whiteSwatch?.style.backgroundColor).toBe('rgb(255, 255, 255)');
      expect(customSwatch?.dataset.backdropChoiceSwatch).toBe('#e8ecf2');
      expect(customSwatch?.style.backgroundColor).toBe('rgb(232, 236, 242)');
      expect(transparentSwatch?.dataset.backdropChoiceSwatch).toBe('transparent');
      expect(transparentSwatch?.style.backgroundImage).toContain('linear-gradient');

      for (const swatch of [whiteSwatch!, customSwatch!, transparentSwatch!]) {
        expect(swatch.className).toContain('shadow-[inset_0_0_0_1px_var(--hairline)]');
        expect(swatch.className).not.toContain('bg-action');
        expect(swatch.className).not.toContain('bg-accent-surface');
      }

      for (const card of cards) {
        expect(card.querySelector('[data-dialog-icon-tile]')).toBeNull();
        const isSelected = card === selectedCard;
        expect(card.getAttribute('aria-checked')).toBe(isSelected ? 'true' : 'false');
        expect(card.className.split(' ').includes('bg-accent-surface')).toBe(isSelected);
        expect(Boolean(card.querySelector('[data-backdrop-choice-check]'))).toBe(isSelected);
      }
    };

    assertSwatchesStayTrue(whiteCard);

    await user.click(customCard);
    assertSwatchesStayTrue(customCard);

    await user.click(transparentCard);
    assertSwatchesStayTrue(transparentCard);
  });

  it('tracks custom colour edits on the Custom color card swatch and supports Home/End/ArrowLeft keyboard navigation', async () => {
    const keep = vi.fn(() => true);
    const user = userEvent.setup();
    render(<BackgroundReplacementDialog existingMask={false} keep={keep} close={() => {}} />);

    const whiteCard = screen.getByRole('radio', { name: new RegExp(COPY.white) });
    const customCard = screen.getByRole('radio', { name: new RegExp(COPY.color) });
    const transparentCard = screen.getByRole('radio', { name: /Transparent/ });

    // End jumps to Transparent, ArrowLeft moves to Custom color, Home returns to White.
    await user.keyboard('{End}');
    expect(transparentCard.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(transparentCard);

    await user.keyboard('{ArrowLeft}');
    expect(customCard.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(customCard);

    // Change custom colour via ColorSwatch popover and check card swatch updates.
    fireEvent.click(screen.getByRole('button', { name: COPY.customColor }));
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value: '#22aa66' } });
    fireEvent.keyDown(hex, { key: 'Enter' });

    const customSwatch = customCard.querySelector<HTMLElement>('[data-backdrop-choice-swatch]');
    expect(customSwatch?.dataset.backdropChoiceSwatch).toBe('#22aa66');
    expect(customSwatch?.style.backgroundColor).toBe('rgb(34, 170, 102)');

    // Switching back to White keeps the updated custom colour on the Custom card swatch.
    customCard.focus();
    await user.keyboard('{Home}');
    expect(whiteCard.getAttribute('aria-checked')).toBe('true');
    expect(customCard.querySelector<HTMLElement>('[data-backdrop-choice-swatch]')?.style.backgroundColor).toBe('rgb(34, 170, 102)');
  });

  it('calls onPreviewChange with #ffffff on open, updates on custom colour edits and Transparent, and does not commit on Cancel or Escape', async () => {
    const onPreviewChange = vi.fn();
    const keep = vi.fn(() => true);
    const close = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <BackgroundReplacementDialog existingMask={false} keep={keep} close={close} onPreviewChange={onPreviewChange} />,
    );

    expect(onPreviewChange).toHaveBeenCalledWith('#ffffff');

    await user.click(screen.getByRole('radio', { name: new RegExp(COPY.color) }));
    expect(onPreviewChange).toHaveBeenLastCalledWith('#e8ecf2');

    fireEvent.click(screen.getByRole('button', { name: COPY.customColor }));
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value: '#1188cc' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(onPreviewChange).toHaveBeenLastCalledWith('#1188cc');

    await user.click(screen.getByRole('radio', { name: /Transparent/ }));
    expect(onPreviewChange).toHaveBeenLastCalledWith(null);

    await user.click(screen.getByRole('button', { name: COPY.cancel }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(keep).not.toHaveBeenCalled();

    // Pressing Escape also closes without calling keep.
    close.mockClear();
    rerender(
      <BackgroundReplacementDialog existingMask={false} keep={keep} close={close} onPreviewChange={onPreviewChange} />,
    );
    await user.keyboard('{Escape}');
    expect(close).toHaveBeenCalledTimes(1);
    expect(keep).not.toHaveBeenCalled();
  });
});
